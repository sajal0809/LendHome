# What I'd change to run LendLoop in production

**Infrastructure**
- Deploy the app to Vercel, using a Convex **production** deployment (`npx convex deploy`) and a Clerk **production** instance with its own keys and issuer domain.
- Run n8n on a stable domain with TLS (n8n Cloud, or a VM/container behind a reverse proxy) instead of a quick tunnel. Run it in queue mode with Postgres and Redis, and use **external task runners** for Code nodes, as n8n recommends.
- Keep secrets in a secret manager (Vercel/Convex env, n8n credentials or a vault), rotate the two HMAC secrets on a schedule, and support two active keys during rotation.

**Notifications**
- Replace the mock email Code nodes with a real provider (Postmark, SES or Resend) behind n8n credentials, with verified sender domains, unsubscribe preferences and delivery-status webhooks.
- Let users choose channels and quiet hours, and store notification preferences in Convex.
- Send reminders at a time that matches each user's timezone, rather than one UTC run.

**Data and privacy**
- Add an audit log of admin actions (removals, role and trust changes).
- Delete or anonymise users when they're removed in Clerk (Clerk webhook → Convex) so no data is orphaned.
- Set a retention policy for `automationEvents` and `webhookDeliveries`.
- Rate-limit mutations, for example borrow requests per user per hour, to prevent spam.

**Reliability and observability**
- Send logs and errors to Sentry and Datadog (Convex log streams, n8n metrics), alert on `delivery_failed` and `workflow_error` events, and add a dashboard of delivery latency and failure rates.
- Add a dead-letter view with "retry now" for failed deliveries.
- Replace the daily poll with Convex scheduled functions where n8n isn't needed, and keep n8n for cross-system workflows.

**Product**
- Add a real availability calendar, borrower ratings, Trusted Lender criteria (instead of manual-only), photos of tools, and neighbourhood or geo scoping, so lists only show nearby tools.
- Add E2E tests (Playwright against a Convex preview deployment) and CI that runs `npm test`, typecheck, and workflow JSON validation on every PR.
