# API reference

## Public demonstration

Use the [Vercel application](https://dellivery-ndr-review.vercel.app/) as the browser origin. Keep the paired tabs in one profile. Private API responses are not cacheable. Mutation requests need JSON and the exact origin. The server enforces session scope independently of the UI.

| Method | Path | Result |
|---|---|---|
| GET | /health, /ready on Render | Process and database readiness respectively. Successful JSON contains ok true and mode review |
| GET | /api/ready on Vercel | Proxies Render readiness. Wait for a successful review response before creating a pair |
| POST | /api/review/start | Body contains view (customer or operator), optional fresh boolean. Returns id and scoped cookies. A fresh start replaces the pair |
| GET | /api/review/chat | Active synthetic case and customer-visible thread |
| GET | /api/review/chat/demo/orders | Orders in this pair |
| GET | /api/review/ops/session | Operator role and session expiry |
| GET | /api/review/ops/shipments | Filtered and paginated case list |
| GET | /api/review/ops/shipments/{id}/timeline | Ordered case events |
| GET | /api/review/ops/conversations/{id} | Operator projection |
| GET | /api/review/ops/metrics | Cohort metrics |
| POST | /api/review/ops/logout | Revoke paired access |

Expired sessions return 401. Scope, origin or role denial can return 403. Check for stale state on 409. Respect 429 cooldowns. On timeout inspect state before retrying an action.

## Mandatory evaluator contracts

**No active hosted evaluator.** [The public server](../server/ops/router.ts) mounts the [router](../server/eval/router.ts) without a live handler. The disabled response is HTTP 503 with `{"error":"Live TMS unavailable"}`. Do not send credentials to the demonstration. The examples below describe success in an authorized isolated runtime.

### POST /api/eval/conversations

Request

```json
{"awb":"AUTHORIZED_SANDBOX_AWB","tms_api_key":"EVALUATOR_PROVIDED_KEY"}
```

Success

```json
{"conversation_id":"opaque-id","messages":[{"text":"When would you like us to try again?"}]}
```

### POST /api/eval/conversations/{id}/messages

Request

```json
{"text":"Please deliver tomorrow evening."}
```

Success

```json
{"messages":[{"text":"Please confirm the proposed delivery slot."}]}
```

Use the returned conversation_id for {id}. Messages contain text only and can be empty after STOP. The request objects reject extra fields. The router limits text to 800 characters. When enabled, expired or unknown capabilities return 404. The examples illustrate the envelope, not actual shipment results.

## Sandbox adapter

The client reads GET /ndr with status, page, per_page or awb, GET /shipments/{awb} and GET /pincodes/{pincode}. Check both valid and serviceable. The following historical sandbox checks used separate controlled fixtures. They do not indicate a live reviewer connection.

| POST suffix under /shipments/{awb}/ | Required action data | Read-back |
|---|---|---|
| reattempt | Date, slot and optional note | REATTEMPT_SCHEDULED and matching slot |
| address | Line, landmark, city and PIN | ADDRESS_UPDATED and matching fields |
| payment-mode | Prepaid mode | PREPAID_PENDING and PAYMENT_LINK_SENT |
| rto | Confirmed refusal reason | RTO_CONFIRMED |
| opt-out | Empty object | opted_out true and CUSTOMER_OPTED_OUT |

A changed address or payment mode need not change the overall NDR status. Inspect shipment fields and timeline together. Preserve the same Idempotency-Key during reconciliation.
