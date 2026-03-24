# Self-Improvement Quick Reference

## When to Log (TL;DR)

| Situation | Log To | Format |
|-----------|--------|--------|
| **Error occurred** | ERRORS.md | `[ERR-YYYYMMDD-XXX]` |
| **User corrected you** | LEARNINGS.md | `[LRN-YYYYMMDD-XXX] correction` |
| **Found better way** | LEARNINGS.md | `[LRN-YYYYMMDD-XXX] best_practice` |
| **Learned something new** | LEARNINGS.md | `[LRN-YYYYMMDD-XXX] knowledge_gap` |
| **Missing feature needed** | FEATURE_REQUESTS.md | `[FEAT-YYYYMMDD-XXX]` |

---

## Before Starting Major Work

```bash
# Check for recent learnings
grep -i "relevant_keyword" .learnings/LEARNINGS.md

# See if error type was documented before
grep -i "your_error_type" .learnings/ERRORS.md

# Look for best practices in your area
grep "Area.*: your_area" .learnings/LEARNINGS.md
```

---

## Minimal Entry Template

**For LEARNINGS.md:**
```markdown
## [LRN-YYYYMMDD-XXX] category

**Logged**: 2026-03-24T14:30:00Z
**Priority**: medium
**Status**: pending
**Area**: coding
**Agent**: [Your Agent]

### Summary
One sentence

### Details
What I learned

### Suggested Action
What to do about it
```

**For ERRORS.md:**
```markdown
## [ERR-YYYYMMDD-XXX] error_type

**Logged**: 2026-03-24T14:30:00Z
**Priority**: high
**Status**: pending
**Area**: coding
**Agent**: [Your Agent]

### Summary
What failed

### Error
Error message here

### Context
How to reproduce

### Suggested Fix
What might work
```

---

## Quick Checks (Run These Often)

```bash
# How many pending items?
grep -c "Status.*: pending" .learnings/*.md

# What needs attention (high priority)?
grep -B3 "Priority.*: high\|critical" .learnings/*.md | grep "^##"

# Errors from today?
grep "$(date +%Y-%m-%d)" .learnings/ERRORS.md

# What's linked?
grep "See Also" .learnings/LEARNINGS.md | wc -l
```

---

## Promotion Checklist

Promote to permanent docs when:
- ☑ Status is `resolved` (proven to work)
- ☑ Priority is medium or higher
- ☑ Pattern recurs (seen 3+ times, or "See Also" has multiple links)
- ☑ Broadly applicable (not one-off)

**Promote to:**
- **SOUL.md** — Behavioral patterns, principles
- **AGENTS.md** — Workflows, agent behavior
- **TOOLS.md** — Tool gotchas, workarounds
- **SOP.md** — Standard procedures

---

## Status Definitions

- `pending` — Not yet done
- `in_progress` — Being worked on
- `resolved` — Fixed, proven working
- `promoted` — Moved to permanent docs
- `promoted_to_skill` — Became a reusable skill
- `wont_fix` — Decided not to address

---

## Area Tags (Use These)

- `orchestration` — Multi-agent coordination
- `research` — Finding information
- `coding` — Writing code
- `debugging` — Fixing errors
- `automation` — Workflows, automation
- `memory_management` — Memory system
- `client_interaction` — Working with Michael

---

## The Loop

```
Work → Error/Insight → Log → Review → Promote → System Improves
```

Keep logging. Mamba reviews periodically. System gets smarter.

---

## Need Help?

See full docs: `SELF-IMPROVEMENT.md`
