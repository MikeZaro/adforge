# Learnings

Corrections, insights, knowledge gaps, and best practices captured by Mamba and sub-agents during development and execution.

**Categories**: correction | insight | knowledge_gap | best_practice | architectural_pattern
**Areas**: orchestration | research | coding | debugging | memory_management | automation | client_interaction
**Statuses**: pending | in_progress | resolved | wont_fix | promoted | promoted_to_skill

---

## Status Definitions

| Status | Meaning |
|--------|---------|
| `pending` | Not yet addressed |
| `in_progress` | Actively being worked on |
| `resolved` | Issue fixed or knowledge integrated |
| `wont_fix` | Decided not to address (reason in Resolution) |
| `promoted` | Elevated to SOUL.md, AGENTS.md, TOOLS.md, or SOP.md |
| `promoted_to_skill` | Extracted as a reusable skill |

---

## Learning Entry Format

```markdown
## [LRN-YYYYMMDD-XXX] category

**Logged**: ISO-8601 timestamp
**Priority**: low | medium | high | critical
**Status**: pending
**Area**: orchestration | research | coding | debugging | memory_management | automation | client_interaction
**Agent**: Mamba | Debugger | Coder | Researcher | [sub-agent-name]

### Summary
One-line description of what was learned

### Details
Full context: what happened, what was wrong, what's correct

### Suggested Action
Specific fix or improvement to make

### Metadata
- Source: conversation | error | sub-agent_feedback | external_learning
- Related Files: path/to/file.ext
- Tags: tag1, tag2
- See Also: LRN-20250115-001 (if related to existing entry)
- Recurrence-Count: 1 (if recurring pattern)
```

---

## [LRN-20260328-001] best_practice

**Logged**: 2026-03-28T23:10:00-04:00
**Priority**: medium
**Status**: pending
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Quantified CRM admin pain is universal: 15-30 min/day, breaks flow, 80% bad data. Dual pain (rep productivity + data quality) = strong willingness to pay.

### Details
During March 28 research on CRM data entry automation, discovered a powerful pattern: sales reps AND sales leaders both feel pain, but from different angles.

**Rep pain:**
- 15-30 minutes per day on CRM data entry (2.5 hours/week)
- "Tedious and breaks their flow" — context switching after calls kills productivity
- Some reps avoid it entirely: "I don't update it at all lol, my manager gave up"

**Leader pain:**
- "80% of our CRM data is incomplete or wrong"
- "I have to nag them constantly to update it"
- Can't forecast accurately, can't manage pipeline, can't scale sales process

**Why this matters:**
- **Dual pain = dual buyer** — Reps want time savings, leaders want data quality. Both will advocate for purchase.
- **Quantified time cost** — 2.5 hrs/week = $500-1500/mo in recovered productivity for a $60K/year rep. Makes $50-100/mo pricing an easy ROI.
- **Recurring pain** — Happens every single day, not a one-time setup task. High retention potential.

