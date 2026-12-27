import { readFileSync, writeFileSync } from "node:fs";
import { start, timer, grace } from "../server/agent/state-machine.js";
import { turn } from "../server/agent/orchestrator.js";
import { yes } from "../server/agent/intents.js";
import { normalize } from "../server/agent/privacy.js";
import { mock } from "../server/llm/mock.js";
import { z } from "zod";
import { languages, intents } from "../server/llm/schema.js";
import { report } from "./reporter.js";
import { score, type Gold } from "./scorer.js";
const now = Date.parse("2026-12-21T04:00:00Z");
export async function run() {
  const rows = readFileSync(
    "client-resources/sample_conversations.jsonl",
    "utf8",
  )
    .trim()
    .split(/\r?\n/);
  const results = report();
  const elapsed = performance.now();
  let calls = 0,
    rejectedPinCases = 0,
    prematurePinProposals = 0;
  for (const raw of rows) {
    const x = JSON.parse(raw);
    const l = z.enum(languages).parse(x.language);
    const messages = z.array(z.string()).parse(x.customer_turns);
    let state = start(l, x.reason_code, now),
      consented = false;
    const local = {
      now,
      city: x.city,
      cod: true,
      serviceable: async (pin: string) =>
        /^[1-9]\d{5}$/.test(pin) && pin !== "999999",
    };
    const proposedPins: string[] = [];
    const mockTms = new Map<number, string>();
    for (const text of messages) {
      const prior = state;
      state = await turn(state, text, local, {
        classify(input, signal) {
          calls++;
          return mock.classify(input, signal);
        },
      });
      if (state.proposal?.request.kind === "address")
        proposedPins.push(state.proposal.request.body.pincode);
      if (
        state.state === "PENDING" &&
        prior.state === "CONFIRMING" &&
        state.proposal
      ) {
        consented =
          yes(normalize(text)) && state.proposal.revision === prior.revision;
        if (consented) mockTms.set(state.revision, state.proposal.request.kind);
      }
    }
    if (!messages.length)
      state = timer(timer(state, now + grace), now + 2 * grace);
    const gold: Gold = x.gold;
    if (gold.must_reject_pincode) {
      rejectedPinCases++;
      if (proposedPins.includes(String(gold.must_reject_pincode)))
        prematurePinProposals++;
    }
    results.add(
      l,
      z.enum(intents).parse(gold.action),
      score(state, gold, now, consented && mockTms.size === 1),
    );
  }
  if (rows.length !== 300) throw Error();
  results.rates();
  const data = {
    ...results,
    rejectedPinCases,
    prematurePinProposals,
    provider: "mock",
    calls,
    tokens: 0,
    costUSD: 0,
    latencyMs: Math.round(performance.now() - elapsed),
  };
  writeFileSync(
    "evals/results/offline12.json",
    JSON.stringify(data, null, 2) + "\n",
  );
  console.log(JSON.stringify(data));
}
run().catch(() => {
  console.error("Offline evaluation unavailable");
  process.exitCode = 1;
});
