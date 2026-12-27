import { it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
const api = request(createApp());
async function login() {
  return (
    "Bearer " + (await api.post("/api/login").send({ demo: true })).body.token
  );
}
it("protects the queue", async () => {
  await api.get("/health").expect(200);
  await api.get("/api/demo").expect(401);
  await api.post("/api/login").send({}).expect(400);
});
it("rejects unowned replies and enforces STOP after takeover", async () => {
  const t = await login(),
    path = "/api/demo/DLV8042936701";
  const post = (action: string, text = "hello") =>
    api.post(path).set("Authorization", t).send({ action, text });
  await post("agent").expect(409);
  await post("takeover").expect(204);
  await post("takeover").expect(409);
  await post("agent").expect(204);
  await post("customer", "STOP!").expect(204);
  await post("agent").expect(409);
  await post("takeover").expect(409);
});
it("validates input and aggregates rows", async () => {
  const t = await login();
  const { body } = await api.get("/api/demo").set("Authorization", t);
  expect(body.metrics.total).toBe(body.rows.length);
  await api
    .post("/api/demo/" + body.rows[1].awb)
    .set("Authorization", t)
    .send({ action: "customer", text: " " })
    .expect(400);
  await api.post("/api/demo/logout").set("Authorization", t).expect(204);
  await api.get("/api/demo").set("Authorization", t).expect(401);
});
it("fails closed on both evaluator routes", async () => {
  for (const path of [
    "/api/eval/conversations",
    "/api/eval/conversations/id/messages",
  ]) {
    await api.post(path).expect(404);
    await request(createApp(undefined, true)).post(path).expect(503);
  }
});
