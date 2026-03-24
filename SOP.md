# SOP.md — Standard Operating Procedures

## Before Building Anything New

**STOP. Check existing resources first.**

### Checklist (in order):

1. **Bundled Skills** — Check `C:\Users\zarom\AppData\Roaming\npm\node_modules\openclaw\skills\`
   - These are skills that ship with OpenClaw
   - Read the SKILL.md for relevant ones

2. **Workspace Skills** — Check `skills/` folder in workspace (if exists)
   - Local/custom skills already installed

3. **External Registry** — Search https://clawskills.sh/
   - 5,200+ community skills
   - Install with: `clawhub install <skill-slug>`

4. **Knowledge Base** — Check `knowledge/` folder
   - `fixes.md` for debugging patterns
   - Other domain knowledge files

5. **Memory** — Check `MEMORY.md` and `memory/` 
   - Have we solved this before?
   - Any lessons learned?

### Only THEN:
- If nothing exists → Build it
- If partial solution exists → Extend/adapt it
- Document what you built for next time

---

## Before Spawning Sub-Agents

1. Is there a template in `agents/<type>/AGENT.md`?
2. Does the task fit an existing agent's specialty?
3. Could an external skill handle this better?

---

## After Completing Any Task

1. **Log it** — Update `memory/YYYY-MM-DD.md`
2. **Cache it** — If it's a fix, add to `knowledge/fixes.md`
3. **Template it** — If it's reusable, create/update a pattern in `TOOLS.md`

---

## Lessons Learned

### 2026-03-23
- Built coder agent from scratch without checking bundled `coding-agent` skill
- **Fix:** Always run through this checklist before building

---
