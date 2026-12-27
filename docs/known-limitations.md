# Known limitations

- **Hosting.** Render Free can sleep. Startup may take a minute or two. A cold gateway can temporarily return 502. Keep the tab open and use Try again if the wait ends. There is no uptime guarantee.
- **Conversation processing.** The hosted reviewer uses deterministic, multilingual rules. Groq is available as a controlled adapter only. Prior model evaluation stopped on quota. Free-form phrasing may require clarification or a human.
- **Shipment actions.** The hosted TMS and PIN checks are simulated. A past controlled integration verified sandbox updates, but the public service cannot mutate shipments. Payment settlement, actual final delivery, verified rescue rate and actual rupee cost per rescued shipment are unavailable.
- **Evaluator.** Both mandatory routes exist but return 503 without a handler. There is no public live evaluator URL. The controlled handler requires an authorized fixture and tenant binding. A separate secure database, scoped credentials, quota controls, suppression continuity and end-to-end verification are prerequisites.
- **Automation.** No continuous polling, reminder or reconciliation workers, real customer outreach or voice calling. Use Demo tools to advance one reminder and then handoff.
- **Sessions.** Each browser pair lasts up to 30 minutes and supports 16 synthetic orders including preloaded orders. Limits include 40 active pairs and 300 cumulative reviewer principals. Simultaneous provisioning or high request rates can return 429. Retry later. A fresh demo revokes both existing views. Expiry does not imply immediate deletion of every retained record.
- **Brand settings.** Reviewer access is restricted. Supported languages and actions are enforced. Tone is configurable, but consistent adaptation of every generated reply is unverified.
- **Privacy.** Use invented information only. The original sample data, historical secrets and privileged login are intentionally absent.
