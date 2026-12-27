import { it, beforeAll, afterAll, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openDatabase, type Store } from "../server/database.js";
import { isolated, restart } from "./restart.mjs";
import { mock } from "../server/llm/mock.js";
import { grace } from "../server/agent/state-machine.js";
import { createConnection } from "mongoose";
function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let replica: MongoMemoryReplSet, db: Store, uri: string;
let settings: ReturnType<typeof isolated>;
const now = Date.parse("2026-12-21T04:00:00Z");
const f = {
  ndrId: "fixture-turn",
  awb: "fixture-awb",
  contact: "fixture-contact",
};
const opening = {
  kind: "open",
  version: 0,
  now,
  clientId: "start",
  ndrId: f.ndrId,
  reason: "ADDRESS_ISSUE",
  language: "en",
} as const;
const msg = (text: string, version: number, clientId = "turn" + version) => ({
  kind: "message" as const,
  version,
  now,
  clientId,
  ndrId: f.ndrId,
  text,
});
beforeAll(async () => {
  const exe = resolve("work/mongod/mongod.exe");
  replica = await MongoMemoryReplSet.create({
    binary: {
      version: "8.0.12",
      downloadDir: resolve("work/replica-binaries"),
      systemBinary:
        process.platform === "win32" && existsSync(exe) ? exe : undefined,
    },
    replSet: { count: 1, storageEngine: "wiredTiger", ip: "127.0.0.1" },
  });
  uri = replica.getUri();
  settings = isolated(uri);
  db = await openDatabase(settings);
}, 240000);
afterAll(async () => {
  await db?.close();
  await replica?.stop();
}, 60000);
it("rejects stale revisions and persists one encrypted action for racing confirmations", async () => {
  const tenant = "fixture-agent",
    repo = db.scope(tenant);
  await repo.create(f);
  await repo.agent(opening);
  const first = await repo.agent(msg("tomorrow morning", 1));
  expect(first.state).toBe("CONFIRMING");
  const edit = await repo.agent(msg("evening instead", 2));
  expect(edit).toMatchObject({ revision: 2, state: "CONFIRMING" });
  const result = await Promise.allSettled([
    repo.agent({ ...msg("yes", 3, "one"), revision: 2 }),
    repo.agent({ ...msg("yes", 3, "two"), revision: 2 }),
  ]);
  expect(
    result.some((x) => x.status === "fulfilled" && x.value.state === "PENDING"),
  ).toBe(true);
  expect((await repo.snapshot(f.ndrId))?.state).toBe("PENDING");
  const inspect = await createConnection(uri, {
    dbName: settings.TEST_DB_NAME,
  }).asPromise();
  try {
    const actions = await inspect
      .collection("actions")
      .find({ tenant })
      .toArray();
    expect(actions.length).toBe(1);
    expect(actions[0].state).toBe("RESERVED");
    expect(JSON.stringify(actions)).not.toContain("evening");
    expect(
      JSON.stringify(
        await inspect.collection("messages").find({ tenant }).toArray(),
      ),
    ).not.toContain("tomorrow");
  } finally {
    await inspect.close();
  }
  expect(await db.scope("fixture-beta").snapshot(f.ndrId)).toBeNull();
});
it("rejects delayed provider response on takeover, allows STOP despite stale ownership and blocks future siblings", async () => {
  const repo = db.scope("fixture-owner");
  await repo.create(f);
  await repo.agent(opening);
  const pending = latch(),
    started = latch();
  const answer = repo.agent(msg("tomorrow morning", 1), {
    provider: {
      async classify(x, s) {
        started.resolve();
        await pending.promise;
        return mock.classify(x, s);
      },
    },
  });
  await started.promise;
  await repo.agent({
    ...opening,
    kind: "takeover",
    clientId: "handoff",
    version: 1,
  });
  pending.resolve();
  await expect(answer).rejects.toThrow();
  await repo.agent(msg("STOP", 0));
  await repo.create({ ...f, ndrId: "fixture-next", awb: "fixture-next" });
  expect((await repo.snapshot("fixture-next"))?.blocked).toBe(true);
  await expect(
    repo.agent({ ...opening, ndrId: "fixture-next" }),
  ).rejects.toThrow();
});
it("preserves one reminder and escalation across connection restart", async () => {
  let repo = db.scope("fixture-reminder");
  await repo.create(f);
  await repo.agent(opening);
  await repo.agent({
    ...opening,
    kind: "tick",
    version: 1,
    now: now + grace,
    clientId: "tick",
  });
  await db.close();
  db = await openDatabase(settings);
  repo = db.scope("fixture-reminder");
  await repo.agent({
    ...opening,
    kind: "tick",
    version: 2,
    now: now + 2 * grace,
    clientId: "later",
  });
  const state = await repo.snapshot(f.ndrId);
  expect(state?.messages.length).toBe(2);
  expect(state?.state).toBe("REVIEW");
});
it("restores the pending proposal in a separate backend process", async () => {
  await restart(uri, true);
}, 120000);

