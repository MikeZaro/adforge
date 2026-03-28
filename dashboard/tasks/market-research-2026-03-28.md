## Recent Learnings (Last 7 Days)

### research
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


## Learnings Specific to researcher

- **Effective search patterns for discovering B2B pain points yield higher-quality results than generic queries.** — Update agents/market-researcher/AGENT.md with these high-yield search patterns.
- **Rate limiting on free Brave Search API requires sequential queries with delays, not parallel bursts.** — When using web_search in research tasks, limit to 1 search at a time unless on a
- **Back-office automation (internal workflows) has less competition than customer-facing automation, but requires deeper industry knowledge to sell.** — When researching pain points:
1. Ask "What happens AFTER the customer interactio
- **Quantifiable time costs (hours per week) make B2B pain points significantly easier to validate and sell than qualitative frustrations.** — When evaluating pain points, prioritize those with:
1. Quantified time cost (hou
- **Vertical-specific subreddits yield higher-quality pain points than generic business/startup subreddits.** — Update AGENT.md research protocol to prioritize vertical-specific subreddits ove

---
You are the Market Researcher agent. Your mission: find 5 real pain points today that can become autonomous AI-powered products.

CRITICAL: Read these files first:
1. agents/market-researcher/AGENT.md — Your full protocol and output format
2. .learnings/LEARNINGS.md — Past research insights to build on
3. .learnings/ERRORS.md — Dead-end sources to avoid

Then check for previous research files:
- ls research/ — See what's already been researched. DO NOT duplicate past pain points.

Your output MUST be written to: research/2026-03-28-pain-points.md

Follow the AGENT.md protocol exactly:
1. Search Reddit, Twitter/X, Indie Hackers, Product Hunt, Google Trends
2. Filter: real problem, painful enough to pay, AI-solvable, fully automatable
3. Deep dive top 5: market size, current solutions, AI feasibility, revenue model
4. Score and rank each 1-10
5. Write structured report to research/2026-03-28-pain-points.md
6. Log useful research methods to .learnings/LEARNINGS.md

IMPORTANT:
- No human input. You operate fully autonomously.
- Be specific. "Invoice follow-up automation for freelancers" not "business automation."
- Every pain point needs real evidence from real sources.
- Diversity across industries. Don't cluster.

Go.

## AVAILABLE SKILLS
These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.

- **self-improving-agent**: Captures learnings, errors, and corrections to enable continuous improvement. Use when: (1) A command or operation fails unexpectedly, (2) User correc → Read: C:/Users/zarom/.openclaw/skills/self-improving-agent/SKILL.md
- **youtube-watcher**: Fetch and read transcripts from YouTube videos. Use when you need to summarize a video, answer questions about its content, or extract information fro → Read: C:/Users/zarom/.openclaw/skills/youtube-watcher/SKILL.md
