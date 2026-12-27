# Dellivery NDR Rescue

[Open the live demo](https://dellivery-ndr-review.vercel.app/) · [Choose a scenario](https://dellivery-ndr-review.vercel.app/review/scenarios) · [CI results](https://github.com/Adityachouhan01/dellivery-ndr-rescue/actions)

Explore how a customer and a support operator handle a failed delivery. All orders, shipment actions, payment links and timers in this public demo are simulated. Use invented details only. No sign-in, workspace code, payment or API key is needed.

## Try a delivery in two tabs

1. [Choose a product and scenario](https://dellivery-ndr-review.vercel.app/review/scenarios), select a language and start a conversation. For a quick walkthrough, choose Reschedule.
2. In the [customer portal](https://dellivery-ndr-review.vercel.app/customer), select a delivery date and slot. Review the request and confirm it.
3. In the **same browser profile**, open the [operator workspace](https://dellivery-ndr-review.vercel.app/review). Inspect the matching inbox conversation, shipment and timeline. Use Demo tools in the customer tab to reopen the matching order.
4. Try another scenario for human takeover, address correction, prepaid conversion, refusal, future delivery, STOP or no response. Advance the no-response timer from Demo tools. Use a fresh order after STOP.

The backend can take a minute or two to wake up after inactivity. Keep the page open while it connects. If it remains unavailable, [check readiness](https://dellivery-ndr-review-api.onrender.com/ready) and use **Try again** when ready. After an interrupted confirmation, check the timeline before repeating an action.

A paired demo lasts 30 minutes and supports up to 16 orders. Starting a fresh demo revokes the old pair. Use a separate browser profile to see an independent workspace. The demo needs cookies. Session expiry ends access and does not imply deletion of all stored records.

## Engineering overview

React, Vite and TypeScript serve the customer and operator interfaces. Express and MongoDB store scoped conversations, events and suppression. The agent handles English, Hindi, Hinglish and Tamil. The hosted profile uses deterministic conversation handling and a shipment simulator. Live evaluator actions, Groq, privileged staff login, continuous workers and outbound messaging are disabled. The evaluator endpoints return 503 in this profile.

| Area | Location |
| --- | --- |
| Reviewer UI and customer chat | [src/pages](src/pages) |
| Readiness and HTTP requests | [src/services](src/services) |
| Scoped sessions and simulator | [server/ops](server/ops) |
| Conversation logic | [server/agent](server/agent) |
| Hosted entry point | [server/cloud.ts](server/cloud.ts) |
| Automated checks | [tests](tests) |

## Local checks

Use Node.js 24 and npm from the repository root. The test suite uses an isolated MongoDB replica and may download its binary on first run. No Atlas, model or shipment credentials are required for these checks.

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:security
npm run build
```

For the offline recovery test, install Google Chrome and run `node tests/recovery.e2e.mjs` after building. The public snapshot excludes private datasets, account credentials and historical keys. Scripts that depend on private fixtures or external services are outside this quick start.
