# Final Stretch Roadmap

Goal: turn the current product factory from "research, launch, and early monetization" into a durable end-to-end revenue factory.

## Phase 11: Monetization UX

Outcome:
- Every generated product has a consistent free, paid, trialing, past-due, and upgrade experience.
- Product UI clearly communicates access state, plan value, and next action.

Deliverables:
- Standard billing state model in scaffold auth client
- Shared monetization UI in scaffold
- Upgrade, manage billing, and payment-recovery messaging
- Consistent usage/access badge in every generated app

## Phase 12: Retention And Expansion

Outcome:
- The factory does more than acquire and convert users; it actively retains and expands them.

Deliverables:
- Churn-risk lifecycle automations tied to actual subscription state
- Expansion prompts for active users
- Better onboarding and activation follow-ups
- Win-back flows for canceled or dormant paying users

## Phase 13: Growth Execution

Outcome:
- The growth queue moves from recommendation and draft generation into controlled publishing and learning.

Deliverables:
- Publish path from growth queue into social pipeline
- Channel and message experiments tracked against outcomes
- "Scale / pause / rework" feedback loop from real conversion data

## Phase 14: Product Analytics Depth

Outcome:
- The factory can optimize real product usage, not just traffic and signups.

Deliverables:
- Feature-level usage analytics
- Cohort and retention slices
- Activation milestone tracking
- Product-specific north-star metrics

## Phase 15: Factory Hardening

Outcome:
- The platform can run longer, safer, and with less human babysitting.

Deliverables:
- More orchestration and state-transition tests
- Continued refactor of oversized pipeline files
- Stronger retry, recovery, and auditability
- Cleaner machine-readable event/state boundaries

## Execution Order

1. Finish monetization UX
2. Tie retention and expansion automation to lifecycle state
3. Connect growth execution to controlled publishing
4. Deepen analytics
5. Continue hardening and cleanup in parallel
