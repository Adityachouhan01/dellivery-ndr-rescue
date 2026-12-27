# Reviewer walkthrough

[Open the demo](https://dellivery-ndr-review.vercel.app/review/scenarios) in a current browser with cookies enabled. No login, code, phone number, API key or real payment is needed. Use invented values only.

## Follow one shipment

1. Choose the headphones, **Reschedule** and English. Start a conversation. Check the reason-specific opening.
2. Select an available day and slot. Review the proposed date and confirm. Refresh to check the confirmed result. Note the synthetic AWB.
3. Open the [operator workspace](https://dellivery-ndr-review.vercel.app/review) in a second tab in the same browser profile. Find the matching case. Inspect the thread and the shipment timeline. The simulator confirms an action, not final delivery.
4. Return to the customer tab. Under **Demo tools**, open the completed shipment or repeat the scenario. A repeat gets a fresh order. Use **My test orders** to revisit earlier cases.

## Other scenarios

| Scenario | What to try | Expected evidence |
|---|---|---|
| Address correction | Enter an invented street, landmark, city and a supported demo PIN such as 110001. Check serviceability and confirm | Address update after validation |
| Switch to prepaid | Request online payment and confirm | Simulated link initiation only |
| Customer refusal | Choose return, review and explicitly confirm | Return event |
| Future delivery | Pick an eligible future slot and confirm | Reattempt scheduled |
| Human takeover | Request support. Open the operator tab, take over and send a reply. Save a private note | Reply appears in chat. Note stays private |
| No response | In Demo tools advance the timer twice | One reminder, then human review |
| STOP | Send STOP and refresh | Messaging stays suppressed |

Try a second language and compare openings. The [dashboard](https://dellivery-ndr-review.vercel.app/review/ops) shows cohort counts. [Brand policy](https://dellivery-ndr-review.vercel.app/review/ops/brands) is read-only for reviewers. Try a separate private window to check session isolation.

## Recovery

A sleeping backend can take a minute or two to respond. Keep the page open. If the wait ends, check [readiness](https://dellivery-ndr-review.vercel.app/api/ready) and use **Try again**. If a confirmation was interrupted, inspect the timeline before repeating it. On expiry return to the picker. A fresh demo replaces access in both tabs. Sessions last up to 30 minutes with up to 16 orders each.
