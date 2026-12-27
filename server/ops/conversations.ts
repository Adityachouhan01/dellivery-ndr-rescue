import {
  card,
  invitations,
  quick,
  type Choice,
  type Card,
  orderFor,
} from "../agent/cards.js";
import { list, filters } from "./shipments.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Models } from "../models.js";
import { repository } from "../repository.js";
import { execution } from "../execution.js";
import type { MutationPort } from "../tms.js";
import { stop } from "../agent/intents.js";
import { normalize, safeTranscript } from "../agent/privacy.js";
import { start } from "../agent/state-machine.js";
import type { Language } from "../llm/schema.js";

export const turn = z.strictObject({
  version: z.int().nonnegative(),
  clientId: z.uuid(),
  text: z.string().trim().min(1).max(800),
  revision: z.int().nonnegative(),
});
type Input = z.infer<typeof turn>;
export function mask(text: string) {
  if (
    /password|access code|secret|token|bearer|api[ _-]?key|gsk_|my name|mera naam|मेरा नाम|என் பெயர்|address|street|block |house |road|landmark|flat |near |pincode|pin |avenue|apartment|@|\b\d{6}\b|पता|गली|முகவரி/i.test(
      text,
    )
  )
    return "Private address or contact details hidden";
  return text
    .replace(/(?:\+?\d[\s()-]*){8,}/g, "••••")
    .replace(/https?:\/\/\S+/gi, "[link hidden]");
}
export function conversations(
  m: Models,
  tenant: string,
  key: Buffer,
  remote?: MutationPort,
) {
  const repo = repository(m.jobs.db, m, tenant, key),
    engine = remote
      ? execution(m, tenant, key, remote, async (a) => a, repo.codec)
      : undefined;
  async function messages(
    conversationId: string,
    customer: boolean,
    before: number,
  ) {
    const rows = await m.messages
      .find({
        tenant,
        conversationId,
        ...(customer ? { internal: { $ne: true } } : {}),
        seq: { $lt: before },
        expiresAt: { $gt: new Date() },
      })
      .sort({ seq: -1 })
      .limit(41);
    return {
      more: rows.length > 40,
      items: rows
        .slice(0, 40)
        .reverse()
        .map((r) => {
          const text = repo.codec.read(
            String(r.get("body")),
            conversationId + ":" + r.get("clientId"),
          );
          return {
            seq: Number(r.get("seq")),
            sender: String(r.get("sender")),
            at: new Date(String(r.get("createdAt"))).toISOString(),
            text: customer ? text : mask(text),
            internal: !!r.get("internal"),
            card: r.get("card")
              ? card.parse(
                  JSON.parse(
                    repo.codec.read(
                      String(r.get("card")),
                      conversationId + ":card:" + r.get("clientId"),
                    ),
                  ),
                )
              : undefined,
          };
        }),
    };
  }
  async function manual(
    conversationId: string,
    actor: string,
    op: "takeover" | "resume" | "reply" | "customer",
    version: number,
    input?: Input,
    choice?: Choice,
  ) {
    const id = { tenant, conversationId };
    let rich: Card | undefined;
    const invite =
      choice && Object.hasOwn(invitations, choice)
        ? (choice as keyof typeof invitations)
        : undefined;
    if (choice && input) {
      if (choice === "order") {
        const r = (
          await list(m, tenant, actor, filters.parse({}), conversationId)
        ).rows[0];
        const order = await orderFor(m, tenant, repo.codec, r);
        rich = { type: "order", order };
        input = {
          ...input,
          text: [
            order.brand,
            order.awb,
            order.product?.name,
            order.product?.sku,
            order.product?.quantity,
            order.product?.orderId,
            order.product?.amount,
            order.status,
            order.payment,
          ]
            .filter(Boolean)
            .join(" · "),
        };
      } else if (invite) {
        rich = { type: "request", kind: invite };
        input = { ...input, text: invitations[invite] };
      } else if (choice !== "note") {
        input = { ...input, text: quick[choice as keyof typeof quick] };
        rich = { type: "quick" };
      }
    }
    await m.jobs.db.transaction(async (session) => {
      const clientId =
        (op === "customer" ? "visitor-" : "staff-") + input?.clientId;
      if (
        input &&
        (await m.messages.exists({ ...id, clientId }).session(session))
      )
        return;
      const c = await m.conversations
        .findOne({ ...id, version })
        .session(session)
        .orFail();
      const awb = String(c.get("awb")),
        lang = c.get("language") as Language;
      if (
        [
          "OPTED_OUT",
          "VERIFIED",
          "CLOSED",
          "PENDING",
          "UNCERTAIN",
          "NEW",
        ].includes(String(c.get("state"))) ||
        !c.get("draft")
      )
        throw Error();
      if (
        op === "takeover"
          ? c.get("owner") === "HUMAN"
          : op === "customer"
            ? !["QUEUE", "HUMAN"].includes(String(c.get("owner")))
            : c.get("owner") !== "HUMAN" || c.get("operatorId") !== actor
      )
        throw Error();
      if (
        await m.actions.exists({ tenant, awb, active: true }).session(session)
      )
        throw Error();
      await m.shipments
        .findOne({
          tenant,
          awb,
          identity: c.get("identity"),
          optedOut: false,
          status: "NDR",
        })
        .session(session)
        .orFail();
      const lock = await m.identities.updateOne(
        {
          tenant,
          identity: c.get("identity"),
          suppressed: false,
          syncState: "none",
        },
        { $inc: { version: 1 } },
        { session },
      );
      if (!lock.matchedCount) throw Error();
      let seq = Number(c.get("seq"));
      const update: Record<string, unknown> = {};
      if (invite) {
        const shipment = await m.shipments
          .findOne({ tenant, awb })
          .session(session)
          .orFail();
        if (invite === "prepaid" && shipment.get("paymentMode") !== "COD")
          throw Error();
        await m.brands
          .findOne({
            tenant,
            brandId: shipment.get("brandId"),
            actions: invite,
            languages: lang,
          })
          .session(session)
          .orFail();
      }
      if (input) {
        if (op === "customer") update.repliedAt = new Date();
        await new m.messages({
          ...id,
          seq: ++seq,
          messageId: randomUUID(),
          clientId,
          sender: op === "customer" ? "customer" : "operator",
          language: lang,
          internal: choice === "note",
          card: rich
            ? repo.codec.seal(
                JSON.stringify(card.parse(rich)),
                conversationId + ":card:" + clientId,
              )
            : undefined,
          body: repo.codec.seal(
            safeTranscript(input.text),
            conversationId + ":" + clientId,
          ),
          expiresAt: new Date(Date.now() + 2592000000),
        }).save({ session });
        if (choice && choice !== "note")
          await new m.timeline({
            ...id,
            seq: ++seq,
            awb,
            kind: invite
              ? "REQUEST_" + invite.toUpperCase()
              : "INFORMATION_SENT",
            actorRef: actor,
            eventId: randomUUID(),
          }).save({ session });
      }
      if (!input || invite) {
        const resume = op === "resume" || !!invite;
        const memory = {
          ...start(lang, String(c.get("reason")), Date.now()),
          state: resume ? "COLLECTING" : "REVIEW",
          reply: "",
          due: undefined,
          revision: Number(c.get("revision")) + 1,
        };
        Object.assign(update, {
          owner: resume ? "BOT" : "HUMAN",
          state: memory.state,
          revision: memory.revision,
          intent: "clarify",
          draft: repo.codec.seal(
            JSON.stringify(memory),
            conversationId + ":memory",
          ),
        });
        if (!resume) update.operatorId = actor;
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
        await new m.timeline({
          ...id,
          seq: ++seq,
          awb,
          kind: resume ? "HANDBACK" : "TAKEOVER",
          actorRef: actor,
          eventId: randomUUID(),
        }).save({ session });
      }
      const r = await m.conversations.updateOne(
        { ...id, version },
        {
          $set: { ...update, seq },
          $inc: { version: 1 },
          ...(op === "resume" || invite
            ? { $unset: { operatorId: 1, proposal: 1 } }
            : op === "takeover"
              ? { $unset: { proposal: 1 } }
              : {}),
        },
        { session },
      );
      if (!r.matchedCount) throw Error();
    });
  }
  async function receive(conversationId: string, input: Input) {
    const id = { tenant, conversationId };
    const c = await m.conversations.findOne(id).orFail();
    const ndrId = String(c.get("ndrId"));
    if (!remote || !engine) throw Error("Read only");
    const stopping = stop(normalize(input.text));
    if (stopping) {
      await repo.stop(ndrId);
    } else {
      if (
        (await m.receipts.exists({
          tenant,
          kind: "turn",
          sourceId: conversationId + ":" + input.clientId,
        })) ||
        (await m.messages.exists({
          ...id,
          clientId: "visitor-" + input.clientId,
        }))
      )
        return;
      if (c.get("owner") !== "BOT")
        return manual(conversationId, "", "customer", input.version, input);
      const s = await m.shipments
        .findOne({ tenant, awb: c.get("awb") })
        .orFail();
      const b = await m.brands
        .findOne({ tenant, brandId: s.get("brandId") })
        .orFail();
      const result = await repo.agent(
        { kind: "message", now: Date.now(), ndrId, ...input },
        {
          order: await orderFor(
            m,
            tenant,
            repo.codec,
            (await list(m, tenant, "", filters.parse({}), conversationId))
              .rows[0],
          ),
          serviceable: remote.pin,
          policy: {
            version: Number(b.get("version")),
            actions: z.array(z.string()).parse(b.get("actions")),
            languages: z.array(z.string()).parse(b.get("languages")),
          },
        },
      );
      if (result.state !== "PENDING") return;
    }
    const a = await m.actions.findOne({
      ...id,
      active: true,
      business: !stopping,
      state: "RESERVED",
    });
    if (a) await engine.run(String(a.get("actionId")));
  }
  return { messages, manual, receive, repo };
}
