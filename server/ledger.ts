import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { z } from "zod";
import type { Models } from "./models.js";
import { address } from "./integrations.js";

export const write = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("reattempt"),
    body: z.strictObject({
      date: z.iso.date(),
      slot: z.enum(["morning", "afternoon", "evening"]),
      note: z.string().max(300),
    }),
  }),
  z.strictObject({ kind: z.literal("address"), body: address.strict() }),
  z.strictObject({
    kind: z.literal("rto"),
    body: z.strictObject({ reason: z.string().min(1).max(300) }),
  }),
  z.strictObject({
    kind: z.literal("prepaid"),
    body: z.strictObject({ mode: z.literal("prepaid") }),
  }),
  z.strictObject({ kind: z.literal("opt-out"), body: z.strictObject({}) }),
]);
export type Write = z.infer<typeof write>;
export type Evidence = { matches: boolean; newEvents: number };
export interface ReadBack {
  verify(operationKey: string): Promise<Evidence>;
}
type Confirmation = {
  expiresAt?: Date;
  conversationId: string;
  revision: number;
  version: number;
  request: Write;
};
// Only synthetic cases can enter this rehearsal. No remote transport.
export function rehearsal(m: Models, tenant: string, secret: Buffer) {
  if (!/^fixture-[a-z-]+$/.test(tenant) || secret.length !== 32)
    throw Error("Fixtures only");
  const key = createHmac("sha256", secret)
    .update("ledger:" + tenant)
    .digest();
  async function reserve(
    c: Confirmation,
    outer?: import("mongoose").ClientSession,
  ) {
    const parsed = write.safeParse(c.request);
    if (!parsed.success) throw Error("Invalid command");
    const { kind, body } = parsed.data;
    const filter = {
      tenant,
      conversationId: c.conversationId,
      revision: c.revision,
      kind,
    };
    const bytes = JSON.stringify(body);
    const digest = createHmac("sha256", key)
      .update(JSON.stringify([filter, c.version, bytes]))
      .digest("hex");
    const existing = async () => {
      const prev = await m.actions.findOne(filter);
      if (!prev || prev.get("digest") !== digest) throw Error("Conflict");
      return String(prev.get("operationKey"));
    };
    const execute = async (session: import("mongoose").ClientSession) => {
      const convo = await m.conversations.findOneAndUpdate(
        {
          tenant,
          conversationId: c.conversationId,
          revision: c.revision,
          version: c.version,
          state: "CONFIRMING",
          owner: "BOT",
        },
        { $set: { state: "PENDING" }, $inc: { version: 1 } },
        { session },
      );
      if (!convo) throw Error("Stale");
      const who = await m.identities.findOneAndUpdate(
        {
          tenant,
          identity: convo.get("identity"),
          suppressed: false,
          syncState: "none",
        },
        { $inc: { version: 1 } },
        { session },
      );
      if (!who) throw Error("Hold");
      const operationKey = randomUUID(),
        iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(operationKey));
      const payload = Buffer.concat([
        iv,
        cipher.update(bytes),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
      const actionId = randomUUID();
      await new m.actions({
        ...filter,
        operationKey,
        actionId,
        expiresAt: c.expiresAt,
        business: kind !== "opt-out",
        digest,
        payload,
        state: "RESERVED",
        authorizedVersion: c.version,
        generation: who.get("generation"),
        awb: convo.get("awb"),
      }).save({ session });
      if (c.expiresAt)
        await new m.jobs({
          tenant,
          targetId: actionId,
          dedupKey: "execute:" + actionId,
          kind: "execute",
          dueAt: new Date(),
          generation: who.get("generation"),
        }).save({ session });
      return operationKey;
    };
    if (outer) return execute(outer);
    try {
      return await m.actions.db.transaction(execute);
    } catch {
      return existing();
    }
  }
  async function dispatch(
    operationKey: string,
    simulation: "lost" | "crash" | "accepted",
  ) {
    const filter = { tenant, operationKey };
    const action = await m.actions.db.transaction(async (session) => {
      const a = await m.actions
        .findOne({ ...filter, state: "RESERVED", active: true })
        .session(session);
      if (!a) return false;
      const conversationId = a.get("conversationId"),
        revision = a.get("revision"),
        kind = a.get("kind"),
        version = z.int().nonnegative().parse(a.get("authorizedVersion"));
      const c = await m.conversations
        .findOne({
          tenant,
          conversationId,
          revision,
          version: version + 1,
          owner: "BOT",
          state: "PENDING",
          awb: a.get("awb"),
        })
        .session(session);
      if (!c) return false;
      const who = await m.identities.updateOne(
        {
          tenant,
          identity: c.get("identity"),
          generation: a.get("generation"),
          syncState: "none",
          suppressed: false,
        },
        { $inc: { version: 1 } },
        { session },
      );
      if (!who.matchedCount) return false;
      const packet = Buffer.from(z.string().parse(a.get("payload")), "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        packet.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(operationKey));
      decipher.setAuthTag(packet.subarray(-16));
      const bytes = Buffer.concat([
        decipher.update(packet.subarray(12, -16)),
        decipher.final(),
      ]).toString();
      const digest = createHmac("sha256", key)
        .update(
          JSON.stringify([
            { tenant, conversationId, revision, kind },
            version,
            bytes,
          ]),
        )
        .digest("hex");
      if (digest !== a.get("digest")) throw Error("Conflict");
      const claim = await m.actions.updateOne(
        { ...filter, state: "RESERVED" },
        {
          $set: { state: "DISPATCHING", dispatchedAt: new Date() },
          $inc: { attempts: 1 },
        },
        { session },
      );
      return claim.modifiedCount === 1;
    });
    if (!action) return false;
    if (simulation !== "crash")
      await m.actions.updateOne(
        { ...filter, state: "DISPATCHING" },
        { $set: { state: "UNCERTAIN" } },
      );
    return true;
  }
  async function reconcile(operationKey: string, remote: ReadBack) {
    const filter = {
      tenant,
      operationKey,
      state: { $in: ["DISPATCHING", "UNCERTAIN"] },
    };
    if (!(await m.actions.exists(filter))) return false;
    const e = await remote.verify(operationKey);
    if (!e.matches || e.newEvents !== 1) return false;
    return !!(
      await m.actions.updateOne(filter, {
        $set: { state: "VERIFIED", active: false, verifiedAt: new Date() },
      })
    ).modifiedCount;
  }
  return { reserve, dispatch, reconcile };
}

// Decode only after tenant binding. STOP uses the identity repository's independent key.
export type StoredAction = {
  tenant: string;
  conversationId: string;
  revision: number;
  kind: Write["kind"];
  authorizedVersion: number;
  operationKey: string;
  actionId: string;
  awb: string;
  payload: string;
  digest: string;
  generation: number;
  state: string;
  expiresAt?: Date;
  baseline?: string;
  dispatchedAt?: Date;
};
export function decodeAction(a: StoredAction, secret: Buffer): Write {
  const {
    tenant,
    conversationId,
    revision,
    kind,
    authorizedVersion,
    operationKey,
  } = a;
  const stop = kind === "opt-out";
  const key = createHmac("sha256", secret)
    .update((stop ? "message:" : "ledger:") + tenant)
    .digest();
  const blob = Buffer.from(a.payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  decipher.setAAD(Buffer.from(stop ? a.actionId : operationKey));
  decipher.setAuthTag(blob.subarray(-16));
  const bytes = Buffer.concat([
    decipher.update(blob.subarray(12, -16)),
    decipher.final(),
  ]).toString();
  const digest = stop
    ? createHmac("sha256", secret)
        .update(
          JSON.stringify([tenant, "opt-out:" + a.awb + ":" + a.generation]),
        )
        .digest("hex")
    : createHmac("sha256", key)
        .update(
          JSON.stringify([
            { tenant, conversationId, revision, kind },
            authorizedVersion,
            bytes,
          ]),
        )
        .digest("hex");
  if (a.digest !== digest) throw Error("Digest conflict");
  const result = write.safeParse({ kind, body: JSON.parse(bytes) });
  if (!result.success || JSON.stringify(result.data.body) !== bytes)
    throw Error("Invalid payload");
  return result.data;
}
