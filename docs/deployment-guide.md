# Deployment guide

The [current deployment](https://dellivery-ndr-review.vercel.app/) uses Vercel Hobby for a personal demonstration, Render Free for one API and a dedicated database on an existing free Atlas cluster. No always-on guarantee. Use Node.js 24 and the committed lockfile.

## Configuration by service

1. **Atlas** — Restrict a dedicated account to readWrite on the review database only. Allow only the required service egress ranges. Verify replica support, TLS and indexes. Keep historical and controlled integration data separate.
2. **Render** — Use a Node web service with repository root as build directory. Install and build with `npm ci --include=dev && npm run build:api`. Start with `npm run start:review`. Use provider PORT and health check /ready. Set production review mode, API role, exact Vercel origin and disabled switches from [.env.example](../.env.example). Set REVIEW_MONGODB_URI and REVIEW_DATA_KEY only in private settings. Use an SRV URI with no database path and only the optional retryWrites=true&w=majority query. Preserve the existing protected 32-byte key, supplied as 64 lowercase hex characters. Do not set TMS, Groq or ordinary database credentials.
3. **Vercel** — Use Vite, root directory, install `npm ci --include=dev`, build `npm run build:review`, publish dist. Set REVIEW_API_ORIGIN to the owned Render origin. Ensure [rewrites](../vercel.json) match the target. The readiness rewrite precedes the general API route, followed by the SPA fallback. Never put a secret in a frontend variable.
4. **Verify** — Check the exact GitHub Actions commit, production deployment and [readiness](https://dellivery-ndr-review-api.onrender.com/ready). Open the [walkthrough](reviewer-access.md) in a clean profile. Validate pairing, STOP and case isolation. Distinguish an intentional 401 after logout from a service fault.

## Operations and rollback

Watch response times, readiness failures, 429 and 5xx rates, database headroom and reviewer capacity. Log only aggregate status and version. Do not enable debug logging of requests or session data. Investigate unexpected external calls immediately. Review retained synthetic data separately from session expiration.

For frontend regressions, restore the last compatible Vercel deployment. If backend configuration changes, suspend access, restore the matching Render version and protected settings and test readiness before reopening. Preserve data, encryption keys, ledgers and suppressions. Do not redeploy the backend for documentation-only updates.

## Evaluator boundary

The public release validator is intentionally strict. Flipping flags cannot activate a secure evaluator. The controlled handler verifies preauthorized fixture membership and caller credentials. A future service needs its own database scope and key, authorized fixture lifecycle, per-tenant budget, STOP checks, recoverable capabilities, restricted provider payloads and an independent sandbox read-back before publication.
