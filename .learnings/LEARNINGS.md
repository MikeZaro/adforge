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

## [LRN-20260325-001] best_practice

**Logged**: 2026-03-25T01:15:00-04:00
**Priority**: medium
**Status**: resolved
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
**Status**: resolved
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
**Status**: pending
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
