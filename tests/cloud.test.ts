import { randomBytes } from "node:crypto";
import { it, expect } from "vitest";
import { release } from "../server/release.js";
import { classify, stop } from "../server/agent/intents.js";
const env = {
  NODE_ENV: "production",
  APP_MODE: "review",
  PORT: "10000",
  PUBLIC_ORIGIN: "https://example.vercel.app",
  REVIEW_DATA_KEY: randomBytes(32).toString("hex"),
  REVIEW_MONGODB_URI: [
    "mongodb+srv:",
    "",
    ["synthetic", "example"].join(":") + "@fixture.mongodb.net",
    "",
  ].join("/"),
};
it("accepts the reviewer-only Atlas profile", () =>
  expect(release(env).port).toBe(10000));
it.each([
  { PORT: "0" },
  { APP_MODE: "demo" },
  { PUBLIC_ORIGIN: "http://example.vercel.app" },
  { REVIEW_DATA_KEY: "" },
  { REVIEW_MONGODB_URI: env.REVIEW_MONGODB_URI + "?tls=false" },
  { ENABLE_TMS_WRITES: "true" },
  { ENABLE_EVAL_HOOKS: "true" },
  { GROQ_API_KEY: "unavailable" },
  { TRUST_PROXY: "true" },
])("rejects incompatible runtime %#", (change) => {
  expect(() => release({ ...env, ...change })).toThrow(
    "Review configuration rejected",
  );
});
it("preserves opt-outs with negated cancellations", () => {
  expect(stop("order cancel mat karo")).toBe(false);
  expect(classify("order cancel mat karo", {}, "redirect").intent).toBe(
    "clarify",
  );
  expect(stop("order cancel mat karo message mat karna")).toBe(true);
  expect(stop("stop cancel mat karo")).toBe(true);
});
it("separates Tamil cancellation from negation and product mismatch from sports", () => {
  expect(classify("ரத்து செய்", {}, "redirect").intent).toBe("rto");
  expect(classify("ரத்து வேண்டாம்", {}, "redirect").intent).toBe("clarify");
  expect(classify("size mismatch return it", {}, "redirect").intent).toBe(
    "rto",
  );
  expect(classify("match score", {}, "redirect").intent).toBe("redirect");
});