import { bindModels } from "../server/models.js";
import { execution, timeline } from "../server/execution.js";
import { jobs } from "../server/jobs.js";
import type { MutationPort, Shipment } from "../server/tms.js";
import { gate } from "../server/controlled.js";
import { poller } from "../server/poll.js";
import { reader, binding } from "../server/tms.js";
import { worker } from "../server/jobs.js";
import { turn } from "../server/agent/orchestrator.js";
import { start } from "../server/agent/state-machine.js";
it.each(["worst support ever", "பயனற்ற உதவி", "பயனற்ற பதில்"])(
  "closes abusive language without return %#",
  async (text) => {
    const state = await turn(start("en", "CUSTOMER_REFUSED", now), text, {
      now,
      cod: true,
      serviceable: async () => false,
    });
    expect(state.state).toBe("CLOSED");
    expect(state.proposal).toBeUndefined();
  },
);
it("requires the explicit isolated mode", () => {
  expect(() => gate({})).toThrow();
  expect(() =>
    gate({ PHASE8_MODE: "fresh-sandbox", ENABLE_TMS_WRITES: "true" }),
  ).toThrow();
});
it.each([
  "lost",
  "server",
  "interruption",
  "exhaust",
  "expired",
  "tamper",
  "stale",
  "suppression",
  "takeover",
  "permanent",
  "concurrent",
  "crash",
])(
  "durable dispatch %s",
  async (fault) => {
    const tenant = "fixture-" + fault;
    const repo = db.scope(tenant);
    const id = await repo.create(f);
    const clock = Date.now();
    await repo.agent({ ...opening, now: clock });
    await repo.agent({ ...msg("prepaid", 1), now: clock });
    await repo.agent({ ...msg("yes", 2), now: clock });
    const inspect = await createConnection(uri, {
      dbName: settings.TEST_DB_NAME,
      autoIndex: false,
      autoCreate: false,
    }).asPromise();
    try {
      const m = bindModels(inspect);
      const a = await m.actions.findOne({ tenant }).orFail(),
        target = String(a.get("actionId"));
      const criteria = { tenant, targetId: target };
      const secret = Buffer.from(settings.TEST_DATA_KEY, "hex");
      const shipment: Shipment = {
        awb: "synthetic",
        status: "NDR",
        payment_mode: "COD",
        opted_out: false,
        timeline: [],
      };
      let writes = 0,
        reads = 0;
      const remote: MutationPort = {
        pin: async () => false,
        read: async () => {
          reads++;
          if (fault === "interruption" && reads === 2) throw Error();
          if (fault === "stale")
            await m.jobs.updateOne(criteria, { $inc: { fence: 1 } });
          return structuredClone(shipment);
        },
        send: async (_, w, k, acquire) => {
          if (fault === "takeover")
            await m.conversations.updateOne(
              { tenant },
              { $set: { owner: "HUMAN" } },
            );
          if (fault === "suppression") await repo.stop(f.ndrId);
          await acquire();
          writes++;
          expect(k).toBe(a.get("operationKey"));
          expect(w.kind).toBe("prepaid");
          if (fault === "permanent") return 422;
          if (fault === "exhaust") return 500;
          shipment.payment_mode = "PREPAID_PENDING";
          shipment.timeline.push({
            event: "PAYMENT_LINK_SENT",
            at: "2026-12-26",
          });
          if (fault === "lost") throw Error();
          return fault === "server" ? 500 : 200;
        },
      };
      if (fault === "expired")
        await m.actions.updateOne(
          { tenant },
          { $set: { expiresAt: new Date(0) } },
        );
      if (fault === "tamper")
        await inspect
          .collection("actions")
          .updateOne({ tenant }, { $set: { payload: "corrupt" } });
      if (fault === "crash") {
        await jobs(m, tenant).claim(["execute"]);
        await m.actions.updateOne(
          { tenant },
          { $set: { state: "DISPATCHING", baseline: "0" } },
        );
        await m.jobs.updateOne(criteria, { $set: { leaseUntil: new Date(0) } });
        shipment.payment_mode = "PREPAID_PENDING";
        shipment.timeline.push({
          event: "PAYMENT_LINK_SENT",
          at: "2026-12-26",
        });
      }
      const build = () =>
        execution(m, tenant, secret, remote, async () => "synthetic");
      if (fault === "stale") {
        await expect(build().run(target)).rejects.toThrow();
        expect(writes).toBe(0);
        return;
      }
      const outcomes = await Promise.all([
        build().run(target),
        build().run(target),
      ]);
      expect(outcomes).toContain("IDLE");
      if (["interruption", "exhaust"].includes(fault)) {
        for (let i = 0; i < (fault === "exhaust" ? 3 : 1); i++) {
          await m.jobs.updateOne(criteria, { $set: { dueAt: new Date(0) } });
          await build().run(target);
        }
      }
      if (["expired", "tamper", "takeover", "suppression"].includes(fault)) {
        expect(writes).toBe(0);
        return;
      }
      expect(writes).toBe(fault === "crash" ? 0 : 1);
      expect(
        (await m.actions.findOne({ tenant, actionId: target }))?.get("state"),
      ).toBe(
        fault === "exhaust"
          ? "REVIEW"
          : fault === "permanent"
            ? "REJECTED"
            : "VERIFIED",
      );
      expect(
        (await timeline(m, tenant, id)).filter((x) => x.kind === "TMS_VERIFIED")
          .length,
      ).toBe(["permanent", "exhaust"].includes(fault) ? 0 : 1);
    } finally {
      await inspect.close();
    }
  },
  30000,
);
it("runs one mock ingestion cycle and durable timer through controlled workers", async () => {
  const tenant = "fixture-clock",
    repo = db.scope(tenant);
  await repo.create(f);
  await repo.agent(
    { ...opening, now: Date.now() - 5000 },
    { reminderMs: 1000 },
  );
  const inspect = await createConnection(uri, {
    dbName: settings.TEST_DB_NAME,
    autoIndex: false,
    autoCreate: false,
  }).asPromise();
  try {
    const m = bindModels(inspect);
    const q = jobs(m, tenant);
    const mockReader = reader(
      async () => ({
        status: 200,
        data: { page: 1, per_page: 5, total: 0, next_page: null, data: [] },
      }),
      { acquire: async () => async () => {}, cool: async () => {} },
    );
    const p = poller(m, binding(Buffer.alloc(32), "fixture-key"), mockReader, {
      size: 5,
    });
    const ctl = new AbortController();
    await worker(
      ctl.signal,
      db.ready,
      [
        () => p.run(ctl.signal),
        () => q.reminder(repo, { graceMs: 1000 }),
        async () => ctl.abort(),
      ],
      true,
    );
    expect(mockReader.stats.requests).toBe(1);
    expect((await repo.snapshot(f.ndrId))?.state).toBe("REMINDED");
    expect(await q.reminder(repo)).toBe(false);
    await repo.agent({ ...msg("online payment link", 2), now: Date.now() });
    expect(
      await m.jobs.countDocuments({ tenant, state: "READY", kind: "handover" }),
    ).toBe(0);
  } finally {
    await inspect.close();
  }
});

