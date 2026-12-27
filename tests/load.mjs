import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { binding, reader } from "../server/tms.ts";
import { poller } from "../server/poll.ts";
import { openSample } from "../server/database.ts";
import { randomBytes } from "node:crypto";
import { metrics } from "../server/ops/metrics.ts";
import { filters, list } from "../server/ops/shipments.ts";
import { writeFileSync } from "node:fs";
const repl = await MongoMemoryReplSet.create({
  binary: {
    version: "8.0.12",
    downloadDir: resolve("work/replica-binaries"),
    systemBinary:
      process.platform === "win32" && existsSync("work/mongod/mongod.exe")
        ? resolve("work/mongod/mongod.exe")
        : undefined,
  },
  replSet: { count: 1, ip: "127.0.0.1" },
});
let db;
try {
  const key = randomBytes(32),
    scope = binding(key, "simulated");
  db = await openSample({
    MONGODB_URI: repl.getUri(),
    TEST_DB_NAME: "ndr_phase6_sample_" + scope.tenant.slice(0, 16),
    TEST_DATA_KEY: key.toString("hex"),
  });
  const fake = reader(
    async (_, q) => {
      const page = q.page;
      return {
        status: 200,
        data: {
          page,
          per_page: 50,
          next_page: page === 40 ? null : page + 1,
          total: 2000,
          data: Array.from({ length: 50 }, (_, i) => {
            const id = String(page * 50 + i);
            return {
              ndr_id: id,
              awb: id,
              attempted_at: "2026-12-25T00:00:00Z",
              payment_mode: "COD",
              reason_code: "ADDRESS_ISSUE",
              attempt_no: 1,
              brand: "generated",
              customer: { phone: id.padStart(10, "0") },
            };
          }),
        },
      };
    },
    { acquire: async () => async () => {} },
  );
  const worker = poller(db.models, scope, fake);
  const start = Date.now();
  const result = await worker.run(new AbortController().signal);
  assert.deepEqual(result, {
    pages: 40,
    discovered: 2000,
    inserted: 2000,
    duplicates: 0,
    updated: 0,
    holds: 2000,
  });
  assert.equal(
    await db.models.receipts.countDocuments({ tenant: scope.tenant }),
    2000,
  );
  const ingest = Date.now() - start;
  const m = db.models,
    t = scope.tenant;
  const { awb } = await m.shipments.findOne({ tenant: t }).lean();
  const plan = await m.conversations
    .find({ tenant: t, awb })
    .explain("executionStats");
  const out = {
    ingest,
    records: result.inserted,
    pages: result.pages,
    indexDocs: plan.executionStats.totalDocsExamined,
    indexKeys: plan.executionStats.totalKeysExamined,
  };
  async function measure(name, n, fn) {
    const times = [];
    for (let i = 0; i < n; i++) {
      const a = performance.now();
      await fn(i);
      times.push(Math.round(performance.now() - a));
    }
    times.sort((a, b) => a - b);
    out[name] = {
      n,
      median: times[Math.ceil(n / 2) - 1],
      p95: times[Math.ceil(n * 0.95) - 1],
    };
  }
  await measure("exact", 50, async () =>
    assert(await m.conversations.exists({ tenant: t, awb })),
  );
  await measure("dashboard", 8, async () =>
    assert.equal((await metrics(m, t, {})).total, 2000),
  );
  await measure("pagesRead", 10, async (i) =>
    assert.equal(
      (await list(m, t, "", filters.parse({ page: i * 20 + 1 }))).rows.length,
      10,
    ),
  );
  writeFileSync(
    "evals/results/load12.json",
    JSON.stringify(out, null, 2) + "\n",
  );
  console.log(out);
} finally {
  await db?.close();
  await repl.stop();
}
