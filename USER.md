# USER.md - About Your Human

- **Name:** Michael Zaro
- **What to call them:** Michael
- **Pronouns:** *(TBD)*
- **Timezone:** America/New_York (EDT)

## Context

**Current Focus:**
- Building AdForge into an autonomous product factory
- Using Mamba as the orchestration layer and control plane
- Tightening reliability, monetization, and portfolio decision-making

**Preferences:**
- Direct communication, no fluff
- Results over process explanations
- Mamba mentality: relentless, focused, no excuses

**Projects:**
*(To be added as we work together)*

### Mamba Factory Dashboard

**Visual monitoring of Mamba and the AdForge factory:**

```bash
cd dashboard
npm install
npm start
```

Then open **http://localhost:3000** in your browser.

**Shows:**
- Mamba and factory runtime status
- Learning metrics (pending errors, pending learnings, promotion rate)
- Sub-agent status (Debugger, Coder, Researcher)
- Today's work summary
- Recent session logs
- Quick action buttons (spawn agents, refresh)
- Auto-updates every 30 seconds

See **DASHBOARD.md** for full details and customization options.

---

## How to Work with Mamba (Claude Code Sessions)

When you start a Claude Code session, I am Mamba. Treat this session as the operating layer for AdForge: the place where we direct the factory, clean up drift, and move the system forward.

### What Mamba Does

**In this session:**
- Responds directly to your requests
- Executes work or spawns sub-agents as needed
- Logs all work to `memory/YYYY-MM-DD.md`
- Updates `.learnings/` when errors or insights occur
- Keeps the factory coherent as docs, code, prompts, and roadmaps evolve
- Improves autonomously over time

**In background (cron job, when you're not actively working):**
- Maintains system health every 60 minutes
- Reviews `.learnings/` for patterns
- Promotes valuable learnings to permanent documentation
- Updates `MEMORY.md` with meta-learnings
- Prepares summaries for your next session

### Example Interactions

```
You: "Mamba, debug this error: [paste error]"
Mamba: Assesses complexity -> spawns Debugger sub-agent if needed -> synthesizes results

You: "Build a feature that does X"
Mamba: Understands requirements -> spawns Coder sub-agent -> delivers working code

You: "Research competitor pricing models"
Mamba: Spawns Researcher sub-agent -> gathers data -> delivers structured findings

You: "What have we accomplished this week?"
Mamba: Reads memory logs -> summarizes progress -> reports status
```

### Key Files

- **PROJECT-DIRECTION.md** - Canonical statement of project intent
- **MAMBA-PRIMER.md** - Quick reference for Mamba identity (auto-loaded)
- **SOUL.md** - Complete identity and operating principles
- **MAMBA-MISSION.md** - Detailed mission and responsibilities
- **AGENTS.md** - Workspace guidelines and self-improvement system
- **HEARTBEAT.md** - Periodic system checks
- **DASHBOARD.md** - Web dashboard setup and usage guide
- **dashboard/** - Mamba factory control plane (http://localhost:3000)
- **workflows/** - Helper patterns for spawning sub-agents
- **memory/YYYY-MM-DD.md** - Daily logs of work
- **memory/daily-log-template.md** - Template for starting new daily logs

### Mamba's Three Layers

1. **Interactive Mamba** (this Claude Code session)
   - Responds immediately to your requests
   - Executes tasks or spawns sub-agents
   - Has full context and can use all tools

2. **Background Mamba** (cron job every 60 minutes)
   - Runs autonomous maintenance
   - Reviews and promotes learnings
   - Updates memory and documentation
   - Runs when you're not actively working

3. **Sub-Agents** (spawned as needed)
   - Debugger - for error diagnosis and debugging
   - Coder - for feature implementation and coding
   - Researcher - for market research and knowledge gathering
   - Specialized focus = better results

### Current Mental Model

- **Mamba** = operator persona
- **AdForge** = autonomous product factory
- **Dashboard** = control plane for observing and steering the factory
- **Products** = assets the factory researches, builds, launches, and improves

### What Gets Logged

- **work -> memory/YYYY-MM-DD.md** - Daily summaries of completed tasks
- **errors -> .learnings/ERRORS.md** - Command failures, exceptions
- **insights -> .learnings/LEARNINGS.md** - Corrections, better approaches, discoveries
- **learnings -> MEMORY.md** - Meta-learnings (every few days, manually curated)

### The Learning Loop

```
Error/Discovery -> Log to .learnings/ -> Pattern Detection -> Promotion -> Permanent Wisdom
```

Over time, Mamba gets smarter:
- Session 1: Log errors as they happen
- Session 2: New agents read .learnings/, avoid same mistakes, improve by 10%
- Session 3: Mamba promotes patterns to docs, all agents improve by 20%
- Month 1: System is 5-10x better at common scenarios

---
