# Spawn Debugger Sub-Agent

**When to use:** Error diagnosis, stack trace analysis, bug investigation

## Pattern

Use this pattern when spawning the Debugger sub-agent:

```javascript
// Pseudo-code for Claude Code session
Task({
  subagent_type: "Explore",  // Can also use custom "debugger" if available
  description: "Debug [component/system] error",
  prompt: `You are the Debugger. Read agents/debugger/AGENT.md first.

CONTEXT:
- Component/System: [name]
- What was happening: [user action]
- Full error: [paste complete error/stacktrace]
- Environment: [relevant context]

PROTOCOL:
1. Cache Check - Look at .learnings/ERRORS.md for similar issues
2. Parse & Identify - What's the root cause?
3. Investigate - Read relevant files, trace execution
4. Diagnose - Explain what's wrong
5. Solution - Provide fix with explanation

Deliver:
- Root cause (clear one-liner)
- Impact (what breaks)
- Fix (code or steps)
- Prevention (how to avoid next time)
- Suggestion for .learnings (should this be logged?)`,
  model: "sonnet"
})
```

## After Sub-Agent Returns

1. **Review results** - Is the diagnosis sound?
2. **Synthesize** - Extract the fix, test approach
3. **Report to Michael** - Clean output with clear next steps
4. **Log learning** - If useful pattern, add to .learnings/LEARNINGS.md
5. **Log error** - If the error was tricky, note to .learnings/ERRORS.md

## Quick Reference

- **Typical duration:** 3-10 minutes
- **Model:** Sonnet (complex debugging)
- **Thinking:** Medium (understand code flow)
- **Success:** Clear diagnosis + actionable fix
