# Hacker News — TicketGenius

## show-hn

**Title:** Show HN: TicketGenius – AI that drafts support responses from your docs

**Body:**

Hey HN,

I'm building TicketGenius, an AI tool that auto-drafts support ticket responses by pulling from your existing documentation, FAQs, and past tickets.

**The problem:**

After running support for a SaaS company, I found that ~20% of our ticket volume was the same basic questions: password resets, billing inquiries, feature how-tos. Answers that existed in our help docs but took 3-5 minutes each to find, adapt, and send.

Enterprise tools like Zendesk AI exist but cost $1000+/mo and require significant setup. Most SMBs end up with canned responses (still manual) or chatbots (users hate them).

**How it works:**

1. Connects to your helpdesk via API (starting with Zendesk, then Freshdesk/Intercom)
2. Ingests your docs, FAQs, and historical ticket responses into a knowledge base
3. When a new ticket arrives, the system analyzes content and matches against known patterns
4. For matches, it drafts a response using RAG + LLM (currently GPT-4)
5. Rep reviews and sends with one click, OR auto-sends for high-confidence simple queries
6. Learns from human edits over time

**What's different:**

- Human-in-the-loop by default (no black-box automation)
- Designed for SMB pricing ($99-199/mo vs. $1000+)
- Single integration to start, not a full platform migration

**Current status:**

Validating demand before building the full product. Looking for support teams who deal with repetitive tickets and want early access.

**Ask HN:**

- For those who've tried AI in support: what worked/didn't work?
- What helpdesk integrations would be most valuable?
- What's your threshold for "this would be worth paying for"?

Waitlist: /products/2026-03-26-ticketgenius-ai-support-ticket-triage-au/landing/index.html

Happy to answer questions about the technical approach or go deeper on any aspect.
