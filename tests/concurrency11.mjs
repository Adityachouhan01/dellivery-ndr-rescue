import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./restart.mjs";
import { openDatabase } from "../server/database.ts";
import { repository } from "../server/repository.ts";
import { conversations } from "../server/ops/conversations.ts";
import { simulator } from "../server/ops/simulator.ts";
import { jobs } from "../server/jobs.ts";
const repl = await MongoMemoryReplSet.create({
  binary: {
    version: "8.0.12",
    downloadDir: resolve("work/replica-binaries"),
    systemBinary: existsSync("work/mongod/mongod.exe")
      ? resolve("work/mongod/mongod.exe")
      : undefined,
  },
  replSet: { count: 1, ip: "127.0.0.1" },
});
let db;
try {
  db = await openDatabase(isolated(repl.getUri()));
  const m = db.models,
    key = randomBytes(32),
    tenant = "fixture-perf",
    repo = repository(m.jobs.db, m, tenant, key),
    service = conversations(m, tenant, key, simulator(m, tenant, repo.codec)),
    ids = [],
    out = {};
  await new m.brands({
    tenant,
    brandId: "fixture-brand",
    label: "Sample",
    supportName: "Support",
    tone: "friendly",
    actions: ["prepaid"],
    languages: ["en"],
    version: 0,
  }).save();
  for (let i = 0; i < 51; i++) {
    const x = "fixture-case-" + i;
    ids.push(await repo.create({ ndrId: x, awb: x, contact: x }));
    if (i !== 50)
      await repo.agent({
        kind: "open",
        reason: "COD_NOT_READY",
        language: "en",
        now: Date.now(),
        version: 0,
        clientId: randomUUID(),
        ndrId: x,
      });
  }
  const j = await jobs(m, tenant).claim(["open"], ids[50]);
  if (j) out.queueLagMs = Date.now() - j.dueAt.getTime();
  async function wave(name, n, fn) {
    const start = performance.now(),
      times = [];
    let errors = 0;
    await Promise.all(
      ids.slice(0, n).map(async (id) => {
        const s = performance.now();
        try {
          await fn(id);
        } catch {
          errors++;
        }
        times.push(performance.now() - s);
      }),
    );
    times.sort((a, b) => a - b);
    out[name] = {
      n,
      errors,
      median: Math.round(times[Math.ceil(0.5 * n) - 1]),
      p95: Math.round(times[Math.ceil(0.95 * n) - 1]),
      opsPerSec: Math.round((1000 * n) / (performance.now() - start)),
    };
    assert.equal(errors, 0);
  }
  const version = async (id) =>
    Number(
      (
        await m.conversations.findOne({ tenant, conversationId: id }).orFail()
      ).get("version"),
    );
  for (const n of [10, 25, 50])
    await wave("customers" + n, n, async (id) =>
      service.receive(id, {
        text: "Show my order",
        version: await version(id),
        revision: 0,
        clientId: randomUUID(),
      }),
    );
  await wave("operators", 25, async (id) =>
    service.manual(id, "reviewer", "takeover", await version(id)),
  );
  const id = ids[0];
  for (let i = 0; i < 100; i++) {
    const v = await version(id);
    await service.manual(id, "reviewer", "reply", v, {
      version: v,
      revision: 1,
      clientId: randomUUID(),
      text: "Synthetic status update",
    });
  }
  const first = await service.messages(id, true, Number.MAX_SAFE_INTEGER);
  const second = await service.messages(id, true, first.items[0].seq);
  assert.equal(
    new Set([...first.items, ...second.items].map((r) => r.seq)).size,
    80,
  );
  out.history = await m.messages.countDocuments({ tenant, conversationId: id });
  out.external = 0;
  writeFileSync(
    "evals/results/concurrency11.json",
    JSON.stringify(out, null, 2) + "\n",
  );
  console.log(out);
} finally {
  await db?.close();
  await repl.stop();
}
