# Full Autonomy Roadmap

Last updated: 2026-03-30

This roadmap describes the remaining path from the current AdForge factory to a fully autonomous product-development and revenue system.

## Role In The Docs

This is an active strategy document.
It should stay aligned with `PROJECT-DIRECTION.md` and `BUILDING-SYSTEM.md`.

## Current State

The factory already has meaningful coverage across:
- opportunity research
- validation and waitlists
- spec/build/debug/deploy
- product analytics
- billing and revenue wiring
- lifecycle operations
- growth operations
- pricing intelligence
- cost and profitability intelligence
- adaptive iteration and prioritization

What it does not yet fully have is:
- trustworthy autonomous execution at scale
- deeper monetization optimization
- portfolio-grade capital allocation
- hardened long-running operational reliability

## Phase A: Trustworthy Autonomy

Goal: make the factory safe and reliable enough to run with less supervision.

### What to build
- stronger orchestration tests across worker, lifecycle, growth, pricing, and deploy loops
- retry/recovery behavior for failed queue items and partially completed runs
- centralized startup/config validation across all services
- clearer audit logs for admin actions, outbound actions, and automation decisions
- better failure visibility in the dashboard

### Done means
- the factory can survive common failure cases without manual cleanup
- important automation actions are auditable
- startup misconfiguration fails fast and clearly
- queue processors are more predictable under error conditions

### Highest-leverage tasks
1. Expand automated tests around queue processors, route mutations, and failure paths
2. Add retry state and dead-letter handling for growth/customer-ops/pricing queues
3. Surface failed automation items and retry controls in the Company panel
4. Finish cleanup and modularization of oversized orchestration files

## Phase B: Autonomous Scaling

Goal: let the factory push distribution and customer growth more confidently.

### What to build
- tighter publish -> engagement -> conversion -> revenue feedback loops
- better channel-level performance attribution
- stronger growth experiment tracking
- more confidence-aware publishing decisions
- automatic slowdown when community, support, or product pressure rises

### Done means
- the factory can scale traffic more selectively
- growth decisions are based on measured downstream outcomes, not just top-line reach
- channel strategy adapts based on conversion and contribution, not only engagement

### Highest-leverage tasks
1. Improve post-level attribution from social and growth actions into signup and paid conversion
2. Add growth experiment history with before/after KPI impact
3. Add "pause channel" and "de-escalate scaling" triggers based on support, community, and product friction
4. Give growth queue stronger result classes beyond draft and publish success

## Phase C: Monetization Optimization

Goal: make products better at converting, expanding, and retaining revenue.

### What to build
- standardized in-product monetization UX patterns
- offer and packaging experimentation
- better free-tier, paywall, and upgrade transitions
- expansion prompts for strong users
- cancellation-friction and win-back optimization

### Done means
- generated products are not just billable, but conversion-oriented by default
- pricing changes and offer changes can be tested intentionally
- retention and expansion are first-class loops, not only billing-state reactions

### Highest-leverage tasks
1. Add a reusable monetization UX contract to generated products
2. Expand pricing lane into packaging and offer tests, not only monthly price changes
3. Add active-user upgrade prompts tied to feature usage and lifecycle state
4. Make canceled and past-due recovery more adaptive by segment

## Phase D: Portfolio Capital Allocation

Goal: make the factory act like a real portfolio manager of product assets.

### What to build
- stronger kill, hold, and scale rules
- expected-contribution-based prioritization
- maintenance mode for low-touch healthy products
- rescue mode for near-break-even products
- clearer asset classes:
  - validate
  - build
  - monetize
  - retain
  - scale
  - sunset

### Done means
- the factory knows not just what to do next inside one product, but where attention should go across the full portfolio
- weak products are culled faster
- strong products get disproportionate investment
- stable products stop consuming unnecessary iteration time

### Highest-leverage tasks
1. Add explicit asset-state classes in prioritization and dashboard views
2. Add contribution-weighted effort allocation
3. Add maintenance mode and sunset mode queue behavior
4. Use profitability plus trend direction, not just current status, in ranking

## Phase E: True Money Factory

Goal: make the factory feel like a business engine, not only a product engine.

### What to build
- better revenue-quality modeling
- product-level LTV and payback approximations
- cohort-aware retention and revenue analysis
- more exact infra and model-cost attribution
- better forecasting and budget-aware scaling

### Done means
- the factory can answer:
  - which assets are profitable now
  - which assets are likely to become profitable
  - which assets deserve more spend
  - which assets should be shut down

### Highest-leverage tasks
1. Add cohort-style retention and paid-conversion trend views
2. Improve per-product AI and infra cost attribution
3. Add simple forecast signals for revenue momentum versus cost
4. Feed expected margin improvement into growth, pricing, and iteration prioritization

## Recommended Execution Order

### Immediate next phase
Phase A: Trustworthy Autonomy

Why:
- the factory is already broad
- reliability now matters more than adding random new capability
- safer autonomy increases the value of all existing loops

### Then
1. Phase A: Trustworthy Autonomy
2. Phase B: Autonomous Scaling
3. Phase C: Monetization Optimization
4. Phase D: Portfolio Capital Allocation
5. Phase E: True Money Factory

## Short Honest Assessment

Today the factory is already:
- a serious autonomous product factory
- a partial autonomous money system
- an increasingly good operating loop

It is not yet fully autonomous in the strongest sense because:
- reliability still needs hardening
- external execution still needs more trust
- monetization optimization can go deeper
- capital allocation can get smarter

The final stretch is no longer "can it do things?"

It is:
- can it do them reliably
- can it do them safely
- can it do them profitably
- can it decide where effort belongs without supervision
