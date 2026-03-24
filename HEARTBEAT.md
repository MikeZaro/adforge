# HEARTBEAT.md - Periodic System Checks

Mamba's autonomous maintenance checklist. Runs every 60 minutes via cron.

## Mamba Health Check (Every heartbeat)

**CRITICAL: Ensure Mamba is running**

If Mamba is not responding or has crashed:

```bash
# Check if mamba-background session exists
openclaw sessions list | grep mamba-background

# If NOT running, spawn Mamba:
openclaw agent \
  --message "You are Mamba. Read SOUL.md, MAMBA-MISSION.md, AGENTS.md. Run forever. Go." \
  --session-id "mamba-background" \
  --thinking high \
  --timeout 86400 \
  --local
```

**If Mamba is running:** Good. No action needed. Continue below.

---

## Learning Review (Every 2-3 days)

When triggered, review the self-improvement system:

1. **Check `.learnings/ERRORS.md`**
   - How many pending items? (`grep -c "Status.*: pending"`)
   - Any critical or high priority errors? (`grep "Priority.*: critical\|high"`)
   - Recurring patterns? (Check `Recurrence-Count` field)

2. **Check `.learnings/LEARNINGS.md`**
   - Any entries ready for promotion? (Status: resolved, Priority: medium+)
   - Spot patterns for system-level improvement
   - Link related entries with "See Also"

3. **Promote valuable learnings** to permanent docs:
   - SOUL.md (behavioral patterns)
   - AGENTS.md (workflow improvements)
   - TOOLS.md (tool gotchas)

4. **Update MEMORY.md**
   - Record meta-learnings ("We keep hitting X problem")
   - Track system evolution

5. **Clean up**
   - Mark resolved items
   - Remove duplicates
   - Archive old entries if needed

## Sub-Agent Check (Weekly)

- Are all sub-agents logging learnings?
- Any critical errors from them?
- Should any learnings be promoted to SOUL.md/AGENTS.md?

## System Health Check (Weekly)

```bash
# Are we logging?
grep -c "Status.*: pending" .learnings/*.md

# Are we promoting?
grep -c "Status.*: promoted" .learnings/*.md

# Promotion rate = promoted / total
# Healthy: 20-30% (not too much, not too little)
```

---

# Example tasks:
# - Learning review
# - Check on active sub-agents
# - Review inbox for urgent items
# - Calendar check for upcoming events
