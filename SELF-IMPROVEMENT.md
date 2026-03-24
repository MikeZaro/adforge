# Self-Improvement System - Autonomous Learning for Mamba

## Overview

Mamba and all sub-agents continuously improve through structured logging of errors, corrections, and discoveries. This is the **feedback loop** that turns experience into wisdom.

---

## The Learning Loop

```
Error/Discovery → Log Entry → Pattern Detection → Promotion → Permanent Wisdom
```

1. **Error or Discovery** — Something fails, or you learn something new
2. **Log to `.learnings/`** — Capture it immediately while context is fresh
3. **Pattern Detection** — Mamba reviews periodically (every few days)
4. **Promotion** — High-value learnings move to permanent docs (SOUL.md, AGENTS.md, TOOLS.md, SOP.md)
5. **Permanent Wisdom** — System improves for everyone, every session

---

## Three Learning Files

### 1. `.learnings/LEARNINGS.md`
**Purpose:** Corrections, insights, knowledge gaps, best practices

**When to log:**
- User corrects you ("No, that's wrong...")
- You discover a better approach
- You realize incorrect knowledge
- You find a pattern worth documenting

**Entry template:**
```markdown
## [LRN-YYYYMMDD-XXX] category

**Logged**: ISO-8601 timestamp
**Priority**: low | medium | high | critical
**Status**: pending
**Area**: orchestration | research | coding | debugging | automation
**Agent**: Mamba | Debugger | Coder | Researcher

### Summary
One-line description

### Details
What happened, what was wrong, what's correct

### Suggested Action
Specific fix or improvement
```

**Categories:**
- `correction` — User corrected me
- `insight` — Important discovery
- `knowledge_gap` — Something I didn't know
- `best_practice` — Better way to do something
- `architectural_pattern` — System design insight

---

### 2. `.learnings/ERRORS.md`
**Purpose:** Command failures, exceptions, unexpected behavior

**When to log:**
- Command returns error
- Exception or stack trace
- Tool fails unexpectedly
- API returns unexpected response

**Entry template:**
```markdown
## [ERR-YYYYMMDD-XXX] error_type

**Logged**: ISO-8601 timestamp
**Priority**: high
**Status**: pending
**Area**: orchestration | research | coding | debugging | automation
**Agent**: Mamba | Debugger | Coder | Researcher

### Summary
Brief description of what failed

### Error
<error message or output>

### Context
- Command: <what was run>
- Input: <parameters>
- Environment: <relevant details>

### Suggested Fix
<potential solution>
```

---

### 3. `.learnings/FEATURE_REQUESTS.md`
**Purpose:** Missing capabilities, improvement ideas

**When to log:**
- User wants a capability that doesn't exist
- You realize something would be useful
- Sub-agent suggests an improvement

**Entry template:**
```markdown
## [FEAT-YYYYMMDD-XXX] feature_name

**Logged**: ISO-8601 timestamp
**Priority**: medium
**Status**: pending
**Area**: orchestration | research | coding | debugging | automation
**Agent**: Mamba | Debugger | Coder | Researcher | User

### Requested Capability
What's needed

### Context
Why it matters, what problem it solves

### Complexity
simple | medium | complex

### Suggested Implementation
How to build it

### Metadata
- Frequency: first_time | recurring
- Impact: internal | revenue_generating | quality
```

---

## Promotion Rules: From Learning to System Wisdom

When a learning is **broadly applicable**, promote it to permanent documentation:

| Learning Type | Promote To | Example |
|---|---|---|
| Behavioral patterns | `SOUL.md` | Core values, operating principles |
| Workflow improvements | `AGENTS.md` | How agents should work, delegation rules |
| Tool gotchas | `TOOLS.md` | Specific tool issues and workarounds |
| Standard procedures | `SOP.md` | Standard operating procedures for common tasks |

**When to promote:**
1. Learning applies across multiple scenarios (not one-off)
2. High priority (medium or higher)
3. Resolved status (proven to work)
4. Pattern recurs (similar learnings seen 3+ times)

**How to promote:**
1. Read the learning entry
2. Distill it into a concise rule or fact
3. Add to the appropriate section in target file
4. Update original entry: `**Status**: promoted`
5. Reference: "See `.learnings/LEARNINGS.md` [LRN-xxx]"

---

## Sub-Agent Self-Improvement

Each sub-agent (Debugger, Coder, Researcher) should automatically:

### 1. Log Before Major Work
```
Session start → Check `.learnings/` for relevant patterns → Apply insights
```

### 2. Log After Errors
```
Error occurs → Log to `.learnings/ERRORS.md` immediately → Continue
```

### 3. Log After Corrections
```
User provides feedback → Log to `.learnings/LEARNINGS.md` → Learn pattern
```

### 4. Suggest Improvements
```
Discovery of better approach → Log to `.learnings/LEARNINGS.md` → Note for Mamba
```

---

## Mamba's Periodic Review (Heartbeat Task)