import { vi } from "vitest";
import * as tms from "../server/tms.js";
import { controlled } from "../server/controlled.js";
import { evaluator } from "../server/eval/router.js";
import express from "express";
import request from "supertest";
import { allowed, ist } from "../server/agent/rules.js";
it("verifies all synthetic actions through HTTP, binds credential and syncs STOP", async () => {
  const inspect = await createConnection(uri, {
    dbName: settings.TEST_DB_NAME,
    autoIndex: false,
    autoCreate: false,
  }).asPromise();
  const m = bindModels(inspect);
  const master = Buffer.alloc(32),
    token = "fixture-provider";
  const scope = binding(master, token);
  const remote = new Map<string, Shipment>(),
    reasons = new Map<string, string>();
  const port: MutationPort = {
    read: async (id) => structuredClone(remote.get(id)!),
    pin: async (pin) => pin === "123456",
    send: async (id, w, _, acquire) => {
      await acquire();
      const s = remote.get(id)!;
      if (w.kind === "address") s.address = w.body;
      if (w.kind === "reattempt") {
        s.status = "REATTEMPT_SCHEDULED";
        s.next_attempt = w.body;
      }
      if (w.kind === "rto") s.status = "RTO_CONFIRMED";
      if (w.kind === "prepaid") s.payment_mode = "PREPAID_PENDING";
      if (w.kind === "opt-out") s.opted_out = true;
      s.timeline.push({
        event: {
          address: "ADDRESS_UPDATED",
          reattempt: "REATTEMPT_SCHEDULED",
          prepaid: "PAYMENT_LINK_SENT",
          rto: "RTO_CONFIRMED",
          "opt-out": "CUSTOMER_OPTED_OUT",
        }[w.kind],
        at: new Date().toISOString(),
      });
      return 200;
    },
  };
  const reads = reader(
    async (_, q) => ({
      status: 200,
      data: {
        page: 1,
        per_page: 1,
        next_page: null,
        total: 1,
        data: [
          {
            awb: q.awb,
            ndr_id: q.awb,
            reason_code: reasons.get(String(q.awb)),
            payment_mode: "COD",
            brand: "generated",
            attempted_at: new Date().toISOString(),
            attempt_no: 1,
            customer: { phone: "0000000000" },
          },
        ],
      },
    }),
    { acquire: async () => async () => {}, cool: async () => {} },
  );
  const spy = vi.spyOn(tms, "controlledTms").mockImplementation(() => ({
    port,
    scope,
    reads,
    stats: { creation: 0, mutation: 0, creationStatus: 0 },
    async restoreFresh(awb, kind) {
      if (!remote.has(awb) || kind !== "opt-out") throw Error();
    },
    async create(reason) {
      const awb = "test" + remote.size;
      reasons.set(awb, reason);
      remote.set(awb, {
        awb,
        status: "NDR",
        opted_out: false,
        payment_mode: "COD",
        timeline: [{ event: "DELIVERY_FAILED", at: new Date().toISOString() }],
      });
      return { awb, ndr_id: awb };
    },
  }));
  try {
    const live = controlled(m, master, token, new AbortController().signal);
    const route = "/api/eval/conversations";
    const app = express()
      .use(express.json())
      .use("/api/eval", evaluator(live.handler));
    const date = [1, 2, 3]
      .map((n) => ist(Date.now(), n))
      .find((d) => allowed(d, Date.now()));
    for (const [kind, lang, text, yes] of [
      ["reattempt", "ta", date + " காலை", "ஆம்"],
      ["address", "en", "12 road, near school, city test, PIN 123456", "yes"],
      ["prepaid", "hinglish", "pay online karna hai", "haan"],
      ["rto", "hi", "वापस ले जाइए", "हाँ"],
      ["opt-out", "ta", "நிறுத்து", ""],
    ] as const) {
      const awb = await live.create(kind, lang);
      await request(app)
        .post(route)
        .send({ awb, tms_api_key: "other-credential" })
        .expect(503);
      const { body } = await request(app)
        .post(route)
        .send({ awb, tms_api_key: token })
        .expect(200);
      const path = route + "/" + body.conversation_id + "/messages";
      const r = await request(app).post(path).send({ text }).expect(200);
      if (yes) {
        expect(r.body.messages.length).toBe(1);
        const confirmed = await request(app)
          .post(path)
          .send({ text: yes })
          .expect(200);
        expect(confirmed.body.messages.length).toBe(1);
      } else expect(r.body.messages.length).toBe(0);
    }
    expect(live.engine.metrics.verified).toBe(5);
    const pending = await m.actions.find({
      tenant: live.tenant,
      kind: "opt-out",
      state: "RESERVED",
    });
    expect(pending).toHaveLength(4);
    const ids = pending.map((a) => String(a.get("actionId")));
    try {
      vi.stubEnv("PHASE8_SYNC", "off");
      await expect(live.resume("opt-out", "ta", ids[0])).rejects.toThrow();
      vi.stubEnv("PHASE8_SYNC", "approved-four");
      const restarted = controlled(
        m,
        master,
        token,
        new AbortController().signal,
      );
      expect(
        await Promise.all(
          ids.map((id) => restarted.resume("opt-out", "ta", id)),
        ),
      ).toEqual(Array(4).fill("VERIFIED"));
      expect(await restarted.resume("opt-out", "ta", ids[0])).toBeUndefined();
      expect(
        [...remote.values()].every(
          (s) =>
            s.opted_out &&
            s.timeline.filter((e) => e.event === "CUSTOMER_OPTED_OUT")
              .length === 1,
        ),
      ).toBe(true);
      expect(
        await m.identities.countDocuments({
          tenant: live.tenant,
          suppressed: true,
          syncState: "verified",
        }),
      ).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(
      await m.identities.countDocuments({
        tenant: live.tenant,
        suppressed: true,
      }),
    ).toBe(1);
  } finally {
    spy.mockRestore();
    await inspect.close();
  }
}, 30000);
