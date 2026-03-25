# Market Research — Pain Point Discovery

Daily autonomous research output from the Market Researcher agent.

## File Format
- `YYYY-MM-DD-pain-points.md` — 5 scored pain points per day
- Each includes: evidence, market size, AI feasibility, revenue model, composite score

## How It Works
1. Mamba triggers `scripts/spawn-market-research.js` daily
2. Market Researcher agent searches Reddit, Twitter/X, Indie Hackers, Product Hunt
3. Filters for problems solvable by autonomous AI agents
4. Scores and ranks top 5
5. Writes structured report here

## Tracking
- Best opportunities get flagged in the Executive Summary
- Over time, patterns emerge across daily reports
- High-scoring pain points (>7/10) are candidates for MVP development
