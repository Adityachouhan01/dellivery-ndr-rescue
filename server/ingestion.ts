import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import type { Models } from "./models.js";
import { Failure, type Row, type binding, type Reader } from "./tms.js";
export type Scope = ReturnType<typeof binding>;
export function policy(
  suppressed: unknown,
  coverage: unknown,
  available = true,
) {
  if (suppressed === true) return "suppressed";
  if (!available || coverage === "unavailable") return "unavailable";
  if (suppressed === false && coverage === "eligible") return "eligible";
  return "unknown";
}
export function counters() {
  return {
    pages: 0,
    discovered: 0,
    inserted: 0,
    duplicates: 0,
    updated: 0,
    holds: 0,
  };
}
const knownReasons = [
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "COD_NOT_READY",
  "CUSTOMER_REFUSED",
  "FUTURE_DELIVERY_REQUESTED",
];
const languages = ["en", "hi", "ta", "hinglish"];
export function ingestion(m: Models, { tenant, hash }: Scope) {
  function ids(r: Row) {
    const digits = r.customer.phone
      .replace(/[^0-9]/g, "")
      .replace(/^(?:91|0)(?=\d{10}$)/, "");
    if (!/^\d{10}$/.test(digits)) throw new Failure("schema");
    return {
      identity: hash("phone", digits),
      awb: hash("awb", r.awb),
      ndrId: hash("ndr", r.ndr_id),
    };
  }
  async function put(
    r: Row,
    session: ClientSession,
    counts: ReturnType<typeof counters>,
    closed = false,
  ) {
    const { identity, awb, ndrId } = ids(r);
    const attemptedAt = new Date(r.attempted_at);
    const person = await m.identities.findOneAndUpdate(
      { tenant, identity },
      {
        $setOnInsert: { syncState: "hold", coverage: "unknown" },
        $inc: { version: 1 },
      },
      { session, upsert: true, returnDocument: "after" },
    );
    const status = policy(person?.get("suppressed"), person?.get("coverage"));
    counts.discovered++;
    if (status !== "eligible") counts.holds++;
    const first = await m.shipments.updateOne(
      { tenant, awb, identity },
      {
        $setOnInsert: {
          brandId: hash("brand", r.brand),
          paymentMode: "UNKNOWN",
          status: "UNKNOWN",
          latestAttempt: attemptedAt,
          optedOut: status === "suppressed",
        },
      },
      { upsert: true, session, timestamps: false },
    );
    if (!first.upsertedCount) {
      const change = await m.shipments.updateOne(
        { tenant, awb, identity, latestAttempt: { $lt: attemptedAt } },
        { $set: { latestAttempt: attemptedAt }, $inc: { sourceRevision: 1 } },
        { session },
      );
      if (change.modifiedCount) counts.updated++;
    }
    const conversationId = randomUUID();
    const created = await m.conversations.updateOne(
      { tenant, ndrId, awb, identity },
      {
        $setOnInsert: {
          conversationId,
          attemptedAt,
          attemptNo: r.attempt_no,
          reason: knownReasons.includes(r.reason_code)
            ? r.reason_code
            : "UNKNOWN",
          language: languages.includes(r.customer.preferred_language ?? "")
            ? r.customer.preferred_language
            : "unknown",
          state:
            status === "suppressed"
              ? "OPTED_OUT"
              : closed
                ? "CLOSED"
                : "REVIEW",
          owner: "QUEUE",
          seq: 1,
        },
      },
      { upsert: true, session, timestamps: false },
    );
    if (!created.upsertedCount) {
      counts.duplicates++;
      return;
    }
    counts.inserted++;
    await new m.timeline({
      tenant,
      awb,
      conversationId,
      seq: 1,
      eventId: randomUUID(),
      kind: "NDR_DISCOVERED",
    }).save({ session });
    await new m.receipts({
      tenant,
      sourceId: ndrId,
      kind: "ndr",
      outcome: "ingested",
      resultRef: conversationId,
    }).save({ session });
  }
  async function reconcile(
    r: Row,
    s: Awaited<ReturnType<Reader["shipment"]>> | null,
  ) {
    if (s && s.awb !== r.awb) throw new Failure("invalid");
    const { awb, identity } = ids(r);
    return m.shipments.db.transaction(async (session) => {
      const filter = { tenant, identity };
      if (!s) {
        await m.identities.updateOne(
          { ...filter, suppressed: false },
          { $set: { syncState: "hold", coverage: "unavailable" } },
          { session },
        );
        return;
      }
      const patch = {
        status: ["NDR", "REATTEMPT_SCHEDULED", "RTO_CONFIRMED"].includes(
          s.status,
        )
          ? s.status
          : "UNKNOWN",
        paymentMode: ["COD", "PREPAID_PENDING", "PREPAID"].includes(
          s.payment_mode.toUpperCase(),
        )
          ? s.payment_mode.toUpperCase()
          : "UNKNOWN",
      };
      const result = await m.shipments.updateOne(
        { ...filter, awb },
        { $set: patch },
        { session },
      );
      if (!result.matchedCount) throw new Failure("missing");
      if (s.opted_out) {
        await m.identities.updateOne(
          filter,
          {
            $set: {
              suppressed: true,
              syncState: "hold",
              coverage: "suppressed",
            },
            $inc: { version: 1 },
          },
          { session },
        );
        await m.shipments.updateMany(
          filter,
          { $set: { optedOut: true } },
          { session },
        );
        await m.conversations.updateMany(
          { ...filter, state: { $nin: ["VERIFIED", "CLOSED", "OPTED_OUT"] } },
          { $set: { state: "OPTED_OUT" }, $inc: { version: 1 } },
          { session },
        );
      }
      return result.modifiedCount;
    });
  }
  return { put, reconcile };
}
