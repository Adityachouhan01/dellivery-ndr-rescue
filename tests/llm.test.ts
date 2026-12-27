import { it, expect } from "vitest";
import { decision } from "../server/llm/schema.js";
import { interpret } from "../server/llm/provider.js";
import { groq, models } from "../server/llm/groq.js";
import type { Prompt } from "../server/agent/prompts.js";
const p: Prompt = {
  language: "en",
  prior: "clarify",
  present: [],
  proposal: false,
  signals: ["PAY_LINK"],
};
const valid = {
  intent: "prepaid",
  language: "en",
  stance: "unclear",
  missing: [],
  confidence: 1,
};
it("rejects invalid decisions and low confidence", async () => {
  expect(decision.parse(valid)).toEqual(valid);
  for (const patch of [
    { intent: "dispatch" },
    { missing: ["city", "city"] },
    { execute: true },
    { language: "fr" },
    { confidence: 0.2 },
  ])
    expect(
      await interpret(
        {
          async classify() {
            return { ...valid, ...patch };
          },
        },
        p,
      ),
    ).toBeUndefined();
});
it("stops at quota and sanitizes errors", async () => {
  const agent = groq(
    "fixture",
    models[0],
    true,
    async () => new Response("credential", { status: 429 }),
  );
  expect(await interpret(agent, p)).toBeUndefined();
  expect(await interpret(agent, p)).toBeUndefined();
  expect(agent.usage.requests).toBe(1);
  expect(agent.usage.quota).toBe(true);
  expect(() => groq("fixture", models[0], false)).toThrow();
});
it("retries once, counts tokens and respects cancellation", async () => {
  let n = 0;
  const agent = groq("fixture", models[0], true, async () =>
    ++n === 1
      ? new Response("", { status: 503 })
      : Response.json({
          choices: [{ message: { content: JSON.stringify(valid) } }],
          usage: { prompt_tokens: 8, completion_tokens: 3 },
        }),
  );
  expect(await interpret(agent, p)).toEqual(valid);
  expect(agent.usage).toMatchObject({ requests: 2, input: 8, output: 3 });
  expect(await interpret(agent, p, AbortSignal.abort())).toBeUndefined();
});

it("returns no decision when a provider never resolves before deadline", async () => {
  const result = await interpret(
    { classify: () => new Promise(() => {}) },
    p,
    AbortSignal.timeout(40),
  );
  expect(result).toBeUndefined();
});
