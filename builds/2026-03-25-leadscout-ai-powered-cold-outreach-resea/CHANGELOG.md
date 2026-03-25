# Changelog: LeadScout — AI-Powered Cold Outreach Research & Personalization

## v1 — 2026-03-25
- extension/icons/**: Replace placeholder icons with actual branded icons — Users will see broken/blank icons in Chrome toolbar which looks unprofessional and reduces trust. The current icons are 1x1 pixel placeholders per icons/README.md.

## v2 — 2026-03-25
- server/public/index.html + server/routes/api.js**: Add a single "LinkedIn URL" input field that auto-fetches profile data — User explicitly said "too many boxes to fill out" and wants to "just drop a link." Add a URL input at the top with a "Fetch Profile" button. When clicked, call a new `/api/scrape-url` endpoint (or client-side fetch + parse) that extracts profile data and pre-fills the form fields. Keep manual fields as optional overrides, but make the URL the primary input.

## v3 — 2026-03-25
- 1. server/views/dashboard.html + server/index.js: Add navigation link back to main app from dashboard — User feedback: "when you go to dashboard there is no way back to the functional app"
2. server/views/dashboard.html + server/index.js: Show human-readable generation details instead of raw JSON — User feedback: "when you click in to the logged runs it shows code not natural language"
3. server/public/index.html: Ensure main app is the default landing page — User feedback: "the page opens to a dashboard that does not link to the functional app"
4. server/views/dashboard.html: Dashboard template uses Handlebars syntax but manual string replacement — Code maintainability issue

## v4 — 2026-03-25
- 1. server/views/dashboard.html + server/views/generation-detail.html: Update styling to match main app's dark theme — The main app uses a professional dark theme (#0d1117 background) while the dashboard and generation detail pages use a light purple gradient. This creates a jarring visual transition when users navigate between pages. Users expect consistent branding and design language across all pages of the same product.

