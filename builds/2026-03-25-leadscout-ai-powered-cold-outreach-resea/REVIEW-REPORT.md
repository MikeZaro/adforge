# Review Report: LeadScout — Iteration 5

**Reviewed:** 2026-03-25
**Test Results:** 12/12 PASS

## Improvements

1. [HIGH] server/routes/api.js + server/public/app.js: Fix URL fetch reliability and improve error messaging — User reported "failed to fetch url". The current `/api/scrape-url` endpoint attempts to scrape LinkedIn directly via HTTP, but LinkedIn blocks unauthenticated requests. While the code has fallback logic, the error path isn't handling all failure modes gracefully. **Fix:** (a) Add explicit timeout handling with user-friendly messages, (b) When fetch fails/returns limited data, show a prominent notice that says "Limited data available — for full profile extraction, use the Chrome extension on LinkedIn" instead of silently failing or showing cryptic errors, (c) Pre-populate whatever fields ARE available (at minimum the name from URL) so users see partial success rather than complete failure.

2. [MED] server/public/index.html + server/public/app.js: Add visual feedback for partial URL fetch success — When URL fetch returns only the name (parsed from URL), users don't understand why other fields are empty. **Fix:** Add an info banner below the URL input that appears after fetch, explaining: "📋 Basic info extracted from URL. For complete profile data (headline, about, recent posts), visit the LinkedIn profile and click the LeadScout extension icon." This sets correct expectations and guides users to the more reliable Chrome extension flow.

3. [MED] server/public/app.js: Improve URL input validation UX — The URL validation happens client-side first, then server-side. If user pastes a mobile LinkedIn URL (linkedin.com/mweb/...) or Sales Navigator URL, they get a generic "invalid URL" error. **Fix:** Add specific error messages for common URL variations: "Sales Navigator URLs are not supported — please use the standard LinkedIn profile URL", "Mobile LinkedIn URLs detected — please use the desktop profile URL (linkedin.com/in/username)".

4. [LOW] server/routes/api.js: Add request timeout configuration for node-fetch — The current `timeout: 10000` option may not work as expected with dynamic import of node-fetch. **Fix:** Use AbortController for reliable timeout handling:
```javascript
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), 10000);
const response = await fetch(url, { signal: controller.signal, ... });
clearTimeout(timeoutId);
```
