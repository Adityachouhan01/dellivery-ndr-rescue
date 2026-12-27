import { beforeAll, afterAll, it, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { isolated, restart } from "./restart.mjs";
import { openDatabase, type Store } from "../server/database.js";
import { bindModels, type Models } from "../server/models.js";
import { boot } from "../server/runtime.js";
let repl: MongoMemoryReplSet,
  db: Store,
  m: Models,
  uri: string,
  inspect: mongoose.Connection;
const f = {
  ndrId: "fixture-one",
  awb: "fixture-awb",
  contact: "fixture-contact",
};
const tenant = "fixture-alpha";
beforeAll(async () => {
  const exe = resolve("work/mongod/mongod.exe");
  repl = await MongoMemoryReplSet.create({
    binary: {
      version: "8.0.12",
      downloadDir: resolve("work/replica-binaries"),
      systemBinary:
        process.platform === "win32" && existsSync(exe) ? exe : undefined,
    },
    replSet: { count: 1, storageEngine: "wiredTiger", ip: "127.0.0.1" },
  });
  uri = repl.getUri();
  const settings = isolated(uri);
  db = await openDatabase(settings);
  inspect = await mongoose
    .createConnection(uri, {
      dbName: settings.TEST_DB_NAME,
      autoIndex: false,
      autoCreate: false,
    })
    .asPromise();
  m = bindModels(inspect);
}, 240000);
afterAll(async () => {
  await inspect?.close();
  await db?.close();
  await repl?.stop();
}, 60000);
it("restarts the actual backend and retains message, conversation, same-identity STOP and tenant denial", async () => {
  await restart(uri);
}, 120000);
it("enforces unique NDR per tenant and permits identical IDs for a different tenant", async () => {
  const a = db.scope(tenant),
    b = db.scope("fixture-beta");
  await a.create(f);
  expect(await b.snapshot(f.ndrId)).toBeNull();
  await expect(b.stop(f.ndrId)).rejects.toThrow();
  await expect(a.create(f)).rejects.toMatchObject({ code: 11000 });
  await b.create(f);
  const c = await m.conversations.findOne({ tenant, ndrId: f.ndrId }).orFail();
  const copy = c.toObject();
  Reflect.deleteProperty(copy, "_id");
  await expect(
    m.conversations.create({ ...copy, conversationId: "another" }),
  ).rejects.toMatchObject({ code: 11000 });
  expect(await m.conversations.countDocuments({ ndrId: f.ndrId })).toBe(2);
});
it("serializes concurrent sends and rolls back conflicting message insert and sequence", async () => {
  const tenant = "fixture-race";
  const a = db.scope(tenant);
  await a.create(f);
  const results = await Promise.allSettled([
    a.append(f.ndrId, "fixture-a", 0),
    a.append(f.ndrId, "fixture-b", 0),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const msg = await m.messages.findOne({ tenant }).orFail();
  expect(msg.get("body")).not.toContain("Synthetic message");
  const before = await a.snapshot(f.ndrId);
  expect(before?.messages).toEqual(["Synthetic message"]);
  await expect(
    a.append(f.ndrId, String(msg.get("clientId")), 1),
  ).rejects.toMatchObject({ code: 11000 });
  expect(await a.snapshot(f.ndrId)).toEqual(before);
  expect(await m.timeline.countDocuments({ tenant })).toBe(2);
});
it("atomically suppresses multiple cases with stable unique action records and canceled jobs", async () => {
  const tenant = "fixture-stop";
  const a = db.scope(tenant);
  await a.create(f);
  await db.scope("fixture-other").create(f);
  await a.append(f.ndrId, "fixture-msg", 0);
  await a.create({ ...f, ndrId: "fixture-two", awb: "fixture-two" });
  await Promise.all([a.stop(f.ndrId), a.stop("fixture-two")]);
  expect(await m.actions.countDocuments({ tenant })).toBe(2);
  expect(await m.jobs.countDocuments({ tenant, state: "CANCELED" })).toBe(1);
  expect(await m.jobs.countDocuments({ tenant, kind: "suppress" })).toBe(2);
  expect((await db.scope("fixture-other").snapshot(f.ndrId))?.blocked).toBe(
    false,
  );
  const action = (await m.actions.findOne({ tenant }).orFail()).toObject();
  Reflect.deleteProperty(action, "_id");
  await expect(
    m.actions.create({
      ...action,
      actionId: "different",
      revision: 5,
      generation: 5,
    }),
  ).rejects.toMatchObject({
    code: 11000,
    keyPattern: { tenant: 1, operationKey: 1 },
  });
});
it("fails closed with an unknown identity", async () => {
  const a = db.scope("fixture-unknown");
  await a.create(f);
  await m.identities.deleteOne({ tenant: "fixture-unknown" });
  expect((await a.snapshot(f.ndrId))?.blocked).toBe(true);
  await expect(a.append(f.ndrId, "fixture-block", 0)).rejects.toThrow();
});
import { sharedBudget } from "../server/budget.js";
import { binding, reader, sandbox, origin, type Row } from "../server/tms.js";
import { ingestion } from "../server/ingestion.js";
import { poller } from "../server/poll.js";
import { rehearsal } from "../server/ledger.js";
const fixtureRow = (id: string): Row => ({
  ndr_id: id,
  awb: "shipment" + id,
  brand: "synthetic",
  attempt_no: 1,
  attempted_at: "2026-12-25T00:00:00Z",
  payment_mode: "COD",
  reason_code: "ADDRESS_ISSUE",
  customer: { phone: "0000000000" },
});
const scope6 = (token: string) => binding(Buffer.alloc(32), "fixture-" + token);
const noNetwork = { acquire: async () => async () => {}, cool: async () => {} };
it("coordinates two database clients, independent keys, cooldown and 25-start window", async () => {
  const fp = scope6("one").tenant;
  const second = bindModels(
    await mongoose
      .createConnection(uri, {
        dbName: inspect.name,
        autoCreate: false,
        autoIndex: false,
      })
      .asPromise(),
  );
  try {
    const a = sharedBudget(m, fp),
      b = sharedBudget(second, fp);
    const release = await a.acquire("poll", AbortSignal.timeout(4000));
    await release();
    await expect(b.acquire("poll", AbortSignal.timeout(220))).rejects.toThrow();
    const other = await sharedBudget(second, scope6("other").tenant).acquire(
      "poll",
      AbortSignal.timeout(2000),
    );
    await other();
    await b.cool(10000);
    const col = m.budgets.db.db!.collection("budgets");
    await col.updateOne(
      { fingerprint: fp },
      { $set: { nextSlot: new Date(0) } },
    );
    await expect(a.acquire("poll", AbortSignal.timeout(220))).rejects.toThrow();
    await col.updateOne(
      { fingerprint: fp },
      {
        $set: { blockedUntil: new Date(0), starts: Array(25).fill(new Date()) },
      },
    );
    await expect(b.acquire("poll", AbortSignal.timeout(220))).rejects.toThrow();
    await col.updateOne(
      { fingerprint: fp },
      { $set: { starts: Array(25).fill(new Date(0)) } },
    );
    const last = await b.acquire("poll", AbortSignal.timeout(2000));
    await last();
  } finally {
    await second.feeds.db.close();
  }
}, 15000);
it("serializes competing leases, stops repeated pages, resumes checkpoint and rescans moving pages", async () => {
  const scope = scope6("move"),
    { tenant } = scope;
  let order = ["a", "a"];
  const fake = reader(async (_, params) => {
    const page = Number(params.page);
    return {
      status: 200,
      data: {
        page,
        per_page: 1,
        next_page: page === order.length ? null : page + 1,
        total: order.length,
        data: [fixtureRow(order[page - 1])],
      },
    };
  }, noNetwork);
  const worker = () => poller(m, scope, fake, { size: 1 });
  const signal = new AbortController().signal;
  const attempts = await Promise.allSettled([
    worker().run(signal),
    worker().run(signal),
  ]);
  expect(attempts.filter((r) => r.status === "rejected")).toHaveLength(1);
  expect(await m.conversations.countDocuments({ tenant })).toBe(1);
  const feed = await m.feeds.findOne({ tenant });
  expect(feed?.get("page")).toBe(2);
  const reset = () =>
    m.feeds.updateOne(
      { tenant },
      { $set: { nextRunAt: new Date(0), leaseUntil: new Date(0) } },
    );
  order = ["a", "b"];
  await reset();
  expect((await worker().run(signal))?.inserted).toBe(1);
  await m.conversations.updateMany(
    { tenant },
    { $set: { owner: "HUMAN", state: "CLOSED" } },
  );
  order = ["c", "a", "b"];
  await reset();
  expect(await worker().run(signal)).toMatchObject({
    inserted: 1,
    duplicates: 2,
    holds: 3,
  });
  expect(
    await m.conversations.countDocuments({
      tenant,
      owner: "HUMAN",
      state: "CLOSED",
    }),
  ).toBe(2);
  expect(await m.receipts.countDocuments({ tenant })).toBe(3);
  await expect(worker().loop(false, signal)).rejects.toThrow("invalid");
});
it("ingests concurrent duplicates once and preserves STOP across AWBs, attempts and tenant boundaries", async () => {
  const scope = scope6("safe"),
    { tenant } = scope;
  const data = fixtureRow("same");
  const feed = reader(
    async (_, p) => ({
      status: 200,
      data: {
        data: [data],
        page: 1,
        next_page: null,
        total: 1,
        per_page: p.per_page,
      },
    }),
    noNetwork,
  );
  const signal = new AbortController().signal;
  const run = (size: number) => poller(m, scope, feed, { size }).run(signal);
  const results = await Promise.allSettled([run(1), run(2)]);
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  expect(await m.conversations.countDocuments({ tenant })).toBe(1);
  const repo = ingestion(m, scope);
  await repo.reconcile(data, {
    awb: data.awb,
    status: "NDR",
    payment_mode: "COD",
    opted_out: true,
    timeline: [],
  });
  await run(3);
  const next = {
    ...data,
    ndr_id: "second",
    attempt_no: 2,
    attempted_at: "2026-12-26T00:00:00Z",
  };
  const nextFeed = reader(
    async () => ({
      status: 200,
      data: {
        data: [next, fixtureRow("other")],
        page: 1,
        next_page: null,
        total: 2,
        per_page: 5,
      },
    }),
    noNetwork,
  );
  expect(
    await poller(m, scope, nextFeed, { size: 5 }).run(signal),
  ).toMatchObject({ inserted: 2, updated: 1, holds: 2 });
  expect(
    await m.conversations.countDocuments({ tenant, state: "OPTED_OUT" }),
  ).toBe(3);
  expect(await m.shipments.countDocuments({ tenant })).toBe(2);
  const alternate = scope6("distinct");
  await poller(m, alternate, feed).run(signal);
  expect(
    await m.identities.countDocuments({
      tenant: alternate.tenant,
      suppressed: true,
    }),
  ).toBe(0);
  expect(JSON.stringify(await m.conversations.find({ tenant }))).not.toContain(
    data.customer.phone,
  );
});
it.each(["lost", "crash"] as const)(
  "uses a single immutable key across concurrent confirmations and %s",
  async (fault) => {
    const tenant = "fixture-" + fault;
    const id = await db.scope(tenant).create(f);
    await m.conversations.updateOne(
      { tenant },
      { $set: { state: "CONFIRMING" } },
    );
    const intent = {
      conversationId: id,
      revision: 0,
      version: 0,
      request: { kind: "rto", body: { reason: "fixture refusal" } },
    } as const;
    const ledger = () => rehearsal(m, tenant, Buffer.alloc(32));
    const [key, k] = await Promise.all([
      ledger().reserve(intent),
      ledger().reserve(intent),
    ]);
    expect(k).toEqual(key);
    await expect(
      ledger().reserve({
        ...intent,
        request: { kind: "rto", body: { reason: "edited" } },
      }),
    ).rejects.toThrow("Conflict");
    const remote = new Set<string>();
    if (await ledger().dispatch(key, fault)) remote.add(key);
    expect(await ledger().dispatch(k, fault)).toBe(false);
    expect(await ledger().reserve(intent)).toBe(key);
    expect(
      await ledger().reconcile(key, {
        verify: async () => ({ matches: false, newEvents: 0 }),
      }),
    ).toBe(false);
    expect(
      await ledger().reconcile(key, {
        verify: async (op) => ({
          matches: remote.has(op),
          newEvents: remote.size,
        }),
      }),
    ).toBe(true);
    expect(
      await m.actions.countDocuments({
        tenant,
        state: "VERIFIED",
        attempts: 1,
      }),
    ).toBe(1);
  },
);
it("rejects nonpinned origins and mismatched credential namespaces before dispatch", () => {
  expect(() =>
    sandbox("synthetic", "http://localhost", Buffer.alloc(32), m),
  ).toThrow("invalid");
  expect(() => sandbox("synthetic", origin, Buffer.alloc(32), m)).toThrow(
    "auth",
  );
});
it("fences a stalled poll after lease loss and rolls back its page", async () => {
  const scope = scope6("fence"),
    { tenant } = scope;
  const signal = new AbortController().signal;
  const stale = reader(async () => {
    await m.feeds.updateOne(
      { tenant },
      { $inc: { fence: 1 }, $set: { leaseUntil: new Date(0) } },
    );
    return {
      status: 200,
      data: {
        page: 1,
        per_page: 5,
        next_page: null,
        total: 1,
        data: [fixtureRow("stale")],
      },
    };
  }, noNetwork);
  await expect(
    poller(m, scope, stale, { size: 5 }).run(signal),
  ).rejects.toThrow("storage");
  expect(await m.receipts.countDocuments({ tenant })).toBe(0);
  const fresh = reader(
    async () => ({
      status: 200,
      data: {
        page: 1,
        per_page: 5,
        next_page: null,
        total: 1,
        data: [fixtureRow("fresh")],
      },
    }),
    noNetwork,
  );
  expect(
    (await poller(m, scope, fresh, { size: 5 }).run(signal))?.inserted,
  ).toBe(1);
});
it("prevents a mock dispatch after STOP", async () => {
  const tenant = "fixture-stop-action";
  const id = await db.scope(tenant).create(f);
  await m.conversations.updateOne(
    { tenant },
    { $set: { state: "CONFIRMING" } },
  );
  const ledger = rehearsal(m, tenant, Buffer.alloc(32));
  const key = await ledger.reserve({
    conversationId: id,
    revision: 0,
    version: 0,
    request: { kind: "prepaid", body: { mode: "prepaid" } },
  });
  await db.scope(tenant).stop(f.ndrId);
  expect(await ledger.dispatch(key, "accepted")).toBe(false);
});
it("loses database readiness on interruption and never falls back to synthetic API", async () => {
  const server = await boot(isolated(uri), true);
  try {
    const url = "http://127.0.0.1:" + server.port;
    expect((await fetch(url + "/ready")).status).toBe(200);
    const node = repl.servers[0]!;
    await server.db!.scope(tenant).create(f);
    await server.db!.scope(tenant).stop(f.ndrId);
    await node.stop({ doCleanup: false });
    expect((await fetch(url + "/ready")).status).toBe(503);
    expect((await fetch(url + "/health")).status).toBe(200);
    expect((await fetch(url + "/api/demo")).status).toBe(404);
    await expect(server.db!.scope(tenant).snapshot(f.ndrId)).rejects.toThrow();
    await node.start(true);
    await expect.poll(() => server.db!.ready(), { timeout: 25000 }).toBe(true);
    expect((await fetch(url + "/ready")).status).toBe(200);
    expect((await server.db!.scope(tenant).snapshot(f.ndrId))?.blocked).toBe(
      true,
    );
  } finally {
    await server.close();
  }
}, 60000);
