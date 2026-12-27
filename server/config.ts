import { localOnly } from "./security.js";
import { z } from "zod";

const off = z.literal("false").default("false");
const origin = z.string().refine((value) => {
  try {
    const u = new URL(value);
    return (
      u.origin === value &&
      u.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(u.hostname)
    );
  } catch {
    return false;
  }
});
const base = z.object({
  APP_MODE: z.enum(["demo", "foundation"]).default("demo"),
  PROCESS_ROLE: z.literal("api").default("api"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  ORIGIN: origin.default("http://127.0.0.1:5173"),
  ENABLE_EVAL_HOOKS: off,
  ENABLE_TMS_WRITES: off,
  ENABLE_TMS_POLLING: off,
  ENABLE_LLM: off,
  LLM_PROVIDER: z.enum(["demo", "groq"]).default("demo"),
});
export const testName = z.string().regex(/^ndr_phase5_test_[a-f0-9]{16}$/);
export function approvedUri(uri: string) {
  if (
    /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=[a-zA-Z0-9_-]+$/.test(uri)
  )
    return true;
  try {
    const u = new URL(uri);
    return (
      u.protocol === "mongodb+srv:" &&
      /^[a-z0-9.-]+\.mongodb\.net$/i.test(u.hostname) &&
      !!u.username &&
      !!u.password &&
      !u.hash &&
      !u.port &&
      [...u.searchParams.keys()].every((k) =>
        [
          "retryWrites",
          "w",
          "appName",
          "authSource",
          "readPreference",
          "retryReads",
        ].includes(k),
      )
    );
  } catch {
    return false;
  }
}
const db = z.object({
  MONGODB_URI: z.string().refine(approvedUri),
  TEST_DB_NAME: testName,
  TEST_DATA_KEY: z.string().regex(/^[a-f0-9]{64}$/),
});
export function config(input: NodeJS.ProcessEnv) {
  localOnly(input);
  const parsed = base.safeParse(input);
  if (!parsed.success)
    throw new Error("Unsupported mode, effect flag or server configuration");
  const { APP_MODE, PORT, ORIGIN } = parsed.data;
  const common = { port: PORT, origin: ORIGIN };
  if (APP_MODE === "demo") return { ...common, mode: APP_MODE } as const;
  const secret = db.safeParse(input);
  if (!secret.success)
    throw new Error("Invalid isolated database configuration");
  return { ...common, mode: APP_MODE, db: secret.data } as const;
}
export type DatabaseSettings = z.infer<typeof db>;
export function diagnostics(settings: ReturnType<typeof config>) {
  return {
    mode: settings.mode,
    port: settings.port,
    effects: false,
    storage: settings.mode === "demo" ? "memory" : "synthetic-mongo",
  };
}
