import type { Repository } from "./repository.js";
import { card } from "./agent/cards.js";
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import type { Models } from "./models.js";
import { jobs, type Job } from "./jobs.js";
import { decodeAction, type StoredAction, type Write } from "./ledger.js";
import type { MutationPort, Shipment } from "./tms.js";
import { allowed } from "./agent/rules.js";

const events = {
  reattempt: "REATTEMPT_SCHEDULED",
  address: "ADDRESS_UPDATED",
  prepaid: "PAYMENT_LINK_SENT",
  rto: "RTO_CONFIRMED",
  "opt-out": "CUSTOMER_OPTED_OUT",
};
export function count(s: Shipment, w: Write) {
  return s.timeline.filter((e) => e.event === events[w.kind]).length;
}
export function verified(w: Write, before: number, s: Shipment) {
  if (count(s, w) !== before + 1) return false;
  switch (w.kind) {
    case "reattempt":
      return (
        s.status === "REATTEMPT_SCHEDULED" &&
        s.next_attempt?.date === w.body.date &&
        s.next_attempt.slot === w.body.slot
      );
    case "rto":
      return s.status === "RTO_CONFIRMED";
    case "opt-out":
      return s.opted_out === true;
    case "prepaid":
      return s.payment_mode.toUpperCase() === "PREPAID_PENDING";
    case "address":
      return Object.entries(w.body).every(
        ([k, v]) =>
          s.address?.[k as keyof typeof w.body]?.trim().toLowerCase() ===
          v.trim().toLowerCase(),
      );
  }
}
export function execution(
  m: Models,
  tenant: string,
  secret: Buffer,
  remote: MutationPort,
  resolve: (alias: string) => Promise<string>,
  codec?: Repository["codec"],
) {
  const queue = jobs(m, tenant);
  const metrics = {
    attempted: 0,
    verified: 0,
    rejected: 0,
    uncertain: 0,
    retries: 0,
    duplicates: 0,
    idle: 0,
    queueMs: [] as number[],
    executionMs: [] as number[],
    reconciliationMs: [] as number[],
  };
  const tx = <T>(fn: (s: ClientSession) => Promise<T>) =>
    m.jobs.db.transaction(fn);
  async function event(a: StoredAction, kind: string, session: ClientSession) {
    const { conversationId, actionId, awb } = a;
    const c = await m.conversations
      .findOneAndUpdate(
        { tenant, conversationId, awb },
        { $inc: { seq: 1 } },
        { session, returnDocument: "after" },
      )
      .orFail();
    await new m.timeline({
      tenant,
      conversationId,
      actionId,
      awb,
      seq: c.get("seq"),
      eventId: randomUUID(),
      kind,
    }).save({ session });
  }
  async function process(job: Job) {
    const filter = { tenant, actionId: job.targetId };
    const load = async () =>
      (await m.actions
        .findOne(filter)
        .lean()
        .orFail()) as unknown as StoredAction;
    const a = await load(),
      opt = a.kind === "opt-out";
    const convo = { tenant, conversationId: a.conversationId, awb: a.awb };
    const begun = Date.now();
    metrics.queueMs.push(Math.max(0, begun - job.dueAt.getTime()));
    async function finish(
      state:
        | "VERIFIED"
        | "REJECTED"
        | "CANCELED"
        | "REVIEW"
        | "UNCERTAIN"
        | "RESERVED",
      evidence?: Shipment,
    ) {
      const retry = state === "UNCERTAIN" || state === "RESERVED";
      await tx(async (session) => {
        await queue.settle(
          job,
          retry
            ? "READY"
            : state === "REVIEW" || state === "REJECTED"
              ? "DEAD"
              : state === "CANCELED"
                ? "CANCELED"
                : "DONE",
          session,
        );
        if (state === "UNCERTAIN" && !opt)
          await m.jobs.updateOne(
            { tenant, dedupKey: job.dedupKey, fence: job.fence },
            { $set: { kind: "reconcile" } },
            { session },
          );
        const r = await m.actions.updateOne(
          { ...filter, active: true },
          {
            $set: {
              state,
              active: retry || state === "REVIEW",
              ...(evidence
                ? { verifiedAt: new Date(), evidence: events[a.kind] }
                : {}),
            },
          },
          { session },
        );
        if (!r.matchedCount) throw Error("Lost action");
        await event(
          a,
          retry
            ? state === "RESERVED"
              ? "PRECHECK_RETRY"
              : "UNCERTAIN"
            : "TMS_" + state,
          session,
        );
        if (codec && !opt && state !== "RESERVED") {
          const current = await m.conversations.findOneAndUpdate(
            { ...convo, state: "PENDING", owner: "BOT" },
            { $inc: { seq: 1 } },
            { session, returnDocument: "after" },
          );
          if (current) {
            const clientId = randomUUID();
            const label = evidence
              ? {
                  reattempt: "Reschedule verified.",
                  address: "Address correction verified.",
                  prepaid:
                    "Payment request initiated. Payment is still pending.",
                  rto: "Return to sender confirmed.",
                  "opt-out": "Opted out.",
                }[a.kind]
              : state === "UNCERTAIN"
                ? "Awaiting verification. Do not repeat this request."
                : state === "REVIEW"
                  ? "Support must check this request."
                  : "Action rejected. No change verified.";
            const summary = card.parse(
              evidence ? { type: "result", kind: a.kind } : { type: "event" },
            );
            await new m.messages({
              tenant,
              conversationId: a.conversationId,
              messageId: randomUUID(),
              seq: current.get("seq"),
              sender: "system",
              clientId,
              language: current.get("language"),
              expiresAt: new Date(Date.now() + 2592000000),
              body: codec.seal(label, convo.conversationId + ":" + clientId),
              card: codec.seal(
                JSON.stringify(summary),
                convo.conversationId + ":card:" + clientId,
              ),
            }).save({ session });
          }
        }
        if (evidence) {
          await m.shipments.updateOne(
            { tenant, awb: a.awb },
            {
              $set: {
                status: evidence.status,
                paymentMode: evidence.payment_mode,
                ...(a.kind === "reattempt" && evidence.next_attempt
                  ? {
                      nextAttempt: JSON.stringify({
                        date: evidence.next_attempt.date,
                        slot: evidence.next_attempt.slot,
                      }),
                    }
                  : {}),
                ...(opt ? { optedOut: true } : {}),
              },
            },
            { session },
          );
          if (opt) {
            const c = await m.conversations
              .findOne(convo)
              .session(session)
              .orFail();

            // Serialize the last sibling checks so concurrent commits cannot both
            // observe an unfinished peer and leave a fully synced identity pending.
            const locked = await m.identities.updateOne(
              {
                tenant,
                identity: c.get("identity"),
                suppressed: true,
                generation: a.generation,
              },
              { $inc: { version: 1 } },
              { session },
            );
            if (!locked.matchedCount) throw Error("Suppression changed");
            const siblings = await m.conversations
              .distinct("conversationId", {
                tenant,
                identity: c.get("identity"),
              })
              .session(session);
            if (
              !(await m.actions
                .exists({
                  tenant,
                  kind: "opt-out",
                  conversationId: { $in: siblings },
                  state: { $ne: "VERIFIED" },
                })
                .session(session))
            )
              await m.identities.updateOne(
                {
                  tenant,
                  identity: c.get("identity"),
                  suppressed: true,
                  generation: a.generation,
                },
                { $set: { syncState: "verified" } },
                { session },
              );
          }
        }
        if (!opt && !retry) {
          const changed = await m.conversations.updateOne(
            { ...convo, owner: "BOT", state: "PENDING" },
            {
              $set: {
                state: evidence ? "VERIFIED" : "REVIEW",
                ...(evidence ? { closedAt: new Date() } : { owner: "QUEUE" }),
              },
              $inc: { version: 1 },
            },
            { session },
          );
          if (changed.modifiedCount)
            await event(a, evidence ? "CLOSED" : "ESCALATED", session);
        }
      });
      if (retry) metrics.retries++;
      if (evidence) metrics.verified++;
      if (state === "REJECTED") metrics.rejected++;
      if (state === "UNCERTAIN" || state === "REVIEW") metrics.uncertain++;
      metrics.executionMs.push(Date.now() - begun);
      return state;
    }
    let dispatched = a.state !== "RESERVED";
    if (!["DISPATCHING", "UNCERTAIN", "RESERVED"].includes(a.state)) {
      await queue.settle(job, "CANCELED");
      return a.state;
    }
    const defer = () =>
      finish(job.tries >= 4 ? "REVIEW" : dispatched ? "UNCERTAIN" : "RESERVED");
    let w: Write;
    try {
      w = decodeAction(a, secret);
    } catch {
      return finish("REVIEW");
    }
    let baseline = Number(a.baseline);
    try {
      const awb = await resolve(a.awb);
      if (!dispatched) {
        const fresh = () =>
          opt ||
          (!!a.expiresAt &&
            a.expiresAt.getTime() > Date.now() &&
            (w.kind !== "reattempt" || allowed(w.body.date, Date.now())));
        if (!fresh()) return finish("CANCELED");
        const before = await remote.read(awb);
        if (
          before.awb !== awb ||
          before.opted_out ||
          (!opt && before.status !== "NDR") ||
          (w.kind === "prepaid" && before.payment_mode.toUpperCase() !== "COD")
        )
          return finish("REVIEW");
        if (
          w.kind === "address" &&
          (!/\d/.test(w.body.line1) || !(await remote.pin(w.body.pincode)))
        )
          return finish("CANCELED");
        baseline = count(before, w);
        let revoked = false;
        const response = await remote
          .send(awb, w, a.operationKey, async () => {
            await tx(async (session) => {
              await queue.settle(job, "RUNNING", session);
              const c = await m.conversations
                .findOne({
                  ...convo,
                  ...(opt
                    ? { state: "OPTED_OUT" }
                    : {
                        state: "PENDING",
                        owner: "BOT",
                        revision: a.revision,
                        version: a.authorizedVersion + 1,
                      }),
                })
                .session(session);
              if (!c || !fresh()) {
                revoked = true;
                throw Error("Revoked");
              }
              const who = await m.identities.updateOne(
                {
                  tenant,
                  identity: c.get("identity"),
                  suppressed: opt,
                  generation: a.generation,
                  ...(opt ? {} : { syncState: "none" }),
                },
                { $inc: { version: 1 } },
                { session },
              );
              if (!who.matchedCount) {
                revoked = true;
                throw Error("Hold");
              }
              const result = await m.actions.updateOne(
                {
                  ...filter,
                  state: "RESERVED",
                  active: true,
                  digest: a.digest,
                  payload: a.payload,
                  operationKey: a.operationKey,
                },
                {
                  $set: {
                    state: "DISPATCHING",
                    baseline: String(baseline),
                    dispatchedAt: new Date(),
                  },
                  $inc: { attempts: 1 },
                },
                { session },
              );
              if (!result.matchedCount) throw Error("Conflict");
              await event(a, "TMS_ATTEMPT", session);
            });
            dispatched = true;
            metrics.attempted++;
          })
          .catch(() => 0);
        if (!dispatched) return revoked ? finish("CANCELED") : defer();
        if ([400, 401, 403, 404, 422].includes(response))
          return finish("REJECTED");
      }
      if (!dispatched || !Number.isInteger(baseline) || baseline < 0)
        return finish("REVIEW");
      const start = Date.now();
      const after = await remote.read(awb);
      metrics.reconciliationMs.push(Date.now() - start);
      if (
        after.awb === awb &&
        Number.isSafeInteger(baseline) &&
        verified(w, baseline, after)
      )
        return finish("VERIFIED", after);
      return defer();
    } catch {
      return defer();
    }
  }
  async function run(targetId?: string) {
    const job =
      (await queue.claim(["suppress"], targetId)) ??
      (await queue.claim(["execute", "reconcile"], targetId));
    if (!job) {
      if (
        targetId &&
        (await m.actions.exists({
          tenant,
          actionId: targetId,
          state: "VERIFIED",
        }))
      )
        metrics.duplicates++;
      else metrics.idle++;
      return "IDLE";
    }
    return process(job);
  }
  return { metrics, run };
}
export async function timeline(
  m: Models,
  tenant: string,
  conversationId: string,
  after = 0,
) {
  return m.timeline
    .find(
      { tenant, conversationId, seq: { $gt: after } },
      { _id: 0, seq: 1, kind: 1, at: 1 },
    )
    .sort({ seq: 1 })
    .limit(100)
    .lean();
}
