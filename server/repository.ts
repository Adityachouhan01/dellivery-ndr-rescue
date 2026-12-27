import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { Connection, ClientSession } from "mongoose";
import { z } from "zod";
import type { Models } from "./models.js";
const id = z.string().regex(/^fixture-[a-z0-9-]{1,48}$/);
export const fixture = z.strictObject({ ndrId: id, awb: id, contact: id });
type Fixture = z.infer<typeof fixture>;
import { sessions } from "./agent/session.js";
export interface Repository {
  codec: {
    seal: (text: string, aad: string) => string;
    read: (body: string, aad: string) => string;
  };
  agent: ReturnType<typeof sessions>;
  create(input: Fixture): Promise<string>;
  snapshot(ndrId: string): Promise<{
    conversationId: string;
    state: string;
    version: number;
    blocked: boolean;
    messages: string[];
  } | null>;
  stop(ndrId: string): Promise<void>;
  append(ndrId: string, clientId: string, version: number): Promise<void>;
}
export function repository(
  connection: Connection,
  m: Models,
  scope: string,
  key: Buffer,
): Repository {
  const tenant = id.parse(scope);
  const digest = (s: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify([tenant, s]))
      .digest("hex");
  const fieldKey = createHmac("sha256", key)
    .update("message:" + tenant)
    .digest();
  function seal(text: string, aad: string) {
    const iv = randomBytes(12),
      c = createCipheriv("aes-256-gcm", fieldKey, iv);
    c.setAAD(Buffer.from(aad));
    return Buffer.concat([
      iv,
      c.update(text, "utf8"),
      c.final(),
      c.getAuthTag(),
    ]).toString("base64");
  }
  function read(body: string, aad: string) {
    const b = Buffer.from(body, "base64"),
      c = createDecipheriv("aes-256-gcm", fieldKey, b.subarray(0, 12));
    c.setAAD(Buffer.from(aad));
    c.setAuthTag(b.subarray(-16));
    return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString(
      "utf8",
    );
  }
  const tx = <T>(fn: (session: ClientSession) => Promise<T>) =>
    connection.transaction(fn, {
      readPreference: "primary",
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    });
  const get = (ndrId: string, s: ClientSession) =>
    m.conversations
      .findOne({ tenant, ndrId: id.parse(ndrId) })
      .session(s)
      .orFail();
  async function event(
    session: ClientSession,
    conversationId: string,
    awb: string,
    seq: number,
    kind: string,
  ) {
    await new m.timeline({
      tenant,
      conversationId,
      awb,
      seq,
      kind,
      eventId: randomUUID(),
    }).save({ session });
  }
  const api: Repository = {
    codec: { seal, read },
    agent: sessions(m, tenant, key, { seal, read }, (n) => api.stop(n)),
    async create(input) {
      const { ndrId, awb, contact } = fixture.parse(input);
      const identity = digest(contact),
        conversationId = randomUUID();
      return tx(async (session) => {
        // Enroll only an explicit synthetic identity. Unknown identities cannot send.
        const person = await m.identities.findOneAndUpdate(
          { tenant, identity },
          {
            $setOnInsert: {
              suppressed: false,
              syncState: "none",
              generation: 0,
            },
            $inc: { version: 1 },
          },
          { upsert: true, returnDocument: "after", session },
        );
        if (!person) throw Error("Identity missing");
        const blocked =
          person.get("suppressed") !== false ||
          person.get("syncState") !== "none";
        const shipment = await m.shipments.findOneAndUpdate(
          { tenant, awb },
          {
            $setOnInsert: {
              identity,
              status: "NDR",
              paymentMode: "COD",
              brandId: "fixture-brand",
              optedOut: blocked,
            },
          },
          { upsert: true, returnDocument: "after", session },
        );
        if (shipment?.get("identity") !== identity)
          throw Error("Conflicting shipment");
        await new m.receipts({
          tenant,
          kind: "ndr",
          sourceId: digest(ndrId),
          outcome: "created",
          resultRef: conversationId,
        }).save({ session });
        await new m.conversations({
          tenant,
          ndrId,
          awb,
          identity,
          conversationId,
          reason: "SYNTHETIC",
          language: "en",
          attemptedAt: new Date(),
          attemptNo: 1,
          state: blocked ? "OPTED_OUT" : "NEW",
          seq: 1,
        }).save({ session });
        await event(session, conversationId, awb, 1, "CREATED");
        if (!blocked)
          await new m.jobs({
            tenant,
            kind: "open",
            targetId: conversationId,
            dedupKey: "open:" + ndrId,
            dueAt: new Date(),
            generation: person.get("generation"),
          }).save({ session });
        return conversationId;
      });
    },
    async snapshot(ndrId) {
      return tx(async (session) => {
        const c = await m.conversations
          .findOne({ tenant, ndrId: id.parse(ndrId) })
          .session(session);
        if (!c) return null;
        const conversationId: string = z
          .string()
          .parse(c.get("conversationId"));
        const p = await m.identities
          .findOne({ tenant, identity: z.string().parse(c.get("identity")) })
          .session(session);
        const msgs = await m.messages
          .find({ tenant, conversationId, expiresAt: { $gt: new Date() } })
          .sort({ seq: 1 })
          .session(session);
        return {
          conversationId,
          state: z.string().parse(c.get("state")),
          version: z.number().int().parse(c.get("version")),
          blocked:
            !p ||
            p.get("suppressed") !== false ||
            p.get("syncState") !== "none" ||
            z.string().parse(c.get("state")) === "OPTED_OUT",
          messages: msgs.map((x) =>
            read(
              z.string().parse(x.get("body")),
              conversationId + ":" + z.string().parse(x.get("clientId")),
            ),
          ),
        };
      });
    },
    async append(ndrId, clientId, version) {
      id.parse(clientId);
      z.number().int().nonnegative().parse(version);
      await tx(async (session) => {
        const c = await get(ndrId, session),
          conversationId: string = z.string().parse(c.get("conversationId"));
        const gate = await m.identities.updateOne(
          {
            tenant,
            identity: z.string().parse(c.get("identity")),
            suppressed: false,
            syncState: "none",
          },
          { $inc: { version: 1 } },
          { session },
        );
        if (!gate.matchedCount) throw Error("Suppressed or missing identity");
        const updated = await m.conversations.findOneAndUpdate(
          {
            tenant,
            conversationId,
            version,
            owner: "BOT",
            state: { $in: ["NEW", "CONTACTED"] },
          },
          {
            $inc: { seq: 1, version: 1 },
            $set: { state: "CONTACTED", contactedAt: new Date() },
          },
          { returnDocument: "after", session },
        );
        if (!updated) throw Error("Stale or blocked");
        const seq = z.number().int().parse(updated.get("seq"));
        await new m.messages({
          tenant,
          conversationId,
          clientId,
          seq,
          messageId: randomUUID(),
          sender: "assistant",
          language: "en",
          body: seal("Synthetic message", conversationId + ":" + clientId),
          expiresAt: new Date(Date.now() + 30 * 86400000),
        }).save({ session });
        await event(
          session,
          conversationId,
          z.string().parse(c.get("awb")),
          seq,
          "MESSAGE",
        );
        await m.jobs.updateOne(
          { tenant, targetId: conversationId, kind: "open" },
          { $set: { state: "DONE" } },
          { session },
        );
      });
    },
    async stop(ndrId) {
      await tx(async (session) => {
        const c = await get(ndrId, session),
          identity: string = z.string().parse(c.get("identity"));
        const p = await m.identities.findOneAndUpdate(
          { tenant, identity, suppressed: false },
          {
            $set: {
              suppressed: true,
              syncState: "pending",
              stoppedAt: new Date(),
            },
            $inc: { generation: 1, version: 1 },
          },
          { returnDocument: "after", session },
        );
        if (!p) {
          if (
            await m.identities
              .exists({ tenant, identity, suppressed: true })
              .session(session)
          )
            return;
          throw Error("Identity unavailable");
        }
        const generation = p.get("generation");
        const cases = await m.conversations
          .find({ tenant, identity })
          .session(session);
        const seen = new Set<string>();
        for (const item of cases) {
          const conversationId: string = z
              .string()
              .parse(item.get("conversationId")),
            awb: string = z.string().parse(item.get("awb"));
          await m.conversations.updateOne(
            { tenant, conversationId },
            {
              $set: { state: "OPTED_OUT", closedAt: new Date() },
              $unset: { proposal: 1, draft: 1 },
              $inc: { seq: 1, version: 1 },
            },
            { session },
          );
          await event(
            session,
            conversationId,
            awb,
            z.number().int().parse(item.get("seq")) + 1,
            "SUPPRESSED",
          );
          await m.jobs.updateMany(
            {
              tenant,
              targetId: conversationId,
              kind: { $in: ["open", "remind", "handover"] },
              state: { $in: ["READY", "RUNNING"] },
            },
            { $set: { state: "CANCELED" }, $inc: { fence: 1 } },
            { session },
          );
          if (seen.has(awb)) continue;
          seen.add(awb);
          const actionId = randomUUID();
          await new m.actions({
            tenant,
            conversationId,
            awb,
            kind: "opt-out",
            business: false,
            operationKey: randomUUID(),
            actionId,
            revision: z.number().int().parse(item.get("revision")),
            generation,
            digest: digest("opt-out:" + awb + ":" + generation),
            payload: seal("{}", actionId),
            authorizedVersion: z.number().int().parse(item.get("version")) + 1,
          }).save({ session });
          await new m.jobs({
            tenant,
            kind: "suppress",
            targetId: actionId,
            dedupKey: "suppress:" + awb + ":" + generation,
            generation,
            dueAt: new Date(),
          }).save({ session });
        }
      });
    },
  };
  return api;
}
