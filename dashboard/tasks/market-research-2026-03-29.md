## Recent Learnings (Last 7 Days) ### research - [LRN-20260328-001] Quantified CRM admin pain is universal: 15-30 min/day, breaks flow, 80% bad data. Dual pain (rep productivity + data quality) = strong willingness to pay. - Action: When evaluating pain points, prioritize those with: 1. **Dual stakeholder pain** — Both doer and man - [LRN-20260328-002] "Missed renewals = bad terms" is a fear-based trigger that drives urgency, even for infrequent pain points. - Action: When evaluating pain points, separate: - **Time-saving opportunities** → ROI-based pricing ($X saved - [LRN-20260328-003] SMB B2B SaaS pricing sweet spot is $50-150/mo per user — lower than enterprise, higher than consumer tools. - Action: When positioning SMB tools, default to $49-149/mo pricing range. Avoid $200+/mo (triggers procuremen - [LRN-20260325-001] Effective search patterns for discovering B2B pain points yield higher-quality results than generic queries. - Action: Update agents/market-researcher/AGENT.md with these high-yield search patterns. - [LRN-20260325-002] Rate limiting on free Brave Search API requires sequential queries with delays, not parallel bursts. - Action: When using web_search in research tasks, limit to 1 search at a time unless on a paid Brave API tier - [LRN-20260327-002] Back-office automation (internal workflows) has less competition than customer-facing automation, but requires deeper industry knowledge to sell. - Action: When researching pain points: 1. Ask "What happens AFTER the customer interaction?" → back-office wo - [LRN-20260327-001] Quantifiable time costs (hours per week) make B2B pain points significantly easier to validate and sell than qualitative frustrations. - Action: When evaluating pain points, prioritize those with: 1. Quantified time cost (hours per week/month) 2 - [LRN-20260326-001] Vertical-specific subreddits yield higher-quality pain points than generic business/startup subreddits. - Action: Update AGENT.md research protocol to prioritize vertical-specific subreddits over r/startups, r/entr ### coding - [LRN-20260325-004] ALL waitlist/signup forms MUST use the built-in `/api/waitlist/SLUG` endpoint — never Formspree or external services. - Action: This is already promoted to agents/marketing/AGENT.md. All agents that create landing pages or forms - [LRN-20260325-003] Chrome extension + lightweight backend is the ideal MVP architecture for browser-based AI tools. - Action: Use Chrome Extension + Express + SQLite as default architecture for browser-based AI tools. - [ERR-20260324-002] SQLite prepared statements created before database schema exists, causing "no such table" error on startup. - [ERR-20260324-003] Service modules destructuring database exports at import time, triggering lazy getters before initialization. - [ERR-20260324-004] Coder agent did not create frontend files (public/ directory) despite spec requiring them. ### automation - [ERR-20260324-001] spawn-market-research.js tries to call `sessions_spawn()` as a Node.js function, but it's an OpenClaw tool, not a JS API. - Action: Option A: Delete the script — Mamba should just call `sessions_spawn` directly during heartbeat Opti ## Learnings Specific to researcher - **Quantified CRM admin pain is universal: 15-30 min/day, breaks flow, 80% bad data. Dual pain (rep productivity + data quality) = strong willingness to pay.** — When evaluating pain points, prioritize those with: 1. **Dual stakeholder pain** - **"Missed renewals = bad terms" is a fear-based trigger that drives urgency, even for infrequent pain points.** —

[...truncated for brevity]
---
You are the Market Researcher agent. Your mission: find 5 real pain points today that can become autonomous AI-powered products.

CRITICAL: Read these files first:
1. agents/market-researcher/AGENT.md — Your full protocol and output format
2. .learnings/ERRORS.md — Dead-end sources to avoid

Your output MUST be written to: research/2026-03-29-pain-points.md

Follow the AGENT.md protocol exactly:
1. Search Reddit, Twitter/X, Indie Hackers, Product Hunt, Google Trends
2. Filter: real problem, painful enough to pay, AI-solvable, fully automatable
3. Deep dive top 5: market size, current solutions, AI feasibility, revenue model
4. Score and rank each 1-10
5. Write structured report to research/2026-03-29-pain-points.md
6. Log useful research methods to .learnings/LEARNINGS.md