Every few days, Mamba should:

1. **Review `.learnings/ERRORS.md`**
   - Identify recurring errors (3+ similar entries)
   - Flag high-priority items
   - Check for system-level issues

2. **Review `.learnings/LEARNINGS.md`**
   - Spot patterns worth promoting
   - Link related entries with "See Also"
   - Identify what should become permanent wisdom

3. **Review `.learnings/FEATURE_REQUESTS.md`**
   - Evaluate feasibility
   - Prioritize high-impact requests
   - Plan implementation

4. **Promote valuable learnings**
   - Move to SOUL.md, AGENTS.md, TOOLS.md, or SOP.md
   - Update entry status
   - Create PR or commit these changes

5. **Update MEMORY.md**
   - Document meta-learnings ("We keep hitting X problem...")
   - Track system evolution
   - Note behavioral shifts

---

## Quick Status Checks

```bash
# Count pending learnings
grep -c "Status\*\*: pending" .learnings/*.md

# Find high-priority items
grep -l "Priority\*\*: high\|critical" .learnings/*.md

# Find errors from today
grep "2026-03-24" .learnings/ERRORS.md

# Search for recurring pattern
grep -n "See Also" .learnings/LEARNINGS.md | head -5
```

---

## Example: Learning Lifecycle

### Day 1: Debugger Encounters Error
```
Debugger tries to run: npm test
Error: "node_modules not installed"
→ Logs to ERRORS.md: [ERR-20260324-001] missing_dependencies
```

### Day 3: Similar Error Again
```
Coder encounters same issue
→ Checks ERRORS.md, finds [ERR-20260324-001]
→ Applies fix: runs npm install first
→ Increments Recurrence-Count to 2
```

### Day 5: Pattern Identified
```
Mamba reviews ERRORS.md
→ Finds [ERR-20260324-001] with Recurrence-Count: 3
→ Promotes to AGENTS.md:
  "Before running external CLI tools, ensure dependencies installed"
→ Updates entry: Status: promoted
```

### Day 6+: System Improves
```
New session starts
Mamba reads AGENTS.md
→ All agents see: "Ensure dependencies installed"
→ No more dependency errors
→ System improved
```

---

## Integration with Sub-Agent Spawning

When Mamba spawns a sub-agent, include relevant learnings in the task context:

```
TASK: Fix the React error in component.jsx

LEARNINGS:
- Related errors logged to .learnings/ERRORS.md: [ERR-20260320-005], [ERR-20260322-003]
- Best practice: "Always check imports before diagnosing render errors"
- Common pattern: "React 18 hooks errors usually from missing dependency arrays"

CONTEXT: ...
```

---

## Best Practices

1. **Log immediately** — Context is freshest right after the event
2. **Be specific** — Future agents need to understand quickly
3. **Include steps to reproduce** — Especially for errors
4. **Link related entries** — "See Also: [xxx]"
5. **Use categories consistently** — Enables filtering and pattern detection
6. **Promote aggressively** — When in doubt, add to permanent docs
7. **Review regularly** — Stale learnings lose value, clean up

---

## Metrics to Track

### Logs Created Per Week
- Good trend: Growing number of learnings (system actively improving)
- Bad trend: Declining logs (agents not capturing learnings)

### Promotion Rate
- Good: 20-30% of learnings get promoted (systems learning system-level patterns)
- Bad: <5% or >50% (either not promoting enough or logging frivolously)

### Recurrence Pattern
- Track: How many errors are recurring (caught 2+ times)?
- Goal: Reduce recurrence over time

### Feedback Loop Speed
- Time from error to promotion to system improvement
- Goal: <7 days for critical issues

---

## Security & Privacy

- `.learnings/` contains technical patterns, not sensitive data
- Safe to track: error types, workflow improvements, tool gotchas
- **DO NOT log:** API keys, passwords, personal info, private conversations
- Consider: Whether this learning is project-specific or broadly applicable

---

## Integration Points

### Before Major Tasks
Agents should check:
1. Read SOUL.md (updated with promoted learnings)
2. Read AGENTS.md (updated with workflow improvements)
3. Read TOOLS.md (updated with tool gotchas)
4. Skim recent `.learnings/LEARNINGS.md` entries (quick pattern check)

### After Completing Work
Agents should:
1. Evaluate if anything was learned
2. Log errors, corrections, or insights
3. Suggest promotions (priority >= medium and status resolved)

### During Heartbeats
Mamba should:
1. Review new learnings
2. Identify promotable items
3. Update permanent documentation
4. Commit changes to git

---

## The Compound Effect

Each learning logged → Each pattern promoted → Each improvement in SOUL/AGENTS/TOOLS → **Better decisions in the future**

Over weeks and months: Mamba and sub-agents become increasingly specialized, efficient, and capable. The system gets smarter without retraining or architectural changes.

That's the power of continuous improvement. 🚀

---

*Last updated: 2026-03-24*
