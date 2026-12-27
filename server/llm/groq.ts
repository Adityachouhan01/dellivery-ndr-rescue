import { setTimeout as delay } from "node:timers/promises";
import { instruction, prompt, type Prompt } from "../agent/prompts.js";
import { decision, wire } from "./schema.js";
import type { Provider } from "./provider.js";
export const models = ["openai/gpt-oss-20b", "openai/gpt-oss-120b"] as const;
const root = "https://api.groq.com/openai/v1/";
export function groq(
  key: string,
  model: string,
  enabled: boolean,
  send = fetch,
) {
  if (enabled !== true || !key.trim() || !models.some((x) => x === model))
    throw Error("Disabled");
  const headers = {
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
  };
  const usage = {
    requests: 0,
    input: 0,
    output: 0,
    quota: false,
    remainingRequests: -1,
    remainingTokens: -1,
    lastStatus: 0,
    valid: 0,
  };
  let cooldown = 0;
  async function available() {
    try {
      const r = await send(root + "models", {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      return (
        r.ok &&
        (await r.json()).data.some((m: { id: string }) => m.id === model)
      );
    } catch {
      return false;
    }
  }
  async function classify(input: Prompt, cancel: AbortSignal) {
    const safe = prompt.safeParse(input);
    if (!safe.success || Date.now() < cooldown) throw Error("Unavailable");
    const body = JSON.stringify({
      model,
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: JSON.stringify(safe.data) },
      ],
      temperature: 0,
      reasoning_effort: "low",
      max_completion_tokens: 512,
      response_format: {
        type: "json_schema",
        json_schema: { name: "turn", strict: true, schema: wire },
      },
    });
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(3000)]);
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      try {
        usage.requests++;
        const r = await send(root + "chat/completions", {
          method: "POST",
          headers,
          body,
          redirect: "error",
          signal,
        });
        usage.lastStatus = r.status;
        for (const [k, h] of [
          ["remainingRequests", "requests"],
          ["remainingTokens", "tokens"],
        ] as const) {
          const v = Number(r.headers.get("x-ratelimit-remaining-" + h) ?? -1);
          usage[k] = Number.isSafeInteger(v) ? v : -1;
        }
        if (r.status === 429) {
          usage.quota = true;
          cooldown =
            Date.now() +
            Math.max(1, Number(r.headers.get("retry-after")) || 60) * 1000;
          break;
        }
        if (r.ok) {
          const data = await r.json();
          const a = data.usage?.prompt_tokens,
            b = data.usage?.completion_tokens;
          if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) {
            usage.input += a;
            usage.output += b;
          }
          const out = decision.safeParse(
            JSON.parse(data.choices[0].message.content),
          );
          if (!out.success) break;
          usage.valid++;
          return out.data;
        }
        if (r.status < 500) break;
      } catch {
        if (signal.aborted) break;
      }
      if (!attempt)
        await delay(200, undefined, { signal }).catch(() => undefined);
    }
    throw Error("Provider unavailable");
  }
  return { available, usage, classify } satisfies Provider & {
    available: typeof available;
    usage: typeof usage;
  };
}
