import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { groq, models } from "../server/llm/groq.js";
import { start } from "../server/agent/state-machine.js";
import { turn } from "../server/agent/orchestrator.js";
import { languages } from "../server/llm/schema.js";
import { setTimeout as sleep } from "node:timers/promises";
config({ quiet: true });
const cases = [
  ["tomorrow evening", "please return it"],
  ["कल सुबह", "ऑनलाइन भुगतान"],
  ["online pay karna hai", "wapas bhejo"],
  ["திருப்பி அனுப்ப", "நாளை காலை"],
];
const labels = [
  ["reattempt", "rto"],
  ["reattempt", "prepaid"],
  ["prepaid", "rto"],
  ["rto", "reattempt"],
];
async function benchmark() {
  const key = process.env.GROQ_API_KEY;
  if (!key || process.argv[2] !== "--synthetic") {
    console.error("Blocked: synthetic mode and private Groq key required");
    process.exitCode = 1;
    return;
  }
  const selected = process.env.LLM_MODEL;
  const rows = [];
  for (const model of [...models].sort(
    (a, b) => Number(b === selected) - Number(a === selected),
  )) {
    const provider = groq(key, model, true);
    const available = await provider.available();
    const runs = [];
    const now = Date.parse("2026-12-21T03:00Z");
    if (available)
      for (let j = 0; j < 2; j++)
        for (const [i, l] of languages.entries()) {
          if (
            provider.usage.quota ||
            provider.usage.remainingRequests === 0 ||
            (provider.usage.remainingTokens >= 0 &&
              provider.usage.remainingTokens < 1000) ||
            [400, 401, 403].includes(provider.usage.lastStatus)
          )
            break;
          const started = performance.now();
          const state = await turn(
            start(l, "SYNTHETIC", now),
            cases[i][j],
            { now, cod: true, serviceable: async () => false },
            provider,
          );
          runs.push({
            language: l,
            match:
              state.state === "CONFIRMING" && state.intent === labels[i][j],
            ms: Math.round(performance.now() - started),
          });
          await sleep(2300);
        }
    const { input, output } = provider.usage;
    const estimatedUSD =
      (model === models[0]
        ? input * 0.17 + output * 0.36
        : input * 0.33 + output * 0.71) / 1e6;
    rows.push({
      model,
      available,
      runs,
      usage: provider.usage,
      estimatedUSD,
      actualInvoiceUSD: null,
    });
  }
  console.log(JSON.stringify(rows));
  writeFileSync(
    "evals/results/groq.json",
    JSON.stringify(rows, null, 2) + "\n",
  );
}
benchmark().catch(() => {
  console.error("Benchmark unavailable");
  process.exitCode = 1;
});
