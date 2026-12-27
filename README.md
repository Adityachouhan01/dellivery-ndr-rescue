# Dellivery NDR Rescue

[Open the live application](https://dellivery-ndr-review.vercel.app/) · [Try a scenario](https://dellivery-ndr-review.vercel.app/review/scenarios) · [GitHub Actions](https://github.com/Adityachouhan01/dellivery-ndr-rescue/actions)

## Project Overview

When a courier cannot deliver a parcel, an operator needs to know what the customer wants and whether the courier received the change. This project links a multilingual conversation to a shipment, a confirmed action and a timeline the operator can inspect.

## Live Application

[Reviewer Demo](https://dellivery-ndr-review.vercel.app/review/scenarios) · [Customer Portal](https://dellivery-ndr-review.vercel.app/customer) · [Operator Workspace](https://dellivery-ndr-review.vercel.app/review) · [Backend Readiness](https://dellivery-ndr-review-api.onrender.com/ready)

**Public demo uses synthetic orders and deterministic conversation handling.** No real shipment, payment or message is sent. Use invented details. Allow a minute or two for the free backend to wake. Keep the tab open while it connects.

![Choose a delivery scenario](docs/screenshots/scenarios.png)

## Reviewer Quick Start

1. Open the reviewer demo, choose a product, select **Reschedule** and pick a language.
2. Start the customer conversation. Choose a day and slot, review the proposed change and confirm.
3. Open the operator workspace in a second tab of the same browser profile. Inspect the matching conversation and shipment timeline.
4. Try **Human takeover** on a fresh order. Request support, take over in the inbox and send a reply. Check the customer tab.
5. Try **No response** and advance the timer twice in Demo tools. Try **STOP** on another order and refresh to verify suppression.

[Detailed walkthrough](docs/reviewer-access.md) · [Landing page](docs/screenshots/landing.png) · [Mobile view](docs/screenshots/mobile.png) · [CI evidence](docs/screenshots/ci.png)

| Customer confirmation | Operator takeover |
|---|---|
| ![Confirmed reschedule](docs/screenshots/customer-chat.png) | ![Operator replying](docs/screenshots/operator-inbox.png) |
| **Dashboard** | **Shipment timeline** |
| ![Dashboard](docs/screenshots/operator-dashboard.png) | ![Timeline](docs/screenshots/shipment-timeline.png) |

## Test Logins and Access

No username, password, workspace code or API key is needed. Cookies pair the two tabs. Sessions last up to 30 minutes and support up to 16 synthetic shipments including the first four orders. Starting a fresh demo replaces both views. Privileged staff login is disabled.

## Features

- Five failure reasons and eight interactive scenarios in English, Hindi, Hinglish and Tamil.
- Date and slot selection, address, landmark and PIN validation, prepaid initiation and confirmed return.
- Operator filters, handoff, private notes, timeline, reminder simulation and opt-out.
- Persistent action tracking with explicit confirmation and reconciliation in the integration layer.

## Technology Stack

React, TypeScript and Vite on the frontend. Node.js 24, Express, Mongoose, MongoDB Atlas, Zod, Axios, Bottleneck and Pino on the server. Vitest, Supertest, Playwright and GitHub Actions for verification. Groq is an optional controlled provider.

## Architecture

The [architecture diagram](ARCHITECTURE.md) shows where the reviewer simulator ends and the controlled TMS adapter begins. The server scopes each pair to synthetic records, checks current case ownership and records the outcome before refreshing the two views.

## Local Setup

Use Node.js 24 with npm. In a clean clone, leave .env absent for the in-memory development demo.

```sh
git clone https://github.com/Adityachouhan01/dellivery-ndr-rescue.git
cd dellivery-ndr-rescue
npm ci
npm run dev
```

Open [the local demo](http://127.0.0.1:5173/). Vite proxies /api to the loopback server on port 4100. Stop with Ctrl+C. Local demo data resets on restart. For the persistent paired experience use the hosted reviewer links above.

## Environment Variables

[.env.example](.env.example) documents the hosted profile. Do not copy its production settings into the local demo. Configure PUBLIC_ORIGIN on Render and REVIEW_API_ORIGIN at Vercel build time. Supply REVIEW_MONGODB_URI and REVIEW_DATA_KEY privately on Render only. Keep all external-effect flags false.

## Running Tests

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:security
npm run build
node tests/public-scan.mjs
```

The first isolated replica run may download a MongoDB binary. No Atlas, Groq or TMS key is required. With Chrome installed, run `node tests/recovery.e2e.mjs` after building to check interrupted startup and recovery offline.

## Evaluation Results

253 automated checks passed, including a security subset of 110. The tuned development set scored 300/300 with the mock classifier. A separate synthetic run scored 196/200, followed by a 200/200 regression replay. The limited Groq sample scored 9/11. [Methodology and token costs](docs/evaluation-report.md).

## API Endpoints

GET /health and /ready check the backend. The browser uses /api/review for paired sessions. The exact evaluator contracts are POST /api/eval/conversations and POST /api/eval/conversations/{id}/messages. **Both are disabled in the public reviewer and return 503.** Do not send private credentials. See the [API reference](docs/api-reference.md).

## Deployment

Vercel serves the frontend and proxies requests to a Render Free service backed by Atlas. The reviewer runs independently of a local machine. See the [deployment guide](docs/deployment-guide.md).

## Feature Implementation Status

| Requirement | Implementation | Hosted status |
|---|---|---|
| M1 Discovery | Completed | [Discovery note](docs/discovery.md) |
| M2 TMS integration | Implemented and historically tested | Live integration disabled |
| M3 Conversation agent | Implemented | Deterministic reviewer mode |
| M4 Write-back | Historically verified in sandbox | Simulated |
| M5 Ops console | Implemented | Available, recovery actions measured |
| M6 Safety | Implemented and tested | Available within reviewer mode |
| G1 Evaluation harness | Implemented | Offline evaluation |
| G1 Actual cost per rescued shipment | Not established | Unavailable |
| G2 Brand configuration | Stored policy and restrictions | Read-only reviewer access |
| Pincode serviceability | Implemented | Simulated |
| Native-script Hindi and Tamil | Implemented | Available |
| Voice calling | Not implemented | Unavailable |

## Known Limitations

Free hosting can sleep. The public demo runs no continuous workers or live model calls. A scheduled reattempt does not establish successful delivery. Payment links do not prove settlement. See [limits and capacity](docs/known-limitations.md).

## AI Usage Log

| Tool | Usage |
|---|---|
| ChatGPT | Requirements analysis, architecture planning, implementation guidance, review and documentation |
| OpenAI Codex | Code generation, implementation, debugging, testing, hardening and deployment preparation |
| Groq GPT-OSS 20B | Structured multilingual intent interpretation and controlled model evaluation |

Automated checks, browser verification and controlled sandbox tests were used to review AI-assisted work. Hosted conversations are deterministic.

## Documentation

- [Discovery](docs/discovery.md)
- [Architecture](ARCHITECTURE.md)
- [Environment Configuration](.env.example)
- [API Reference](docs/api-reference.md)
- [Evaluation Report](docs/evaluation-report.md)
- [Reviewer Guide](docs/reviewer-access.md)
- [Known Limitations](docs/known-limitations.md)
- [Requirements Traceability](docs/requirements-traceability.md)
- [Performance Report](docs/performance-report.md)
- [Deployment Guide](docs/deployment-guide.md)

## Author

[Aditya Chouhan](https://github.com/Adityachouhan01)
