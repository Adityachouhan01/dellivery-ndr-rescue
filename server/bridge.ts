import { browserSession } from "./bridge-session.js";
import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { credential } from "./fixture-access.js";
import { binding } from "./tms.js";
import { openSample } from "./database.js";
import { controlled, gate } from "./controlled.js";
import { localOnly } from "./security.js";

config({ quiet: true });
let stage = "configuration";
async function run() {
  localOnly(process.env);
  gate(process.env);
  if (
    process.argv[2] !== "--one-reattempt" ||
    process.env.PHASE10_BROWSER !== "reconciled-10a-once"
  )
    throw Error();
  const master = readFileSync("work/phase6.key");
  const token = credential(master, "evaluator");
  const scope = binding(master, token);
  const key = Buffer.from(scope.hash("key", "phase8"), "hex");
  stage = "database";
  const db = await openSample({
    TEST_DB_NAME: "ndr_phase6_sample_" + scope.tenant.slice(0, 16),
    TEST_DATA_KEY: master.toString("hex"),
    MONGODB_URI: process.env.MONGODB_URI ?? "",
  });
  const m = db.models,
    signal = AbortSignal.timeout(210000);
  const live = controlled(m, master, token, signal);
  const { api, tenant, browserCase, engine } = live;
  const marker = { tenant, kind: "phase10a", sourceId: "browser-reattempt" };
  const subject = "test-" + randomUUID();
  const server = createServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let issued = false;
  try {
    stage = "preflight";
    await m.receipts
      .findOne({ ...marker, kind: "phase10", outcome: "started" })
      .orFail();
    const previous = await m.receipts.findOne(marker);
    if (previous) {
      console.log("Existing one-shot record. No further creation or mutation.");
      return;
    }
    if (
      !(await db.ready()) ||
      (await m.receipts.countDocuments({ tenant, kind: "fresh" })) !== 1 ||
      (await m.actions.exists({ tenant, active: true })) ||
      (await m.identities.exists({
        tenant,
        $or: [{ suppressed: true }, { syncState: { $ne: "none" } }],
      })) ||
      !(await m.actions.exists({
        tenant,
        kind: "reattempt",
        state: "VERIFIED",
      }))
    )
      throw Error();
    readFileSync("dist/index.html");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 960 },
    });
    await new m.receipts({ ...marker, outcome: "started" }).save();
    stage = "fixture";
    const entry = await browserCase();
    const { id } = entry;
    await m.receipts.updateOne(marker, {
      $set: { outcome: "opened", resultRef: id },
    });
    stage = "bind";
    await new m.principals({
      tenant,
      subject,
      role: "manager",
      enabled: true,
    }).save();
    issued = true;
    const page = await browserSession(
      server,
      ctx,
      db,
      key,
      subject,
      signal,
      live,
      entry,
      (name) => {
        stage = name;
        console.log("Browser stage", name);
      },
    );
    await m.receipts.updateOne(marker, { $set: { outcome: "verified" } });
    await page.screenshot({
      path: "work/phase10a-verified.png",
      fullPage: true,
    });
    console.log(
      "Verified browser workflow, one scheduled event, operator timeline and second independent read",
    );
  } finally {
    if (server.listening) {
      server.close();
      server.closeAllConnections();
    }
    await browser?.close().catch(() => undefined);
    console.log(
      JSON.stringify({
        reads: api.reads.stats.requests,
        retries: api.reads.stats.retries,
        posts: api.stats,
        verified: engine.metrics.verified,
      }),
    );
    try {
      if (issued) {
        await m.principals.updateOne(
          { tenant, subject },
          { $set: { enabled: false } },
        );
        await m.sessions.updateMany(
          { tenant, principalId: subject },
          { $set: { revoked: true } },
        );
      }
    } finally {
      await db.close();
    }
  }
}
run().catch(() => {
  console.error("Controlled workflow stopped at", stage);
  process.exitCode = 1;
});
