# Evaluation report

## Outcome accuracy

| Run | Result | Interpretation |
|---|---:|---|
| Original development conversations, mock classifier | 300/300 | Tuned development regression. 209 preparations, no observed unconfirmed or unsafe preparations |
| Separate synthetic set, mock classifier | 196/200 | 98% after correcting the STOP scoring rule |
| Later mock replay on that set | 200/200 | Regression after changes. The cases were already known |
| Groq GPT-OSS 20B sample | 9/11 | 81.8% including a failed request. Quota stopped the run |
| Automated tests | 253/253 | 18 test files |
| Security subset | 110/110 | Seven files, overlapping the main suite |

The [runner](../evals/runner.ts) replays customer turns. The [scorer](../evals/scorer.ts) compares expected outcomes. Private inputs and original customer transcripts are excluded from this repository. The original run requires authorized access to the 300-case sample file. The normal engineering suite runs without it.

The separate set used 50 templates in each of four languages, fixed time and simulated PIN checks. Expectations stayed in the scorer. Four valid unconfirmed proposals canceled by a later STOP were originally scored as failures. Correcting that rule changed 192/200 to 196/200 without changing the agent. The remaining misses involved Hinglish negation or return and Tamil refusal. English and Hindi each scored 50/50, Hinglish and Tamil each scored 48/50. STOP was silent in 20/20 cases. This was an engineering evaluation, not a blinded human study.

## Inference economics

The historical Groq sample recorded 3,522 input and 952 output tokens. At the recorded rates of USD 0.17 and USD 0.36 per million respectively, the estimated usage was USD 0.00094146. Seven correct recovery preparations imply about USD 0.0001345 per preparation over that sample. The estimate excludes unreported usage and is not an invoice. Mock runs incurred no model usage.

**Actual ₹ per rescued shipment is unavailable.** It requires attributable total operating cost in rupees divided by distinct confirmed deliveries after intervention. Neither a proposal nor a payment link establishes delivery. No live Groq or TMS calls are needed in the hosted demo.

## Execution evidence

Controlled sandbox checks previously verified a reschedule, address update, prepaid initiation, confirmed return and opt-out by independent shipment reads. The evaluator reschedule was exercised on an authorized fixture. No new hosted shipment mutation is claimed. See the [API evidence](api-reference.md) and [benchmarks](performance-report.md).
