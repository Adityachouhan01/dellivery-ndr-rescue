import { expect, it, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { isolated } from "./restart.mjs";
import { openDatabase } from "../server/database.js";
import { browserSession } from "../server/bridge-session.js";
import { controlled } from "../server/controlled.js";
import { ist, allowed } from "../server/agent/rules.js";
import * as tms from "../server/tms.js";

it("binds a fresh case, confirms once and proves persisted evidence against an isolated mock TMS", async () => {
  const exe = resolve("work/mongod/mongod.exe");
  const repl = await MongoMemoryReplSet.create({
    binary: {
      version: "8.0.12",
      systemBinary: existsSync(exe) ? exe : undefined,
      downloadDir: resolve("work/replica-binaries"),
    },
    replSet: { count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" },
  });
  const db = await openDatabase(isolated(repl.getUri()));
  const master = randomBytes(32),
    token = randomUUID(),
    awb = "testcase",
    subject = "browser-test";
  const scope = tms.binding(master, token);
  const shipment: tms.Shipment = {
    awb,
    status: "NDR",
    payment_mode: "COD",
    opted_out: false,
    timeline: [{ event: "DELIVERY_FAILED", at: new Date().toISOString() }],
  };
  const stats = { creation: 0, creationStatus: 0, mutation: 0 };
  const mock = vi.spyOn(tms, "controlledTms").mockImplementation(() => ({
    scope,
    stats,
    reads: tms.reader(
      async () => ({
        status: 200,
        data: {
          page: 1,
          per_page: 1,
          next_page: null,
          total: 1,
          data: [
            {
              awb,
              ndr_id: awb,
              reason_code: "FUTURE_DELIVERY_REQUESTED",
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
    ),
    async create() {
      stats.creation++;
      return { awb, ndr_id: awb };
    },
    async restoreFresh() {
      throw Error("Unexpected restore");
    },
    port: {
      async read(id) {
        if (id !== awb) throw Error();
        return structuredClone(shipment);
      },
      async pin() {
        return false;
      },
      async send(id, w, _, claim) {
        if (id !== awb || w.kind !== "reattempt") throw Error();
        await claim();
        stats.mutation++;
        shipment.status = "REATTEMPT_SCHEDULED";
        shipment.next_attempt = w.body;
        shipment.timeline.push({
          event: shipment.status,
          at: new Date().toISOString(),
        });
        return 200;
      },
    },
  }));
  try {
    const signal = AbortSignal.timeout(135000),
      live = controlled(db.models, master, token, signal);
    const entry = await live.browserCase();
    const tenant = live.tenant,
      record = { tenant, conversationId: entry.id };
    await expect(live.browserCase()).rejects.toThrow();
    expect(stats.creation).toBe(1);
    if (process.env.NDR_BROWSER === "mock") {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch({
        channel: "chrome",
        headless: true,
      });
      const server = createServer();
      try {
        await new db.models.principals({
          tenant,
          subject,
          role: "manager",
          enabled: true,
        }).save();
        const ctx = await browser.newContext();
        await ctx.route("**/*", (route) =>
          new URL(route.request().url()).hostname === "127.0.0.1"
            ? route.continue()
            : route.abort(),
        );
        const key = Buffer.from(scope.hash("key", "phase8"), "hex");
        await browserSession(
          server,
          ctx,
          db,
          key,
          subject,
          signal,
          live,
          entry,
          (s) => console.log("Local mock browser", s),
        );
      } finally {
        server.close();
        server.closeAllConnections();
        await browser.close();
      }
    } else {
      const day = [1, 2, 3]
        .map((d) => ist(Date.now(), d))
        .find((d) => allowed(d, Date.now()));
      const yes = {
        clientId: randomUUID(),
        text: "yes",
        version: 2,
        revision: 1,
      };
      await expect(entry.submit(yes)).rejects.toThrow();
      await entry.submit({
        clientId: randomUUID(),
        text: day + " morning",
        version: 1,
        revision: 0,
      });
      expect(stats.mutation).toBe(0);
      await entry.submit(yes);
      await expect(entry.submit(yes)).rejects.toThrow();
    }
    expect(stats.mutation).toBe(1);
    expect(
      await db.models.actions.countDocuments({
        ...record,
        state: "VERIFIED",
        attempts: 1,
      }),
    ).toBe(1);
    expect(
      await db.models.timeline.countDocuments({
        ...record,
        kind: "TMS_VERIFIED",
      }),
    ).toBe(1);
    expect((await entry.read()).status).toBe("REATTEMPT_SCHEDULED");
  } finally {
    mock.mockRestore();
    await db.close();
    await repl.stop();
  }
}, 160000);
