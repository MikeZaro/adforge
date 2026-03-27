# Runtime Map

This repo is a product factory with multiple runtimes. They do not all share the same dependencies.

## Runtime Ownership

### Root workspace
- Purpose: shared scripts and services that are imported from the dashboard runtime
- Direct dependency owner:
  - `imap` for reply ingestion

### `dashboard/`
- Purpose: main control plane, pipeline orchestrator, waitlist APIs, dashboard UI
- Owns these runtime dependencies:
  - `express`
  - `nodemailer`
  - `googleapis`
  - `stripe`
  - `twitter-api-v2`

### `services/proxy/`
- Purpose: product-facing AI proxy and billing/auth layer
- Owns its own dependencies separately from the dashboard

### `worker/`
- Purpose: automation-only process for running the factory loop
- Runs:
  - pipeline checks
  - scheduler jobs
  - self-improvement cycles
  - background feedback/distribution maintenance

## Install Commands

### Dashboard runtime
```bash
npm run dashboard:install
```

### Automation worker
```bash
npm run worker:start
```

### Proxy runtime
```bash
npm run proxy:install
```

### Root runtime
```bash
npm install
```

## Startup Check

Run this before debugging missing integrations:

```bash
npm run runtime:check
```

It reports:
- whether optional packages resolve from the correct runtime
- whether config files exist
- whether email, Sheets, billing, and deploy integrations are actually ready

## Factory Goal Alignment

To support the full product factory loop reliably:
- research/social/distribution features depend on the `dashboard/` runtime
- reply ingestion depends on the root runtime having `imap`
- deploy depends on config being present, not just code existing
- billing depends on dashboard Stripe config and proxy Stripe config both being correct
- UI and automation should be separable so opening the dashboard never accidentally triggers live pipeline actions
