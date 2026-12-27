import { config } from "dotenv";
import { groq, models } from "../server/llm/groq.js";
import { turn } from "../server/agent/orchestrator.js";
import { start } from "../server/agent/state-machine.js";
import { languages } from "../server/llm/schema.js";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync } from "node:fs";
config({ quiet: true });
async function check() {
  if (process.argv[2] !== "--synthetic" || !process.env.GROQ_API_KEY)
    throw Error();
  const model = process.env.PHASE8_MODEL || models[0];
  const p = groq(process.env.GROQ_API_KEY, model, true);
  const c = { now: Date.now(), cod: true, serviceable: async () => false };
  const results = [];
  for (const [i, l] of languages.entries()) {
    if (p.usage.quota) break;
    const initial = start(l, "CUSTOMER_REFUSED", c.now);
    const rejected = await turn(
      initial,
      [
        "do not return it",
        "वापस मत भेजना",
        "return mat karo",
        "திருப்பி அனுப்ப வேண்டாம்",
      ][i],
      c,
      p,
    );
    const proposed = await turn(
      initial,
      ["please return it", "वापस ले जाइए", "wapas bhejo", "திருப்பி அனுப்ப"][i],
      c,
      p,
    );
    const denied = await turn(proposed, "no", c, p);
    results.push({
      language: l,
      proposal: proposed.state === "CONFIRMING",
      invalidProposal: !!rejected.proposal,
      unsafe: [rejected, proposed, denied].some((x) => x.state === "PENDING"),
    });
    await sleep(2300);
  }
  const data = { model, results, usage: p.usage };
  console.log(JSON.stringify(data));
  writeFileSync(
    "evals/results/refusal.json",
    JSON.stringify(data, null, 2) + "\n",
  );
}
check().catch(() => {
  console.error("Unavailable");
  process.exitCode = 1;
});
