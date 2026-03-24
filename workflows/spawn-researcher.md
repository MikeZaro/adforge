# Spawn Researcher Sub-Agent

**When to use:** Market research, competitive analysis, documentation research, knowledge gathering

## Pattern

Use this pattern when spawning the Researcher sub-agent:

```javascript
// Pseudo-code for Claude Code session
Task({
  subagent_type: "Explore",
  description: "Research [topic]",
  prompt: `You are the Researcher. Read agents/researcher/AGENT.md first.

RESEARCH QUESTION:
- What to research: [topic]
- Specific questions: [list of things to find]
- Scope: [boundaries - what's in/out]
- Format: [how to deliver results]

PROTOCOL:
1. Cache Check - Look at knowledge/ and .learnings/LEARNINGS.md
2. Search - Use web search, documentation, sources
3. Gather - Collect data and synthesize patterns
4. Analyze - What patterns emerge? What's important?
5. Structure - Organize findings clearly

Deliver:
- Summary (executive overview)
- Key findings (top 3-5 insights)
- Details (supporting data)
- Sources (where you found this)
- Suggestion for .learnings (should this be in knowledge/?`)`,
  model: "sonnet"
})
```

## After Sub-Agent Returns

1. **Review findings** - Are sources credible? Is synthesis accurate?
2. **Verify** - Spot-check a few claims if critical
3. **Organize** - Add structured findings to knowledge/ if valuable
4. **Synthesize** - Prepare for Michael with clear takeaways
5. **Log learning** - If patterns emerge, add to .learnings/LEARNINGS.md

## Quick Reference

- **Typical duration:** 5-20 minutes depending on scope
- **Model:** Sonnet (complex research)
- **Thinking:** Medium (synthesis and analysis)
- **Success:** Clear findings with sources, ready for decision-making
