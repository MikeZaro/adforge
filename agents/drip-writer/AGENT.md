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
