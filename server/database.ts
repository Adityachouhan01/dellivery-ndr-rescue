import mongoose from "mongoose";
import { bindModels } from "./models.js";
import { approvedUri, testName, type DatabaseSettings } from "./config.js";
import { repository } from "./repository.js";

export async function openDatabase(settings: DatabaseSettings) {
  const { ready, close, scope, models } = await connect(settings, false);
  return { ready, close, scope, models };
}
export async function openSample(settings: DatabaseSettings) {
  const { ready, close, models } = await connect(settings, true);
  return { ready, close, models };
}
export function openReview(uri: string, key: string) {
  if (!uri.startsWith("mongodb+srv://")) throw Error("Atlas required");
  return connect(
    { MONGODB_URI: uri, TEST_DB_NAME: "ndr_review_v1", TEST_DATA_KEY: key },
    "review",
  );
}
async function connect(settings: DatabaseSettings, sample: boolean | "review") {
  const { MONGODB_URI: uri, TEST_DB_NAME: name, TEST_DATA_KEY: key } = settings;
  if (
    !approvedUri(uri) ||
    !(sample === "review"
      ? name === "ndr_review_v1"
      : sample
        ? /^ndr_phase6_sample_[a-f0-9]{16}$/.test(name)
        : testName.safeParse(name).success) ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw Error("Invalid test configuration");
  const connection = mongoose.createConnection();
  try {
    await connection.openUri(uri, {
      dbName: name,
      autoCreate: false,
      autoIndex: false,
      bufferCommands: false,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      socketTimeoutMS: 12000,
      maxPoolSize: 6,
      heartbeatFrequencyMS: 1000,
    });
    if (connection.name !== name || !connection.db)
      throw Error("Wrong namespace");
    const db = connection.db;
    const hello = await db.command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid")
      throw Error("Transactions required");
    const models = bindModels(connection);
    // Additive only. No syncIndexes, data migration, drops or fixture resets.
    for (const model of Object.values(models)) {
      await model.createIndexes();
      const actual = await model.listIndexes();
      for (const [keys, opts] of model.schema.indexes()) {
        const idx = actual.find(
          (x) => JSON.stringify(x.key) === JSON.stringify(keys),
        );
        if (
          !idx ||
          !!idx.unique !== !!opts.unique ||
          idx.expireAfterSeconds !== opts.expireAfterSeconds ||
          JSON.stringify(idx.partialFilterExpression) !==
            JSON.stringify(opts.partialFilterExpression)
        )
          throw Error("Missing index");
      }
    }
    const ready = async () => {
      if (connection.readyState !== 1) return false;
      try {
        return (await db.command({ ping: 1 }, { timeoutMS: 2000 })).ok === 1;
      } catch {
        return false;
      }
    };
    return {
      ready,
      models,
      close: () => connection.close(),
      scope: (tenant: string) =>
        repository(connection, models, tenant, Buffer.from(key, "hex")),
    };
  } catch {
    await connection.close().catch(() => undefined);
    throw Error("Database unavailable or test schema incompatible");
  }
}
export type Store = Awaited<ReturnType<typeof openDatabase>>;