RESEARCH DIRECTIVES (validated from past learnings - follow these):
1. Quantifiable time costs (hours per week) make B2B pain points significantly easier to validate and sell than qualitative frustrations. -> When evaluating pain points, prioritize those with: 1. Quantified time cost (hours per week/month) 2. Cited by multiple sources independently
2. Vertical-specific subreddits yield higher-quality pain points than generic business/startup subreddits. -> Update AGENT.md research protocol to prioritize vertical-specific subreddits over r/startups, r/entrepreneur, r/SaaS for B2B pain point discovery.
3. Quantified CRM admin pain is universal: 15-30 min/day, breaks flow, 80% bad data. Dual pain (rep productivity + data quality) = strong willingness to pay. -> When evaluating pain points, prioritize those with: 1. **Dual stakeholder pain** — Both doer and manager feel it (stronger purchase signal) 2. **Quantified daily time cost** — "X minutes per day" converts to clear ROI
4. "Missed renewals = bad terms" is a fear-based trigger that drives urgency, even for infrequent pain points. -> When evaluating pain points, separate: - **Time-saving opportunities** → ROI-based pricing ($X saved per month = $Y/mo tool cost) - **Risk-prevention opportunities** → Insurance-based pricing (cost of ONE failure = yearly subscription)
5. SMB B2B SaaS pricing sweet spot is $50-150/mo per user — lower than enterprise, higher than consumer tools. -> When positioning SMB tools, default to $49-149/mo pricing range. Avoid $200+/mo (triggers procurement) and $10-30/mo (looks too cheap for B2B).
6. Effective search patterns for discovering B2B pain points yield higher-quality results than generic queries. -> Update agents/market-researcher/AGENT.md with these high-yield search patterns.


ALREADY RESEARCHED - DO NOT DUPLICATE:
- PaymentHound — Automated Invoice Follow-Up for Freelancers (2026-03-24)
- OnboardFlow — Automated Agency Client Onboarding (2026-03-24)
- ReceiptBot — AI Receipt Scanner & Expense Automator (2026-03-24)
- ReviewPilot — Multi-Location Google Review Response Automation (2026-03-24)
- ContentAtomizer — Podcast-to-Social Content Repurposing Engine (2026-03-24)
- LeadScout — AI-Powered Cold Outreach Research & Personalization (2026-03-25)
- MaintenanceFlow — AI Maintenance Coordinator for Property Managers (2026-03-25)
- QuoteFlash — Instant Service Quote Generation for Trade Contractors (2026-03-25)
- ChurnSentry — Proactive Customer Health Monitoring for SMB SaaS (2026-03-25)
- SocialGenius — AI Social Media Content Engine for Local Businesses (2026-03-25)
- TicketGenius — AI Support Ticket Triage & Auto-Response (2026-03-26)
- ReconcileBot — AI Bookkeeping Transaction Categorization & Reconciliation (2026-03-26)
- HireFlow — AI Interview Scheduling & Resume Pre-Screening (2026-03-26)
- BuildTrack — AI Job Costing & Time Tracking for Contractors (2026-03-26)
- ProposalPilot — AI RFP & Proposal Response Automation (2026-03-26)
- AuthAssist — AI Prior Authorization Automation for Medical Practices (2026-03-27)
- BrandMatchAI — Automated Brand Discovery & Pitch Generation for Content Creators (2026-03-27)
- ReturnFlowAI — Intelligent E-commerce Returns Processing Automation (2026-03-27)
- GrantFlowAI — Government Grant Writing Assistant for Nonprofits (2026-03-27)
- ShowFlowAI — Trade Show Lead Capture & Intelligent Follow-Up (2026-03-27)
- CRMAutoSync — AI-Powered CRM Data Entry from Sales Calls (2026-03-28)
- ContractGuard — Smart Contract Renewal Alert System (2026-03-28)
- PayrollSync — Automated Payroll-to-Accounting Data Bridge (2026-03-28)
- StatusFlow — AI-Powered Consultant Status Report Generator (2026-03-28)
- BidBuilder — AI-Powered RFP Response Automation (2026-03-28)


PRODUCT OUTCOME DATA (learn from past results):
OK LeadScout — AI-Powered Cold Outreach Research & Personalization (score 8.2) - demand validated (0 signups)
OK TicketGenius — AI Support Ticket Triage & Auto-Response (score 8.4) - demand validated (1 signups)
OK CRMAutoSync — AI-Powered CRM Data Entry from Sales Calls (score 8.3) - gate passed

QUALITY REQUIREMENTS:
- Every pain point needs 2+ real evidence sources from different platforms
- Include quantified time costs (hours/week) — these predict product success
- Diversity across 3+ industries. Don't cluster.
- Be specific. "Invoice follow-up automation for freelancers" not "business automation."
- No human input. You operate fully autonomously.

Go.

## AVAILABLE SKILLS
These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.

- **self-improving-agent**: Captures learnings, errors, and corrections to enable continuous improvement. Use when: (1) A command or operation fails unexpectedly, (2) User correc → Read: C:/Users/zarom/.openclaw/skills/self-improving-agent/SKILL.md
- **youtube-watcher**: Fetch and read transcripts from YouTube videos. Use when you need to summarize a video, answer questions about its content, or extract information fro → Read: C:/Users/zarom/.openclaw/skills/youtube-watcher/SKILL.md
