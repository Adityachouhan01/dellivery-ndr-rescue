# Dellivery NDR Rescue architecture

The public deployment is a modular monolith with two web views over one synthetic case. The diagram separates the hosted path from the integration components exercised in controlled tests.

```mermaid
flowchart TB
  C[Customer] --> UI[React and Vite on Vercel]
  O[Operator] --> UI
  UI -->|Same-origin API| API[Express on Render]
  API --> S[Scoped reviewer sessions]
  S --> A[Conversation state and rules]
  S --> Q[Shipment queue and metrics]
  A --> F[Confirmation and consent]
  F --> SIM[Reviewer simulator]
  SIM --> DB[(MongoDB Atlas)]
  Q --> DB
  S --> DB
  A --> DB
  subgraph Controlled integration only
    G[Groq adapter]
    L[Action ledger and reconciliation]
    J[Persistent jobs]
    T[Budgeted TMS client]
    J --> T
    L --> T
    T --> X[Sandbox]
  end
  A -. masked signals .-> G
  F -. authorized execution .-> L
```

## One order through the system

1. A reviewer selects a product, language and failure scenario. The API assigns an isolated tenant and pairs customer and operator cookies. Each view reads its own projection. Private notes remain operator-only.
2. The agent opens with a reason-specific prompt. Deterministic rules check the slot, date, address fields, landmark and PIN. The optional Groq adapter classifies structured signals under a constrained schema. It has no write authority. The public app runs deterministic processing.
3. A summary is tied to a proposal revision. Edits invalidate the prior confirmation. The application checks current version, ownership, permissions and opt-out before acting. A refusal needs confirmation before return. Abuse ends politely without treating it as consent.
4. In the reviewer, the simulator records the outcome. In an authorized integration, the executor reserves a persistent action, sends the confirmed request and reads back the shipment. A missing response leaves work pending until reconciliation. An uncertain action must not become a new booking.
5. The operator can take ownership, reply, add an internal note and return control. The inbox refreshes from server state. STOP takes precedence over ownership and cancels reminders. The UI distinguishes recovery actions from delivery.

## Data model

| Mongoose records | Purpose and relationship |
|---|---|
| Principals, sessions, brands | Tenant authority, expiring paired scopes and versioned policy |
| Shipments and conversations | Tenant-scoped shipment identity and current case state, proposal, revision and owner |
| Messages and timeline | Ordered conversation entries and shipment events. Customer projections exclude internal notes |
| Actions and receipts | Persistent request identity, state and evidence for duplicate handling |
| Suppressions and jobs | Identity-level holds, reminder deadlines and recovery work |

Keep sensitive fields encrypted and use scoped identifiers for lookup. Select by tenant as well as record identity. Transactional changes and conditional versions protect concurrent turns. The application checks expiry independently of database cleanup. See [models](server/models.ts), [repository](server/repository.ts) and [ledger](server/ledger.ts).

## Integration and failure handling

The [client](server/tms.ts) validates responses, follows pagination to a null next page and shares a per-key budget across operations. The sandbox limit is 30 requests per minute. Honor Retry-After, use bounded backoff for transient failures and preserve idempotency keys. Polling deduplicates NDRs. A claimed job must recheck eligibility before one reminder and subsequent handoff. Public users advance the simulated timer manually.

The [controlled evaluator](server/controlled.ts) binds authorized fixtures to a supplied tenant. Its request capabilities are process-local. The public [release validator](server/release.ts) rejects live integration settings. The reviewer router mounts the evaluator without a live handler. See [contracts](docs/api-reference.md).

## Security and trade-offs

Model input uses classified signals and field presence. Keep raw customer content, credentials and request bodies out of provider payloads and operational logs. Secure HttpOnly cookies, origin checks and scoped reads separate reviewers. The stored key and Atlas account belong only to the reviewer service.

One service simplifies ownership and persistence but leaves capacity subject to a single free instance. Vercel serves the shell immediately. Readiness checks absorb wake delays without replaying writes. Scaling live processing would require durable evaluator capabilities, independent credentials, continuously available workers and verified delivery feedback. See [deployment](docs/deployment-guide.md).
