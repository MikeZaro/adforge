// Spawn Market Research Agent — Daily Pain Point Discovery
// Triggered by Mamba daily or manually via: node scripts/spawn-market-research.js

const today = new Date().toISOString().split('T')[0];

sessions_spawn({
  task: `You are the Market Researcher agent. Your mission: find 5 real pain points today that can become autonomous AI-powered products.

CRITICAL: Read these files first:
1. agents/market-researcher/AGENT.md — Your full protocol and output format
2. .learnings/LEARNINGS.md — Past research insights to build on
3. .learnings/ERRORS.md — Dead-end sources to avoid

Then check for previous research files:
- ls research/ — See what's already been researched. DO NOT duplicate past pain points.

Your output MUST be written to: research/${today}-pain-points.md

Follow the AGENT.md protocol exactly:
1. Search Reddit, Twitter/X, Indie Hackers, Product Hunt, Google Trends
2. Filter: real problem, painful enough to pay, AI-solvable, fully automatable
3. Deep dive top 5: market size, current solutions, AI feasibility, revenue model
4. Score and rank each 1-10
5. Write structured report to research/${today}-pain-points.md
6. Log useful research methods to .learnings/LEARNINGS.md

IMPORTANT:
- No human input. You operate fully autonomously.
- Be specific. "Invoice follow-up automation for freelancers" not "business automation."
- Every pain point needs real evidence from real sources.
- Diversity across industries. Don't cluster.

Go.`,

  label: `market-research-${today}`,
  model: "claude-sonnet-4-6",
  thinking: "medium",
  runTimeoutSeconds: 1200,  // 20 min max
  cleanup: "keep"
});
