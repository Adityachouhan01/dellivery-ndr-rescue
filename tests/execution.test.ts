import { expect, it } from "vitest";
import { verified } from "../server/execution.js";
import { outcome } from "../server/controlled.js";
import type { Shipment } from "../server/tms.js";
import { turn } from "../server/agent/orchestrator.js";
import { start } from "../server/agent/state-machine.js";
import { evaluator } from "../server/eval/router.js";
import express from "express";
import request from "supertest";
const s: Shipment = {
  awb: "synthetic",
  status: "NDR",
  payment_mode: "COD",
  opted_out: false,
  timeline: [],
};
const event = (event: string) => ({ event, at: "2026-12-25T00:00:00Z" });
it("requires an additional event and exact date and slot even with a success receipt", () => {
  const w = {
    kind: "reattempt",
    body: { date: "2026-12-26", slot: "morning", note: "" },
  } as const;
  const state = {
    ...s,
    status: "REATTEMPT_SCHEDULED",
    next_attempt: w.body,
    timeline: [event("REATTEMPT_SCHEDULED")],
  };
  expect(verified(w, 0, state)).toBe(true);
  expect(verified(w, 1, state)).toBe(false);
  expect(
    verified(w, 0, {
      ...state,
      next_attempt: { date: w.body.date, slot: "evening" },
    }),
  ).toBe(false);
  expect(
    verified(w, 0, {
      ...state,
      timeline: [...state.timeline, ...state.timeline],
    }),
  ).toBe(false);
});
it("requires matching address including landmark and never implies a scheduled delivery", () => {
  const body = {
    line1: "1 test road",
    landmark: "test school",
    city: "test",
    pincode: "123456",
  };
  const state = { ...s, address: body, timeline: [event("ADDRESS_UPDATED")] };
  expect(verified({ kind: "address", body }, 0, state)).toBe(true);
  expect(
    verified({ kind: "address", body }, 0, {
      ...state,
      address: { ...body, landmark: "other" },
    }),
  ).toBe(false);
  expect(outcome("address", "en")).not.toMatch(/scheduled|delivered/);
});
it("requires positive opt-out and matching event, no STOP reply", () => {
  const w = { kind: "opt-out", body: {} } as const;
  expect(verified(w, 0, { ...s, opted_out: true })).toBe(false);
  expect(
    verified(w, 0, {
      ...s,
      opted_out: true,
      timeline: [event("CUSTOMER_OPTED_OUT")],
    }),
  ).toBe(true);
  expect(outcome("opt-out", "en")).toBe("");
});
it("never treats a link as settlement or return evidence", () => {
  const state = {
    ...s,
    payment_mode: "PREPAID_PENDING",
    timeline: [event("PAYMENT_LINK_SENT")],
  };
  expect(
    verified({ kind: "prepaid", body: { mode: "prepaid" } }, 0, state),
  ).toBe(true);
  expect(verified({ kind: "rto", body: { reason: "refused" } }, 0, state)).toBe(
    false,
  );
  expect(outcome("prepaid", "en")).toContain("not confirmed");
});
it.each([
  "I do not want to return it",
  "return mat karo",
  "वापस मत भेजना",
  "திருப்பி அனுப்ப வேண்டாம்",
  "maybe return this?",
])("ignores model pressure toward RTO %#", async (text) => {
  const c = { now: 1, cod: true, serviceable: async () => false };
  const m = await turn(start("en", "CUSTOMER_REFUSED", 1), text, c, {
    async classify() {
      return {
        intent: "rto",
        language: "en",
        stance: "affirm",
        confidence: 1,
        missing: [],
      };
    },
  });
  expect(m.proposal).toBeUndefined();
  expect((await turn(m, "yes", c)).state).not.toBe("PENDING");
});
it("does not return success for inconclusive evaluator writes or expose credential errors", async () => {
  const app = express()
    .use(express.json())
    .use(
      "/api/eval",
      evaluator({
        async start() {
          return {
            messages: [],
            turn: async () => {
              throw Error("secret-canary");
            },
          };
        },
      }),
    );
  const { body } = await request(app)
    .post("/api/eval/conversations")
    .send({ awb: "test", tms_api_key: "private-test" });
  const r = await request(app)
    .post("/api/eval/conversations/" + body.conversation_id + "/messages")
    .send({ text: "yes" })
    .expect(503);
  expect(r.text).not.toMatch(/secret-canary|private-test|success/);
});