**Contrast with other pains:**
- Payroll sync (Pain #3): Only bookkeeper feels pain, weekly not daily. Lower willingness to pay.
- Contract renewals (Pain #2): Fear-based (missed renewal = bad terms) but infrequent. One-time save justifies subscription.

### Suggested Action
When evaluating pain points, prioritize those with:
1. **Dual stakeholder pain** — Both doer and manager feel it (stronger purchase signal)
2. **Quantified daily time cost** — "X minutes per day" converts to clear ROI
3. **Recurring frequency** — Daily/weekly > monthly > annual (higher retention)

Add to AGENT.md: "Look for dual pain: does the doer hate it AND does the manager lose money from it?"

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-28-pain-points.md, agents/market-researcher/AGENT.md
- Tags: research-methods, pain-points, quantified-costs, willingness-to-pay, dual-stakeholders
- See Also: LRN-20260327-001 (quantifiable time costs)
- Recurrence-Count: 1

---

## [LRN-20260328-002] insight

**Logged**: 2026-03-28T23:12:00-04:00
**Priority**: medium
**Status**: pending
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
"Missed renewals = bad terms" is a fear-based trigger that drives urgency, even for infrequent pain points.

### Details
During research on contract renewal automation (Pain Point #2), discovered a different pain driver than typical "time wasted" patterns:

**Evidence:**
- "We missed a couple of vendor contract renewals and got stuck with bad terms."
- "Engage at least 90 days prior to the renewal" — shows proactive teams KNOW this is a risk
- Procurement teams track this but have "no systematic way" for hundreds of vendors

**Why fear-based pain is different:**
1. **Infrequent but high-stakes** — Miss one renewal = $5K-50K in preventable costs or vendor lock-in
2. **Asymmetric risk** — Small monthly cost ($99) prevents large occasional loss (10-100x ROI from ONE prevented mistake)
3. **Insurance mindset** — Buyers pay for peace of mind, not time savings

**Contrast with time-saving pain:**
- CRM admin: 2.5 hrs/week saved, clear ROI calculation, ongoing benefit
- Contract renewals: Maybe save 1-2 hours upfront, but real value is "never miss a deadline again"

**Other fear-based pain points:**
- Data loss/backup (Backblaze, Carbonite)
- Compliance failures (SOC 2 tools prevent audit failures)
- Security breaches (antivirus, firewalls)

### Suggested Action
When evaluating pain points, separate:
- **Time-saving opportunities** → ROI-based pricing ($X saved per month = $Y/mo tool cost)
- **Risk-prevention opportunities** → Insurance-based pricing (cost of ONE failure = yearly subscription)

Add search query to AGENT.md: "missed [deadline/renewal]" OR "stuck with [bad terms/contract]" OR "forgot to [action]"

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-28-pain-points.md, agents/market-researcher/AGENT.md
- Tags: research-methods, pain-points, fear-based-triggers, risk-prevention, pricing-psychology
- Recurrence-Count: 1

---

## [LRN-20260328-003] best_practice

**Logged**: 2026-03-28T23:15:00-04:00
**Priority**: low
**Status**: pending
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
SMB B2B SaaS pricing sweet spot is $50-150/mo per user — lower than enterprise, higher than consumer tools.

### Details
While researching 5 pain points (CRM, contracts, payroll, consulting, RFPs), noticed a consistent pricing pattern:

**Enterprise tools (out of reach for SMBs):**
- RFP automation: $200-500/user/mo (Loopio, RFPIO)
- Vendor management: $200-1000/mo (SourceNow, enterprise VMS)
- Call recording + insights: $100-300/user/mo (Gong, Chorus)

**Consumer/prosumer tools (too cheap for B2B features):**
- Expense tracking: $10-30/mo (Monarch, YNAB)
- Meeting notes: $10-30/user/mo (Otter, Fireflies)
- Personal CRM: $15-50/mo

**SMB sweet spot (accessible + sustainable):**
- CRM auto-update: $50-100/user/mo
- Contract renewal alerts: $49-149/mo (company-wide)
- Payroll sync: $29-49/mo
- Consultant status reports: $49-79/mo
- RFP automation: $99-149/mo

**Why $50-150/mo works:**
- High enough to justify B2B feature development (integrations, security, compliance)
- Low enough for SMBs to buy without lengthy procurement (credit card purchase, not RFP)
- Competitive with "hire a VA for $20/hr" (2-5 hours saved/month = break-even)

**Rule of thumb:**
- Per-user pricing (CRM, sales tools): $50-100/user/mo
- Company-wide pricing (vendor mgmt, accounting): $50-200/mo flat

### Suggested Action
When positioning SMB tools, default to $49-149/mo pricing range. Avoid $200+/mo (triggers procurement) and $10-30/mo (looks too cheap for B2B).

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-28-pain-points.md
- Tags: pricing-strategy, smb-market, b2b-saas
- Recurrence-Count: 1

---

## [LRN-20260325-001] best_practice

**Logged**: 2026-03-25T01:15:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Effective search patterns for discovering B2B pain points yield higher-quality results than generic queries.

### Details
During market research, these search patterns proved most effective:

**High-yield queries:**
1. `site:reddit.com "takes forever" OR "waste hours" [industry] [year]` — Finds real user complaints with quantified time costs
2. `[specific task] tedious automation painful [year]` — Identifies automation opportunities with emotional language
3. `"I spend hours" [task] every week automation` — Captures recurring pain points with frequency
4. `[industry] biggest pain point time waster [year]` — Direct market research queries

**Lower-yield patterns to avoid:**
- Generic queries like "business automation 2025" return listicles, not pain points
- Queries without year filters return outdated content
- Queries without emotional language ("painful", "tedious", "hate") return feature descriptions instead of complaints

**Source quality ranking:**
1. Reddit threads (real users, specific complaints, quantified pain)
2. Industry blogs with user quotes (validated problems)
3. Software comparison sites (show what solutions exist)
4. Generic marketing content (lowest signal)

### Suggested Action
Update agents/market-researcher/AGENT.md with these high-yield search patterns.

### Metadata
- Source: sub-agent_feedback
- Related Files: agents/market-researcher/AGENT.md, research/2026-03-25-pain-points.md
- Tags: research-methods, search-queries, pain-points
- Recurrence-Count: 1

---

## [LRN-20260325-004] best_practice

**Logged**: 2026-03-25T13:50:00-04:00
**Priority**: critical
**Status**: promoted
**Area**: coding
**Agent**: Mamba

### Summary
ALL waitlist/signup forms MUST use the built-in `/api/waitlist/SLUG` endpoint — never Formspree or external services.

### Details
The dashboard server has a built-in waitlist system at `/api/waitlist/:slug` that:
1. Saves emails to `products/waitlists/SLUG.json`
2. Deduplicates submissions
3. Auto-updates the pipeline monitor signup count
4. Redirects to thank-you.html after submission
5. Feeds the signup gate that decides whether to build the product

When the Marketing agent used Formspree (`formspree.io/f/xyzform`) as a placeholder, the form returned "form not found" because no real Formspree account was configured. The fix was to point forms to our own endpoint.

**The correct form HTML:**
```html
<form action="/api/waitlist/PRODUCT-SLUG" method="POST">
  <input type="email" name="email" placeholder="Enter your email" required>
  <button type="submit">Join Waitlist</button>
</form>
```

**Rules:**
- `name="email"` is required — the server expects this field name
- `method="POST"` is required
- The SLUG must match the product's slug from the pipeline state
- NEVER use Formspree, mailto:, or any external form service
- The server handles everything: storage, dedup, counting, redirect

### Suggested Action
This is already promoted to agents/marketing/AGENT.md. All agents that create landing pages or forms must follow this pattern.

### Metadata
- Source: error (form returned "not found" during testing)
- Related Files: agents/marketing/AGENT.md, dashboard/server.js
- Tags: waitlist, forms, landing-page, critical-pattern
- Recurrence-Count: 1

---

## [LRN-20260325-002] insight

**Logged**: 2026-03-25T01:15:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Rate limiting on free Brave Search API requires sequential queries with delays, not parallel bursts.

### Details
When running multiple web searches in parallel, the free tier of Brave Search API (rate limit: 1 request/second) returns 429 errors. The workaround is to run searches sequentially or space them out.

**What happened:** First batch of 5 parallel searches resulted in 4 rate limit errors.
**Solution:** Run searches one at a time, which succeeded consistently.

### Suggested Action
When using web_search in research tasks, limit to 1 search at a time unless on a paid Brave API tier.

### Metadata
- Source: error
- Related Files: N/A
- Tags: web-search, rate-limiting, brave-api
- Recurrence-Count: 1

---

## [LRN-20260325-003] best_practice

**Logged**: 2026-03-25T09:30:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: coding
**Agent**: Writer

### Summary
Chrome extension + lightweight backend is the ideal MVP architecture for browser-based AI tools.

### Details
When speccing LeadScout (LinkedIn cold email personalization tool), this architecture emerged as optimal for rapid MVP development:

**Architecture pattern:**
1. Chrome Extension (Manifest V3) for browser integration
2. Express + SQLite backend for AI orchestration + persistence
3. OpenAI API for intelligence layer
4. Server-rendered dashboard for usage tracking

**Why this wins:**
- Zero user friction: No new app to install, works in existing workflow
- Fast to build: ~2 hours for full MVP
- Easy to test: Load unpacked extension, no app store needed
- Cost efficient: GPT-4o-mini at ~$0.0001/generation
- Portable: SQLite file, no database server

**Key spec elements that enable fast building:**
1. Explicit DOM selectors for scraping (saves debugging time)
2. Full JSON request/response examples (no guessing)
3. Complete file structure with every filename
4. SQL schema included (copy-paste ready)
5. Build order with time estimates

### Suggested Action
Use Chrome Extension + Express + SQLite as default architecture for browser-based AI tools.

### Metadata
- Source: sub-agent_feedback
- Related Files: mvp/2026-03-25-spec.md, agents/writer/AGENT.md
- Tags: architecture, chrome-extension, mvp, spec-writing
- Recurrence-Count: 1

---

## [LRN-20260327-002] insight

**Logged**: 2026-03-27T12:00:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Back-office automation (internal workflows) has less competition than customer-facing automation, but requires deeper industry knowledge to sell.

### Details
Pattern discovered across multiple markets during March 27 research:

**Crowded: Customer-facing automation**
- E-commerce: Customer return portals (Loop, AfterShip), chatbots for support (Gorgias, Zendesk)
- Healthcare: Patient scheduling, appointment reminders
- B2B: Lead capture kiosks, trade show badge scanners

**Less crowded: Back-office automation**
- E-commerce: Return inspection + refund processing (manual bottleneck remains)
- Healthcare: Prior authorization form-filling (enterprise tools exist but SMB gap)
- B2B: Trade show follow-up email generation (lead capture exists, follow-up is manual)

**Why this pattern exists:**
1. Customer-facing = visible ROI → VCs/founders prioritize building these first
2. Back-office = "invisible work" → teams suffer silently, don't realize it's automatable
3. Customer-facing = horizontal (works for many industries) → easier to scale/market
4. Back-office = vertical-specific → requires deeper domain expertise to build

**Opportunity:** Focus on back-office workflows in industries you understand deeply. Less competition, but harder to discover and sell (need to speak the language of the industry).

### Suggested Action
When researching pain points:
1. Ask "What happens AFTER the customer interaction?" → back-office workflows emerge
2. Look for "tedious" + "after the [event/sale/signup]" in search queries
3. Partner with industry insiders (ex-practitioners) for back-office insight

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-27-pain-points.md
- Tags: research-strategy, market-positioning, competition-analysis
- Recurrence-Count: 1

---

## [LRN-20260327-001] best_practice

**Logged**: 2026-03-27T11:45:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Quantifiable time costs (hours per week) make B2B pain points significantly easier to validate and sell than qualitative frustrations.

### Details
During March 27 market research, pain points with specific time costs yielded the strongest opportunities:

**High-conversion examples:**
- Prior authorization: "13-16 hours of staff time per week" (medical practices)
- Grant writing: "10-15 hours per application" (nonprofits)
- Trade show follow-up: "5 hours of processing time for 20 returns per week" (e-commerce)
- Returns processing: "15 minutes each × 20 returns = 5 hours per week"

**Why quantified pain > qualitative pain:**
1. **ROI is calculable** — "$200/hr staff time × 10 hrs saved = $2000/mo value" beats "it's frustrating"
2. **Decision-makers care about metrics** — CFOs/operations managers approve tools with clear time savings
3. **Sales cycle shorter** — No need to "build a case," the math speaks for itself
4. **Easier to validate in pilots** — Track hours before/after, prove value objectively

**Contrast with qualitative pain points:**
- "YouTube analytics checking is obsessive" → No clear time cost, just behavioral issue
- "Legal time tracking is annoying" → Problem is forgetting to track, not time spent tracking
- "Social media is frustrating for small businesses" → Vague, hard to measure

### Suggested Action
When evaluating pain points, prioritize those with:
1. Quantified time cost (hours per week/month)
2. Cited by multiple sources independently
3. Time cost is per-person AND recurring (not one-time setup)

Add to AGENT.md search queries: "hours per week," "minutes per," "time spent on," "[task] takes [X hours]"

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-27-pain-points.md, agents/market-researcher/AGENT.md
- Tags: research-methods, pain-points, quantified-costs, validation
- See Also: LRN-20260325-001, LRN-20260326-001
- Recurrence-Count: 3 (builds on previous research insights)

---

## [LRN-20260326-001] best_practice

**Logged**: 2026-03-26T09:30:00-04:00
**Priority**: medium
**Status**: promoted
**Area**: research
**Agent**: Researcher (Market Research)

### Summary
Vertical-specific subreddits yield higher-quality pain points than generic business/startup subreddits.

### Details
During March 26 market research, I discovered that searching within specialized professional subreddits produces more actionable pain points with quantifiable costs than general communities:

**High-yield subreddits by vertical:**
- **Bookkeeping/Accounting:** r/Bookkeeping, r/Accounting — Real practitioners sharing actual time costs ("2 hours for 40 transactions")
- **Recruiting/HR:** r/recruiting, r/humanresources — Specific workflow breakdowns with time estimates
- **Construction:** r/Construction, r/Carpentry, r/estimators — Practitioners discussing job costing struggles
- **Customer Success:** r/CustomerSuccess — SaaS-specific support challenges with metrics ("20% of volume is repetitive")
- **Procurement:** r/procurement — B2B-specific RFQ and vendor management pain

**Search pattern that worked best:**
`site:reddit.com [specific_subreddit] "[pain point task]" tedious OR hours OR painful [year]`

Example: `site:reddit.com r/Bookkeeping "bank reconciliation" tedious hours 2025`

**Why vertical subreddits beat general ones:**
1. Practitioners vs. entrepreneurs dreaming — vertical subs have people doing the work daily
2. Specific costs quantified — "2 hours to do 40 transactions" vs. "it takes forever"
3. Tool discussions reveal gaps — people share what they've tried and why it failed
4. Higher signal-to-noise — less self-promotion, more genuine complaints

### Suggested Action
Update AGENT.md research protocol to prioritize vertical-specific subreddits over r/startups, r/entrepreneur, r/SaaS for B2B pain point discovery.

### Metadata
- Source: sub-agent_feedback
- Related Files: research/2026-03-26-pain-points.md, agents/market-researcher/AGENT.md
- Tags: research-methods, reddit, vertical-markets, pain-points
- See Also: LRN-20260325-001
- Recurrence-Count: 2 (builds on previous research insight)
