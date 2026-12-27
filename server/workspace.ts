import { localOnly } from "./security.js";
import { randomBytes, createHmac } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import { config } from "dotenv";
import express from "express";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { openDatabase } from "./database.js";
import { workspace } from "./ops/router.js";
import { enroll } from "./ops/seed.js";
import { archive } from "./ops/evidence.js";
async function start() {
  config({ quiet: true });
  localOnly(process.env);
  const master = readFileSync("work/phase6.key");
  if (master.length < 32) throw Error();
  const key = createHmac("sha256", master)
    .update("phase9:workspace:v1")
    .digest();
  const origin = "http://127.0.0.1:5199",
    tenant = "fixture-workspace";
  const path = resolve("work/phase9-mongo");
  mkdirSync(path, { recursive: true });
  const replica = await MongoMemoryReplSet.create({
    binary: {
      systemBinary: resolve("work/mongod/mongod.exe"),
      version: "8.0.12",
    },
    instanceOpts: [{ dbPath: path, port: 27599 }],
    replSet: {
      name: "ndrworkspace",
      ip: "127.0.0.1",
      count: 1,
      storageEngine: "wiredTiger",
    },
  });
  const stop = () => replica.stop({ doCleanup: false, force: false });
  try {
    const db = await openDatabase({
      MONGODB_URI: replica.getUri(),
      TEST_DB_NAME: "ndr_phase5_test_" + key.toString("hex").slice(0, 16),
      TEST_DATA_KEY: key.toString("hex"),
    });
    const access = randomBytes(24).toString("base64url");
    await enroll(db.models, tenant, key);
    await db.models.sessions.updateMany(
      { tenant, revoked: false },
      { $set: { revoked: true } },
    );
    const app = workspace(
      db.models,
      tenant,
      key,
      access,
      origin,
      db.ready,
      process.argv.includes("--evidence")
        ? () => archive(master, process.env.MONGODB_URI ?? "")
        : undefined,
    );
    app.use(express.static(resolve("dist"), { index: false }));
    app.get(
      /^(?:\/|\/ops(?:\/.*)?|\/chat|\/customer|\/review(?:\/.*)?|\/login)$/,
      (_, res) => res.sendFile(resolve("dist/index.html")),
    );
    const root = express();
    root.use((req, res, next) => {
      res.set({
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      });
      if (req.headers.host !== "127.0.0.1:5199") return res.sendStatus(403);
      next();
    });
    root.use(app);
    const server = root.listen(5199, "127.0.0.1");
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    await once(server, "listening");
    writeFileSync("work/phase9-access.txt", access, { mode: 0o600 });
    console.log(
      "Ready at " +
        origin +
        "/ops · private access code in work/phase9-access.txt",
    );
    const close = async () => {
      server.close();
      await db.close();
      await stop();
      process.exit(0);
    };
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
  } catch {
    await stop();
    throw Error();
  }
}
start().catch(() => {
  console.error(
    "Workspace unavailable. Check local database, build and private configuration.",
  );
  process.exit(1);
});
