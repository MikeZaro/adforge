# Factory Split

Last updated: 2026-03-30

This repo remains the discovery factory.

Its job is to:

1. research pain points
2. validate demand
3. rank opportunities
4. package approved opportunities into execution-ready handoff artifacts

It does not need to become the only place where products are built and scaled.

## Why This Exists

AdForge was built as a broad autonomous factory.
That breadth is useful for discovery, but it creates tension when the immediate goal is dependable revenue.

Instead of narrowing the entire repo around one temporary production model, we define a clean boundary:

- **Factory 1 (`adforge`)** = discovery, viability, ranking, and handoff
- **Factory 2** = build, launch, monetization, and scaling

This preserves the original shape of AdForge while creating a smaller execution lane elsewhere.

## Handoff Artifact

For each approved or promising opportunity, AdForge should write:

- `PRODUCT-BRIEF.md`
- `FACTORY-HANDOFF.json`
- optionally a spec and build contract when they exist

The handoff packet should give Factory 2 enough context to execute without rereading all upstream research files.

## Boundary Rules

- AdForge can still generate specs, build contracts, and validation artifacts.
- AdForge should treat those artifacts as optional execution inputs, not proof that this repo must remain the execution system forever.
- Factory 2 should consume handoff packets, not AdForge internals.
- Shared runtime layers such as OpenClaw are fine; shared business logic and ambiguous ownership are not.

## Working Interpretation

If a future product-building repo exists, this file is the contract boundary:

- AdForge owns discovery quality.
- Factory 2 owns delivery quality and revenue quality.
