import { it, expect, vi } from "vitest";
import { Writable } from "node:stream";
import request from "supertest";
import { createApp } from "../server/app.js";
import { boot } from "../server/runtime.js";
import { config, diagnostics, approvedUri } from "../server/config.js";
import { safeLogger } from "../server/http.js";
import { auditLegacy } from "../server/migration.js";
import axios from "axios";

it.each([
  { APP_MODE: "live" },
  { APP_MODE: "pilot" },
  { APP_MODE: "evaluation" },
  { PROCESS_ROLE: "worker" },
  { ENABLE_EVAL_HOOKS: "true" },
  { ENABLE_TMS_POLLING: "true" },
  { ENABLE_TMS_WRITES: "true" },
  { ENABLE_LLM: "true" },
  { PORT: "0" },
  { ORIGIN: "https://other.invalid" },
  { APP_MODE: "foundation" },
  {
    APP_MODE: "foundation",
    MONGODB_URI: "mongodb://127.0.0.1:27017/?replicaSet=local",
    TEST_DB_NAME: "production",
    TEST_DATA_KEY: "1".repeat(64),
  },
])("rejects unsupported configuration %#", (input) => {
  expect(() => config(input)).toThrow();
});
it("rejects arbitrary hosts or unsafe Mongo options", () => {
  for (const uri of [
    "mongodb://example.invalid",
    "mongodb+srv://" +
      ["mockdb", "mockdb"].join(":") +
      "@fake.mongodb.net.invalid/",
    "mongodb+srv://" +
      ["mockdb", "mockdb"].join(":") +
      "@fake.mongodb.net/?tls=false",
    "mongodb+srv://" +
      ["mockdb", "mockdb"].join(":") +
      "@fake.mongodb.net/?tlsAllowInvalidCertificates=true",
  ])
    expect(approvedUri(uri)).toBe(false);
});
it("ignores inactive credentials in demo and produces allowlisted diagnostics", async () => {
  const canary = "PRIVATE_CANARY";
  const input = {
    LLM_PROVIDER: "groq",
    MONGODB_URI: canary,
    GROQ_API_KEY: canary,
    TMS_API_KEY: canary,
  };
  expect(JSON.stringify(diagnostics(config(input)))).not.toContain(canary);
  const external = vi
    .spyOn(axios, "request")
    .mockRejectedValue(Error("No providers"));
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(Error("No fetch"));
  try {
    const server = await boot(input, true);
    try {
      expect(server.db).toBeUndefined();
      expect(server.info.effects).toBe(false);
      expect(external).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  } finally {
    vi.restoreAllMocks();
  }
});
it("allows only status in diagnostic events, including errors with canaries", () => {
  let output = "";
  const logger = safeLogger(
    new Writable({
      write(chunk, _enc, next) {
        output += chunk.toString();
        next();
      },
    }),
  );
  const unsafe = {
    status: 400,
    password: "PRIVATE_CANARY",
    body: { address: "PRIVATE_CANARY" },
  };
  logger(unsafe);
  expect(Object.keys(JSON.parse(output)).sort()).toEqual([
    "level",
    "msg",
    "status",
    "time",
  ]);
  expect(output).not.toContain("PRIVATE_CANARY");
});
it("enforces CORS, request size, strict input, readiness and opaque errors", async () => {
  const api = request(createApp());
  await api.get("/ready").expect(200, { ok: true, mode: "synthetic" });
  await api
    .get("/health")
    .set("Origin", "http://127.0.0.1:5173")
    .expect("Access-Control-Allow-Origin", "http://127.0.0.1:5173");
  await api
    .get("/health")
    .set("Origin", "https://untrusted.invalid")
    .expect(403);
  await api
    .post("/api/login")
    .send({ demo: true, tenant: "untrusted" })
    .expect(400);
  await api
    .post("/api/login")
    .send({ text: "x".repeat(9000) })
    .expect(413);
  const bad = await api
    .post("/api/login")
    .type("json")
    .send('{"PRIVATE_CANARY"')
    .expect(400);
  expect(bad.text).not.toContain("PRIVATE_CANARY");
});
it("requires bearer scheme and expires the demo session", async () => {
  let now = 100;
  const api = request(
    createApp(
      undefined,
      false,
      undefined,
      () => now,
      () => "fixture-token",
    ),
  );
  await api.post("/api/login").send({ demo: true }).expect(200);
  await api.get("/api/demo").set("Authorization", "fixture-token").expect(401);
  now += 8 * 3600000;
  await api
    .get("/api/demo")
    .set("Authorization", "Bearer fixture-token")
    .expect(401);
});
it("dry run quarantines both sides of duplicates and incomplete provenance", () => {
  const row = {
    tenant: "fixture-a",
    ndr: "test",
    awb: "test",
    identityHash: "test",
    suppressed: true,
    attemptedAt: "2026-12-25T00:00:00Z",
  };
  expect(
    auditLegacy([
      row,
      row,
      { ...row, tenant: "fixture-b" },
      { ...row, suppressed: undefined },
    ]),
  ).toEqual({
    version: 1,
    total: 4,
    incomplete: 1,
    duplicates: 2,
    eligibleForReview: 1,
  });
});
