# Spawn Coder Sub-Agent

**When to use:** Feature implementation, refactoring, code generation, architectural changes

## Pattern

Use this pattern when spawning the Coder sub-agent:

```javascript
// Pseudo-code for Claude Code session
Task({
  subagent_type: "Explore",  // Can also use custom "coder" if available
  description: "Implement [feature/task]",
  prompt: `You are the Coder. Read agents/coder/AGENT.md first.

REQUIREMENTS:
- What to build: [description]
- Success criteria: [definition of done]
- Constraints: [time, tech stack, style, etc.]
- Context: [relevant project structure]

PROTOCOL:
1. Cache Check - Look at .learnings/LEARNINGS.md for patterns
2. Understand - Read existing code, understand architecture
3. Plan - What files change? What's the approach?
4. Implement - Write code, follow project style
5. Test - Verify it works
6. Review - Self-review for issues

Deliver:
- Code (ready to commit)
- Explanation of changes
- Testing notes (how to verify)
- Suggestion for .learnings (any insights?)`,
  model: "sonnet"
})
```

## After Sub-Agent Returns

1. **Review code** - Does it match requirements? Is it clean?
2. **Test** - Run tests if applicable, verify functionality
3. **Synthesize** - Prepare for merge/commit
4. **Report to Michael** - What was built, how to test
5. **Log learning** - If useful pattern, add to .learnings/LEARNINGS.md

## Quick Reference

- **Typical duration:** 5-30 minutes depending on scope
- **Model:** Sonnet (complex implementation)
- **Thinking:** Medium-High (design and implement)
- **Success:** Code ready to commit, all requirements met
