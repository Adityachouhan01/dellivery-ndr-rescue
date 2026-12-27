# Discovery · Failed delivery recovery

## Business problem and users

A failed cash-on-delivery attempt becomes expensive when the parcel returns to origin (RTO) before the customer can correct a simple issue. The operations head needs to know whether intervention improves delivered outcomes. The NDR desk needs a prioritized list of non-delivery reports, the conversation so far, and a way to take over. Customers need to choose a workable delivery option in their language and to stop contact easily. Integration engineers need an auditable record of every request and its result.

## Today's process

An operator works from a spreadsheet of failed attempts, calls the customer, records the decision and updates the transport management system (TMS). Unanswered calls and delayed updates can leave the courier working from stale instructions. A second operator may repeat an action without knowing whether the first succeeded.

## Four-week pilot measures

| Measure | Definition | Goal |
|---|---|---|
| RTO rate | Returns divided by eligible pilot shipments, using a consistent cohort | Reduce the 31% baseline to below 24% |
| Reattempt success | Delivered reattempts divided by reattempts with a known final outcome | Above 70% |
| Median resolution time | Failed attempt to verified resolution | Below 2 hours |
| First contact attempt | Failed attempt to initial outreach | Within 30 minutes |
| Safety | Duplicate attempts and messages after opt-out | Zero |

Track actual customer replies separately from attempted contact. Count a rescue only with final delivery evidence. These are pilot targets. A confirmed slot or a sent payment link does not establish delivery.

## Scope and exclusions

In scope are five common failure reasons, four languages, confirmed delivery changes, address and PIN validation, prepaid initiation, refusal, one reminder, human takeover, opt-out and a shipment history. The public experience demonstrates these flows with synthetic orders.

Out of scope are replacing the TMS, making phone calls, sending real WhatsApp messages, collecting funds, issuing refunds, promising discounts or measuring a real four-week deployment from fixtures.

## Risks and assumptions

- Confirm cohort definitions, consent and final delivery feeds before reporting business impact.
- A timeout can hide a successful write. Reconcile before retrying and keep the same action identity.
- Stop contact immediately on opt-out. Escalate ambiguous refusals and uncertain addresses.
- Shared quotas and free-host sleep may delay outreach. Validate capacity before scheduling real work.
