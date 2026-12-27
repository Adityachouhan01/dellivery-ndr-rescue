import {
  assistantCard,
  orderReply,
  card,
  type Order,
  type Card,
} from "./cards.js";
import { randomUUID } from "node:crypto";
import type { Models } from "../models.js";
import type { Provider } from "../llm/provider.js";
import { rehearsal } from "../ledger.js";
import { start, timer, type Memory } from "./state-machine.js";
import { replies } from "./workflows.js";
import { turn } from "./orchestrator.js";
import { normalize, safeTranscript } from "./privacy.js";
import { stop } from "./intents.js";
import { languages, type Language } from "../llm/schema.js";
import { z } from "zod";
export type Command = {
  ndrId: string;
  version: number;
  clientId: string;
  now: number;
} & (
  | { kind: "open"; reason: string; language: Language }
  | { kind: "tick" | "takeover" }
  | { kind: "message"; text: string; revision?: number }
);
export type Dependencies = {
  provider?: Provider;
  order?: Order;
  policy?: { version: number; actions: string[]; languages: string[] };
  reminderMs?: number;
  graceMs?: number;
  claim?: { dedupKey: string; fence: number };
  serviceable?: (pin: string) => Promise<boolean>;
};
type Codec = {
  seal: (value: string, aad: string) => string;
  read: (body: string, aad: string) => string;
};
export function sessions(
  m: Models,
  tenant: string,
  key: Buffer,
  codec: Codec,
  suppress: (ndr: string) => Promise<void>,
) {
  return async (input: Command, deps: Dependencies = {}) => {
    const { ndrId, clientId, version, kind, now } = input;
    if (
      !/^fixture-[a-z0-9-]{1,48}$/.test(ndrId) ||
      !/^fixture-[a-z-]+$/.test(tenant)
    )
      throw Error("Fixture required");
    if (kind === "message" && typeof input.text !== "string")
      throw Error("Invalid message");
    if (kind === "message" && stop(normalize(input.text))) {
      await suppress(ndrId);
      return { state: "OPTED_OUT", reply: "" };
    }
    if (
      !/^[a-zA-Z0-9_-]{1,72}$/.test(clientId) ||
      !Number.isSafeInteger(version) ||
      !Number.isSafeInteger(now)
    )
      throw Error("Invalid turn");
    if (kind === "message" && input.text.length > 800)
      throw Error("Message too large");
    if (kind === "open" && !/^[A-Z_]{2,48}$/.test(input.reason))
      throw Error("Invalid reason");
    const scope = { tenant, ndrId };
    const c = await m.conversations.findOne(scope).orFail();
    const conversationId = z.string().parse(c.get("conversationId")),
      awb = z.string().parse(c.get("awb"));
    const owner = { tenant, conversationId };
    const identity = {
      tenant,
      identity: c.get("identity"),
      suppressed: false,
      syncState: "none",
    };
    const prior = {
      tenant,
      kind: "turn",
      sourceId: conversationId + ":" + clientId,
    };
    if (await m.receipts.exists(prior))
      return { state: String(c.get("state")), reply: "" };
    if (
      c.get("version") !== version ||
      c.get("owner") !== "BOT" ||
      !(
        kind === "takeover"
          ? [
              "CONTACTED",
              "REMINDED",
              "CONFIRMING",
              "COLLECTING",
              "PENDING",
              "UNCERTAIN",
            ]
          : ["NEW", "CONTACTED", "REMINDED", "CONFIRMING", "COLLECTING"]
      ).includes(String(c.get("state"))) ||
      !(await m.identities.exists(identity))
    )
      throw Error("Stale or blocked");
    const shipment = await m.shipments
      .findOne({
        tenant,
        awb,
        identity: c.get("identity"),
        optedOut: false,
        status: "NDR",
      })
      .orFail();
    const aad = conversationId + ":memory";
    const duration = (v?: number) =>
      z
        .int()
        .min(1000)
        .max(86400000)
        .parse(v ?? 1800000);
    let next: Memory;
    let override: Card | undefined;
    if (kind === "open") {
      if (c.get("state") !== "NEW") throw Error("Already open");
      next = start(z.enum(languages).parse(input.language), input.reason, now);
      next.due = now + duration(deps.reminderMs);
    } else {
      if (!c.get("draft")) throw Error("Missing memory");
      const old: Memory = JSON.parse(codec.read(String(c.get("draft")), aad));
      const lookup =
        kind === "message" && deps.order
          ? orderReply(input.text, deps.order)
          : undefined;
      if (lookup) {
        next = {
          ...old,
          due: undefined,
          reply: lookup.text,
          ...(old.proposal
            ? {
                state: "COLLECTING" as const,
                proposal: undefined,
                draft: {},
                intent: "clarify" as const,
                revision: old.revision + 1,
              }
            : {}),
        };
        override = lookup.card;
      } else if (
        kind === "message" &&
        old.state === "CONFIRMING" &&
        normalize(input.text) === "decline change"
      ) {
        next = {
          ...start(old.language, String(c.get("reason")), now),
          state: "COLLECTING",
          reply: "Change declined. Your delivery has not been changed.",
          revision: old.revision + 1,
          due: undefined,
        };
        override = { type: "event" };
      } else if (kind === "message")
        next = await turn(
          old,
          input.text,
          {
            now,
            cod: shipment.get("paymentMode") === "COD",
            serviceable: deps.serviceable ?? (async () => false),
          },
          deps.provider,
          input.revision,
        );
      else if (kind === "takeover")
        next = {
          ...old,
          proposal: undefined,
          state: "REVIEW",
          draft: {},
          due: undefined,
          reply: "",
        };
      else {
        next = timer(old, now);
        if (next.state === "REMINDED" && old.state !== next.state)
          next.due = now + duration(deps.graceMs);
        if (old.state === next.state) return { state: old.state, reply: "" };
      }
    }
    return m.conversations.db.transaction(async (session) => {
      if (
        deps.claim &&
        !(await m.jobs
          .exists({
            tenant,
            ...deps.claim,
            targetId: conversationId,
            state: "RUNNING",
            leaseUntil: { $gt: new Date() },
          })
          .session(session))
      )
        throw Error("Lost lease");

      if (deps.policy) {
        const policy = deps.policy;
        const ok = await m.brands.updateOne(
          { tenant, brandId: shipment.get("brandId"), version: policy.version },
          { $inc: { policyFence: 1 } },
          { session },
        );
        if (!ok.matchedCount) throw Error("Changed policy");
        if (
          !policy.languages.includes(next.language) ||
          (next.proposal &&
            !policy.actions.includes(next.proposal.request.kind))
        ) {
          next = {
            ...next,
            proposal: undefined,
            draft: {},
            state: "REVIEW",
            reply: replies(next.language).review,
            intent: "review",
            due: undefined,
          };
        }
      }
      const pending = next.state === "PENDING" && next.proposal;
      if (pending) {
        await rehearsal(m, tenant, key).reserve(
          {
            conversationId,
            version,
            revision: pending.revision,
            request: pending.request,
            expiresAt: new Date(pending.expires),
          },
          session,
        );
      } else if (
        !(
          await m.identities.updateOne(
            identity,
            { $inc: { version: 1 } },
            { session },
          )
        ).matchedCount
      )
        throw Error("Suppressed");
      let seq = z.number().parse(c.get("seq"));
      const log = async (sender: string, text: string, suffix: string) => {
        const id = clientId + suffix;
        const rich =
          sender === "assistant"
            ? (override ?? assistantCard(next))
            : undefined;
        await new m.messages({
          ...owner,
          seq: ++seq,
          messageId: randomUUID(),
          clientId: id,
          sender,
          language: next.language,
          body: codec.seal(text, conversationId + ":" + id),
          card: rich
            ? codec.seal(
                JSON.stringify(card.parse(rich)),
                conversationId + ":card:" + id,
              )
            : undefined,
          expiresAt: new Date(Date.now() + 30 * 86400000),
        }).save({ session });
      };
      if (input.kind === "message")
        await log("customer", safeTranscript(input.text), "-in");
      if (next.reply) await log("assistant", next.reply, "-out");
      const state = next.state;
      const events =
        kind === "message"
          ? [
              "CUSTOMER_RESPONSE",
              ...(pending
                ? ["CONFIRMATION", "PREPARED"]
                : state === "CONFIRMING"
                  ? ["PROPOSAL"]
                  : []),
            ]
          : [];
      for (const event of events)
        await new m.timeline({
          ...owner,
          seq: ++seq,
          awb,
          eventId: randomUUID(),
          kind: event,
        }).save({ session });
      const updated = await m.conversations.updateOne(
        {
          ...scope,
          owner: "BOT",
          version: version + (pending ? 1 : 0),
          state: pending ? "PENDING" : c.get("state"),
        },
        {
          $set: {
            state,
            seq: ++seq,
            language: next.language,
            owner:
              kind === "takeover"
                ? "HUMAN"
                : state === "REVIEW"
                  ? "QUEUE"
                  : "BOT",
            intent: next.intent,
            revision: next.revision,
            draft: codec.seal(JSON.stringify(next), aad),
            ...(input.kind === "open"
              ? { contactedAt: new Date(now), reason: input.reason }
              : kind === "message"
                ? { repliedAt: new Date(now) }
                : state === "REMINDED"
                  ? { remindedAt: new Date(now) }
                  : {}),
          },
          $inc: { version: pending ? 0 : 1 },
        },
        { session },
      );
      if (!updated.matchedCount) throw Error("Stale turn");
      await new m.timeline({
        ...owner,
        seq,
        awb,
        eventId: randomUUID(),
        kind: kind === "takeover" ? "TAKEOVER" : state,
      }).save({ session });
      await new m.receipts({ ...prior, outcome: state }).save({ session });
      await m.jobs.updateMany(
        {
          tenant,
          targetId: conversationId,
          kind: { $in: ["open", "remind", "handover"] },
          state: { $in: ["READY", "RUNNING"] },
        },
        {
          $set: {
            state: kind === "tick" || kind === "open" ? "DONE" : "CANCELED",
          },
          $inc: { fence: 1 },
        },
        { session },
      );
      if (next.due) {
        const job = state === "CONTACTED" ? "remind" : "handover";
        await new m.jobs({
          tenant,
          targetId: conversationId,
          kind: job,
          dedupKey: job + ":" + conversationId,
          dueAt: new Date(next.due),
          generation: 0,
        }).save({ session });
      }
      return { state, reply: next.reply, revision: next.revision };
    });
  };
}
