# Security Status

Last updated: 2026-03-28

This document tracks the current security posture of the factory, especially the highest-risk issues reviewed during the March 2026 hardening pass.

## Fixed

### Dashboard mutation routes now require admin authorization

High-impact dashboard actions are now protected by shared admin middleware in [dashboard/middleware/adminAuth.js](/c:/Users/zarom/adforge/dashboard/middleware/adminAuth.js).

Protected areas include:
- pipeline control routes in [dashboard/routes/pipeline.js](/c:/Users/zarom/adforge/dashboard/routes/pipeline.js)
- agent spawn/stop routes in [dashboard/routes/agents.js](/c:/Users/zarom/adforge/dashboard/routes/agents.js)
- customer ops / growth / pricing actions in [dashboard/routes/company.js](/c:/Users/zarom/adforge/dashboard/routes/company.js)
- social posting controls in [dashboard/routes/social.js](/c:/Users/zarom/adforge/dashboard/routes/social.js)
- product launcher controls in [dashboard/routes/products.js](/c:/Users/zarom/adforge/dashboard/routes/products.js)
- self-modification controls in [dashboard/routes/selfmod.js](/c:/Users/zarom/adforge/dashboard/routes/selfmod.js)
- skill approval and self-improve execution in [dashboard/routes/skills.js](/c:/Users/zarom/adforge/dashboard/routes/skills.js)
- distribution refresh in [dashboard/routes/distribution.js](/c:/Users/zarom/adforge/dashboard/routes/distribution.js)
- dashboard Stripe mutation routes in [dashboard/routes/stripe.js](/c:/Users/zarom/adforge/dashboard/routes/stripe.js)

The middleware now supports:
- `DASHBOARD_ADMIN_SECRET` or `ADMIN_SECRET`
- optional origin allowlisting through `DASHBOARD_ALLOWED_ORIGINS`

### Proxy JWT secret now fails closed

[services/proxy/auth.js](/c:/Users/zarom/adforge/services/proxy/auth.js) no longer falls back to a hardcoded JWT secret.

The proxy now refuses to start unless:
- `JWT_SECRET` is present
- `JWT_SECRET` is at least 16 characters long

### Proxy checkout route now requires authenticated ownership

[services/proxy/server.js](/c:/Users/zarom/adforge/services/proxy/server.js) now protects `GET /v1/billing/checkout` with `authMiddleware` and rejects attempts to create checkout sessions for a different user.

### Stripe webhooks are now signature-verified

Both Stripe webhook entry points now verify signatures using `STRIPE_WEBHOOK_SECRET`:
- [services/proxy/server.js](/c:/Users/zarom/adforge/services/proxy/server.js)
- [dashboard/routes/stripe.js](/c:/Users/zarom/adforge/dashboard/routes/stripe.js)

Support helpers were added in [services/proxy/billing.js](/c:/Users/zarom/adforge/services/proxy/billing.js).

The dashboard and proxy servers were also updated so the webhook routes bypass JSON parsing before raw-body verification:
- [dashboard/server.js](/c:/Users/zarom/adforge/dashboard/server.js)
- [services/proxy/server.js](/c:/Users/zarom/adforge/services/proxy/server.js)

### Proxy CORS is no longer open by default

[services/proxy/server.js](/c:/Users/zarom/adforge/services/proxy/server.js) now restricts CORS to:
- localhost defaults for development
- any explicitly configured origins in `PROXY_ALLOWED_ORIGINS`

### Agent execution no longer shells through `exec("openclaw ...")`

[services/agents/agentState.js](/c:/Users/zarom/adforge/services/agents/agentState.js) now uses `spawn('openclaw', args, { shell: false })` instead of shell-concatenated execution.

[dashboard/routes/agents.js](/c:/Users/zarom/adforge/dashboard/routes/agents.js) was updated to:
- pass structured argument arrays
- validate task/context input more strictly
- validate `runId` before transcript and stop actions

This substantially reduces command injection risk in the dashboard agent-control path.

## Partially Fixed

### Dashboard admin protection is stronger, but still secret-header based

The dashboard now protects sensitive mutation routes, but the current model is still:
- shared secret
- optional origin checks

This is much better than open mutation routes, but it is not the same as:
- session-backed admin auth
- per-user roles
- CSRF tokens

### Agent input hardening is stronger, but not a full policy layer

[dashboard/routes/agents.js](/c:/Users/zarom/adforge/dashboard/routes/agents.js) now blocks obvious dangerous characters and no longer shells through `exec`, which removes the highest-risk injection path.

Still, this route would benefit from:
- tighter task/context size limits based on actual need
- allowlisted agent subcommands at the service layer
- structured wrappers around `openclaw` operations instead of generic pass-through patterns

### Product-facing cross-origin routes remain intentionally open

Some routes are used by deployed products and still need cross-origin/public access, such as:
- [dashboard/routes/waitlist.js](/c:/Users/zarom/adforge/dashboard/routes/waitlist.js)
- [dashboard/routes/support.js](/c:/Users/zarom/adforge/dashboard/routes/support.js)
- [dashboard/routes/feedback.js](/c:/Users/zarom/adforge/dashboard/routes/feedback.js)

That is not automatically wrong, but these remain areas where abuse resistance matters more than admin auth.

## Still Open

### No unified startup security config check

Security-sensitive env requirements are now more important, but there is not yet one central startup validator that reports missing config clearly for:
- `DASHBOARD_ADMIN_SECRET`
- `DASHBOARD_ALLOWED_ORIGINS`
- `JWT_SECRET`
- `PROXY_ALLOWED_ORIGINS`
- `STRIPE_WEBHOOK_SECRET`

### Public product endpoints need a dedicated abuse review

The following routes likely need a separate pass for:
- stricter rate limiting
- origin policy review
- payload limits / validation review
- spam and abuse controls

Main candidates:
- [dashboard/routes/waitlist.js](/c:/Users/zarom/adforge/dashboard/routes/waitlist.js)
- [dashboard/routes/support.js](/c:/Users/zarom/adforge/dashboard/routes/support.js)
- [dashboard/routes/feedback.js](/c:/Users/zarom/adforge/dashboard/routes/feedback.js)

### Admin routes do not yet have dedicated rate limiting or audit logging

High-impact admin actions now require authorization, but they still would benefit from:
- rate limits on admin mutation endpoints
- persistent audit logs for who triggered what action
- optional alerting on repeated auth failures

### Broader child-process audit still remains

The highest-risk `openclaw` execution path was improved, but a full repo audit of child-process usage would still be worthwhile.

## Required Environment

For the current security controls to work as intended, configure:

- `DASHBOARD_ADMIN_SECRET`
- `JWT_SECRET`
- `STRIPE_WEBHOOK_SECRET`

Recommended:

- `DASHBOARD_ALLOWED_ORIGINS`
- `PROXY_ALLOWED_ORIGINS`

## Recommended Next Pass

1. Add a shared startup config validator for dashboard and proxy services.
2. Add rate limiting and audit logging for admin mutation routes.
3. Do a dedicated abuse review of waitlist, support, and feedback product-facing endpoints.
4. Consider moving dashboard admin auth from shared-secret middleware toward session-based auth.
