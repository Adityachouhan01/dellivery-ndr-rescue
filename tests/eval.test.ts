import { it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { evaluator } from "../server/eval/router.js";
import { start } from "../server/agent/state-machine.js";
import { turn } from "../server/agent/orchestrator.js";
const path = "/api/eval/conversations";
it("binds evaluator-only credentials to isolated opaque sessions and exact shapes", async () => {
  const app = express()
    .use(express.json())
    .use(
      "/api/eval",
      evaluator({
        async start({ awb, tms_api_key }) {
          if (
            awb !== "fixture" ||
            !["fixture-a", "fixture-b"].includes(tms_api_key)
          )
            throw Error();
          const now = Date.parse("2026-12-21T04:00Z");
          let state = start(
            tms_api_key === "fixture-a" ? "en" : "hi",
            "COD_NOT_READY",
            now,
          );
          return {
            messages: [{ text: state.reply }],
            async turn(text) {
              state = await turn(state, text, {
                now,
                cod: true,
                serviceable: async () => false,
              });
              return state.reply ? [{ text: state.reply }] : [];
            },
          };
        },
      }),
    );
  await request(app).post(path).send({ awb: "fixture" }).expect(400);
  const a = await request(app)
    .post(path)
    .send({ awb: "fixture", tms_api_key: "fixture-a" })
    .expect(200);
  const b = await request(app)
    .post(path)
    .send({ awb: "fixture", tms_api_key: "fixture-b" })
    .expect(200);
  expect(a.body).toEqual({
    conversation_id: expect.any(String),
    messages: [{ text: expect.any(String) }],
  });
  expect(a.body.conversation_id).not.toBe(b.body.conversation_id);
  expect(a.body.messages).not.toEqual(b.body.messages);
  const endpoint = path + "/" + a.body.conversation_id + "/messages";
  await request(app)
    .post(endpoint)
    .send({ text: "hello", tenant: "fake" })
    .expect(400);
  const answer = await request(app)
    .post(endpoint)
    .send({ text: "prepaid" })
    .expect(200);
  expect(answer.body).toEqual({ messages: [{ text: expect.any(String) }] });
  await request(app)
    .post(endpoint)
    .send({ text: "stop" })
    .expect(200, { messages: [] });
  await request(app)
    .post(path + "/unknown/messages")
    .send({ text: "ok" })
    .expect(404);
});

import { vi } from "vitest";
it("expires the evaluator capability without operator credentials", async () => {
  const app = express()
    .use(express.json())
    .use(
      "/api/eval",
      evaluator({
        start: async () => ({ messages: [], turn: async () => [] }),
      }),
    );
  const { body } = await request(app)
    .post(path)
    .send({ awb: "fixture", tms_api_key: "fixture-only" })
    .expect(200);
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1800001);
  try {
    await request(app)
      .post(path + "/" + body.conversation_id + "/messages")
      .send({ text: "test" })
      .expect(404);
  } finally {
    now.mockRestore();
  }
});
