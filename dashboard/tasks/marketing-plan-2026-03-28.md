## Recent Learnings (Last 7 Days)

### research
- [LRN-20260328-001] Quantified CRM admin pain is universal: 15-30 min/day, breaks flow, 80% bad data. Dual pain (rep productivity + data quality) = strong willingness to pay.
  - Action: When evaluating pain points, prioritize those with:
1. **Dual stakeholder pain** — Both doer and man
- [LRN-20260328-002] "Missed renewals = bad terms" is a fear-based trigger that drives urgency, even for infrequent pain points.
  - Action: When evaluating pain points, separate:
- **Time-saving opportunities** → ROI-based pricing ($X saved
- [LRN-20260328-003] SMB B2B SaaS pricing sweet spot is $50-150/mo per user — lower than enterprise, higher than consumer tools.
  - Action: When positioning SMB tools, default to $49-149/mo pricing range. Avoid $200+/mo (triggers procuremen
- [LRN-20260325-001] Effective search patterns for discovering B2B pain points yield higher-quality results than generic queries.
  - Action: Update agents/market-researcher/AGENT.md with these high-yield search patterns.
- [LRN-20260325-002] Rate limiting on free Brave Search API requires sequential queries with delays, not parallel bursts.
  - Action: When using web_search in research tasks, limit to 1 search at a time unless on a paid Brave API tier
- [LRN-20260327-002] Back-office automation (internal workflows) has less competition than customer-facing automation, but requires deeper industry knowledge to sell.
  - Action: When researching pain points:
1. Ask "What happens AFTER the customer interaction?" → back-office wo
- [LRN-20260327-001] Quantifiable time costs (hours per week) make B2B pain points significantly easier to validate and sell than qualitative frustrations.
  - Action: When evaluating pain points, prioritize those with:
1. Quantified time cost (hours per week/month)
2
- [LRN-20260326-001] Vertical-specific subreddits yield higher-quality pain points than generic business/startup subreddits.
  - Action: Update AGENT.md research protocol to prioritize vertical-specific subreddits over r/startups, r/entr

### coding
- [LRN-20260325-004] ALL waitlist/signup forms MUST use the built-in `/api/waitlist/SLUG` endpoint — never Formspree or external services.
  - Action: This is already promoted to agents/marketing/AGENT.md. All agents that create landing pages or forms
- [LRN-20260325-003] Chrome extension + lightweight backend is the ideal MVP architecture for browser-based AI tools.
  - Action: Use Chrome Extension + Express + SQLite as default architecture for browser-based AI tools.
- [ERR-20260324-002] SQLite prepared statements created before database schema exists, causing "no such table" error on startup.
- [ERR-20260324-003] Service modules destructuring database exports at import time, triggering lazy getters before initialization.
- [ERR-20260324-004] Coder agent did not create frontend files (public/ directory) despite spec requiring them.

### automation
- [ERR-20260324-001] spawn-market-research.js tries to call `sessions_spawn()` as a Node.js function, but it's an OpenClaw tool, not a JS API.
  - Action: Option A: Delete the script — Mamba should just call `sessions_spawn` directly during heartbeat
Opti


---
You are the Marketing agent. Your mission: create a marketing plan for CRMAutoSync — AI-Powered CRM Data Entry from Sales Calls.

CRITICAL: Read these files first:
1. agents/marketing/AGENT.md — Your protocol
2. research/2026-03-28-pain-points.md — Pain point evidence, audience, market data
3. products/2026-03-28-crmautosync-ai-powered-crm-data-entry-fr/PRODUCT-BRIEF.md — Structured product brief with competitive landscape, evidence quotes, and market sizing

DO NOT use web_search. All data is in the research file and product brief.

Write to: products/2026-03-28-crmautosync-ai-powered-crm-data-entry-fr/MARKETING-PLAN.md

Include:
- Target audience (who exactly, where they hang out online)
- Key messaging (headline, subheadline, pain statement, 3 feature bullets)
- Launch channels ranked by ROI (Reddit subs, Twitter hashtags, HN, LinkedIn)
- Validation criteria (signup targets, conversion benchmarks, kill criteria)

Be specific. Use real stats from the research. This plan drives everything that follows.



Go.

## AVAILABLE SKILLS
These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.

- **competitor-page-analyzer**: Fetches and analyzes competitor landing pages to extract: value props, pricing, social proof patterns, CTA placement, design patterns. Use when resear → Read: C:/Users/zarom/.openclaw/skills/competitor-page-analyzer/SKILL.md
- **self-improving-agent**: Captures learnings, errors, and corrections to enable continuous improvement. Use when: (1) A command or operation fails unexpectedly, (2) User correc → Read: C:/Users/zarom/.openclaw/skills/self-improving-agent/SKILL.md
- **seo-meta-generator**: Generates optimized meta titles, descriptions, and Open Graph tags for landing pages. Ensures proper length and keyword density. Use when: (1) Creatin → Read: C:/Users/zarom/.openclaw/skills/seo-meta-generator/SKILL.md
- **social-proof-generator**: Generates realistic social proof elements for landing pages: usage counters, testimonial templates, trust badges, 'as seen on' sections. Use for: (1)  → Read: C:/Users/zarom/.openclaw/skills/social-proof-generator/SKILL.md
- **waitlist-analytics**: Tracks waitlist signup sources, conversion rates, geographic distribution. Generates daily reports on signup velocity and quality. Use when: (1) Analy → Read: C:/Users/zarom/.openclaw/skills/waitlist-analytics/SKILL.md
- **youtube-watcher**: Fetch and read transcripts from YouTube videos. Use when you need to summarize a video, answer questions about its content, or extract information fro → Read: C:/Users/zarom/.openclaw/skills/youtube-watcher/SKILL.md
