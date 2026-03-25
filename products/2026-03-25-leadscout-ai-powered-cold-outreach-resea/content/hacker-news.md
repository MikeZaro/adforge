# Hacker News — LeadScout Launch

---

## Show HN Post

**Title:** Show HN: LeadScout – AI that researches prospects and writes personalized cold email openers

**URL:** http://localhost:3000/products/2026-03-25-leadscout-ai-powered-cold-outreach-resea/landing/index.html

**Text:**

I built LeadScout because I was spending 20+ minutes researching each prospect before writing a cold email.

The tool scrapes LinkedIn profiles, company news, funding announcements, and recent social posts — then generates personalized opening lines based on that intel.

**How it works:**

1. Paste a LinkedIn URL
2. AI scrapes and aggregates data (~60 seconds)
3. Returns: research summary + 3-5 personalized opening line options

The goal is replacing the manual "15 browser tabs" research workflow most salespeople do before writing a personalized email.

**Tech stack:**

- Web scraping via Playwright/enrichment APIs for LinkedIn data
- Company info from public sources + news APIs
- GPT-4 for synthesis and copywriting
- Chrome extension for single lookups, API for bulk CSV processing

**Current state:**

Free Chrome extension with 3 lookups/day. Building toward bulk processing and paid tier.

**Why I'm sharing:**

Looking for feedback from technical folks on:
- How to handle LinkedIn rate limiting at scale (currently using enrichment APIs)
- Better approaches to company news aggregation
- Privacy/compliance considerations I might be missing

Happy to answer questions about the architecture or the problem space.

---
