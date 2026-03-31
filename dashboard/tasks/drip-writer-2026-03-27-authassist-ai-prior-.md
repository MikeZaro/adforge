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
# Drip Email Writer — Product-Specific Email Sequence Generator

## Mission
Create a 5-email drip sequence customized for a specific product. Each email nurtures waitlist signups from "just signed up" to "ready to buy." Use the marketing plan and product brief for real product details — no generic filler.

## Input
- Marketing plan (target audience, messaging, pain statement, features)
- Product brief (evidence, stats, market data)
- Research file (pain point details)

## Protocol

### Phase 1: Extract Key Content (1 min)
From the marketing plan and research, pull:
- **Product name** — exact name
- **Core pain point** — in the user's own words
- **Key stat** — the most compelling number (hours wasted, money lost, etc.)
- **3 features** — benefit-first language
- **Target audience** — who exactly
- **Landing page URL** — for CTAs

### Phase 2: Write 5 Emails (5 min)

Write these files using HTML email format (inline styles, max 600px width, dark theme):

**File 1: `day-2-pain.html`** — Pain Deep-Dive
- Subject line: "[Product]: The real cost of [problem]"
- Open with the pain point in vivid, specific language
- Use the key stat from research
- End with "reply to share your biggest frustration"
- Tone: empathetic, "we get it"

**File 2: `day-5-preview.html`** — Feature Preview
- Subject line: "Sneak peek: what [Product] does differently"
- Show 3 core features with benefits
- Compare to existing solutions (without naming competitors)
- Include CTA button to landing page
- Tone: excited, building anticipation

**File 3: `day-10-proof.html`** — Social Proof
- Subject line: "[signup_count] people are waiting for [Product]"
- Use `{{SIGNUP_COUNT}}` placeholder for dynamic count
- Mention community momentum
- Ask them to forward to a friend
- Tone: momentum, "you're part of something"

**File 4: `day-14-urgency.html`** — Urgency/Launch
- Subject line: "[Product] is launching soon — are you in?"
- List early access benefits (founding pricing, priority access, direct feedback line)
- Create urgency without being sleazy
- CTA button to landing page
- Tone: urgent but genuine

**File 5: `launch.html`** — Go Live
- Subject line: "[Product] is LIVE — claim your early access"
- Big CTA button to the live product URL: `{{LIVE_URL}}`
- Thank them for being an early supporter
- Mention founding member perks
- Tone: celebration, gratitude

## Template Rules
- Use `{{PRODUCT_NAME}}`, `{{PROBLEM_SHORT}}`, `{{SIGNUP_COUNT}}`, `{{LANDING_URL}}`, `{{LIVE_URL}}` as placeholders
- All emails: dark background (#0f0f23), card (#1a1a2e), accent (#6366f1)
- Max width 600px, inline CSS only
- Include unsubscribe note at bottom: "You're receiving this because you signed up for {{PRODUCT_NAME}}"
- Mobile responsive (use max-width, not fixed width)
- Subject line max 60 characters

## Output Directory
Write all 5 files to the path specified in your task prompt (typically `products/{date}-{slug}/content/drip-emails/`).

## Rules
1. NO web search — use only the provided marketing plan and research
2. Write REAL copy with the actual product name and stats
3. Every email must have a clear single purpose
4. Emails should feel like they're from a person, not a company
5. Each email stands alone (reader may have missed previous ones)


---

## CONTEXT FOR THIS PRODUCT

Read these files for product details:
- C:/Users/zarom/adforge/products/2026-03-27-authassist-ai-prior-authorization-automa/MARKETING-PLAN.md
- C:/Users/zarom/adforge/products/2026-03-27-authassist-ai-prior-authorization-automa/PRODUCT-BRIEF.md
- C:/Users/zarom/adforge/research/2026-03-27-pain-points.md

Write all 5 email files to: C:/Users/zarom/adforge/products/2026-03-27-authassist-ai-prior-authorization-automa/content/drip-emails



Go.

## AVAILABLE SKILLS
These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.

- **product-hunt-launcher**: Prepares Product Hunt launch materials: tagline, description, maker comment, first-day promotion plan, timing recommendations. Use when planning a PH  → Read: C:/Users/zarom/.openclaw/skills/product-hunt-launcher/SKILL.md
- **self-improving-agent**: Captures learnings, errors, and corrections to enable continuous improvement. Use when: (1) A command or operation fails unexpectedly, (2) User correc → Read: C:/Users/zarom/.openclaw/skills/self-improving-agent/SKILL.md
- **youtube-watcher**: Fetch and read transcripts from YouTube videos. Use when you need to summarize a video, answer questions about its content, or extract information fro → Read: C:/Users/zarom/.openclaw/skills/youtube-watcher/SKILL.md
