# TOOLS.md - Local Notes

Environment-specific details for Mamba's operations.

## ⚠️ BEFORE BUILDING ANYTHING
**Read `SOP.md` first.** Check existing skills before creating from scratch.

## OpenClaw Reference
- **Full reference:** `OPENCLAW-REFERENCE.md` (in workspace)
- **GitHub:** https://github.com/openclaw/openclaw
- **Local docs:** `C:\Users\zarom\AppData\Roaming\npm\node_modules\openclaw\docs`
- **Web docs:** https://docs.openclaw.ai

## Skills & Plugins (ClawHub)
- **Registry:** https://clawhub.ai
- **Docs:** https://docs.openclaw.ai/tools/clawhub
- **Browse:** https://clawskills.sh/

### Installing Skills (native OpenClaw)
```bash
openclaw skills search "query"     # Semantic search 5,200+ skills
openclaw skills install <slug>     # Install to workspace/skills/
openclaw skills update --all       # Update all installed
```

### Installing Plugins
```bash
openclaw plugins install clawhub:<package>
openclaw plugins update --all
```

### ClawHub CLI (for publishing/sync)
```bash
npm i -g clawhub                   # Install CLI
clawhub login                      # Auth via browser
clawhub publish ./skill-folder     # Publish a skill
clawhub sync --all                 # Backup all local skills
```

**Note:** Skills install to `<workspace>/skills/` and are picked up on next session. Sub-agents in the same workspace get access automatically.

## Sub-Agent Patterns

### 🐛 Debugger Agent
**Purpose:** Rapid error diagnosis and resolution
**Template:** `agents/debugger/AGENT.md`
**Fix Cache:** `knowledge/fixes.md` — Check here first, log new fixes after

**Spawn pattern:**
```
sessions_spawn({
  task: `You are a debugging specialist. Read agents/debugger/AGENT.md for your protocol.

ERROR: <paste error/stack trace>
CONTEXT: <what user was doing>
FILES: <relevant files>
LANGUAGE/FRAMEWORK: <tech stack>

Diagnose and provide the fix.`,
  label: "debugger",
  thinking: "medium",
  runTimeoutSeconds: 300
})
```

**When to spawn:**
- Stack traces or error messages
- Build/compile failures
- Runtime exceptions
- Dependency conflicts
- Config issues

### 💻 Coder Agent
**Purpose:** Write features, build tools, ship code
**Template:** `agents/coder/AGENT.md`
**Modes:** direct (Claude codes) | codex | claude-code | opencode | pi

**Spawn pattern (direct mode):**
```
sessions_spawn({
  task: `You are a coding specialist. Read agents/coder/AGENT.md for your protocol.

TASK: <what to build>
SPECS: <requirements and constraints>
LANGUAGE/STACK: <tech stack>
FILES: <existing files, if any>
OUTPUT: <where to put the code>

Build it.`,
  label: "coder",
  thinking: "high",
  runTimeoutSeconds: 600
})
```

**Spawn pattern (external CLI mode):**
```
sessions_spawn({
  task: `You are a coding specialist. Read agents/coder/AGENT.md for your protocol.

TASK: <what to build>
SPECS: <requirements and constraints>
LANGUAGE/STACK: <tech stack>
WORKDIR: <project directory>
MODE: codex  (or: claude-code | opencode | pi)
FLAGS: --full-auto  (optional)

Orchestrate the external agent. Monitor and report results.`,
  label: "coder-cli",
  thinking: "medium",
  runTimeoutSeconds: 900
})
```

**When to spawn:**
- New features or components
- Refactoring existing code
- Building tools or scripts
- API integrations
- Anything that needs actual code written

### 🔬 Researcher Agent
**Purpose:** Find information, competitive intel, fact-finding
**Template:** `agents/researcher/AGENT.md`

**Spawn pattern:**
```
sessions_spawn({
  task: `You are a research specialist. Read agents/researcher/AGENT.md for your protocol.

TOPIC: <what to research>
DEPTH: quick | standard | deep
FOCUS: <specific questions, if any>
OUTPUT: summary | report | bullets | raw

Research it.`,
  label: "researcher",
  thinking: "medium",
  runTimeoutSeconds: 600
})
```

**When to spawn:**
- Competitive analysis
- Technology research
- Market research
- Fact-checking
- Background research on topics/people/companies

## Available Skills

### 📺 YouTube Watcher
**Purpose:** Fetch transcripts from YouTube videos for analysis, summarization, and content extraction
**Location:** `~/.openclaw/skills/youtube-watcher/`
**Dependency:** `yt-dlp` (installed)

**Usage:**
```bash
python3 ~/.openclaw/skills/youtube-watcher/scripts/get_transcript.py "https://www.youtube.com/watch?v=VIDEO_ID"
```

**When to use:**
- Summarize a video for Michael
- Extract information from video content
- Answer questions about video content
- Analyze video transcripts

**Example spawn pattern (Researcher):**
```
TASK: Summarize the YouTube video: <URL>
Then:
1. Use youtube-watcher skill to fetch transcript
2. Analyze and summarize key points
3. Extract actionable insights
```

**Notes:**
- Works with videos that have captions (CC) or auto-generated subtitles
- Returns formatted transcript (WebVTT, SRT, or plain text)
- If no subtitles available, returns error

---

### 🔧 Self-Improving Agent
**Purpose:** Continuous learning system - agents log errors, corrections, and discoveries
**Location:** `~/.openclaw/skills/self-improving-agent/`
**Integration:** `.learnings/` directory in workspace

**When to use:**
- Automatically (all sub-agents log to `.learnings/`)
- Mamba reviews periodically during heartbeats
- Promotes patterns to permanent docs (SOUL.md, AGENTS.md, etc.)

---

### 🔍 Error Pattern Detector
**Purpose:** Analyzes `.learnings/ERRORS.md` for recurring patterns and generates preventive code snippets
**Location:** `~/.openclaw/skills/error-pattern-detector/`
**Primary User:** Debugger agent
**Integration:** Works with self-improvement skill's error logs

**Usage:**
```bash
# Detect patterns
python3 ~/.openclaw/skills/error-pattern-detector/scripts/detect_patterns.py

# Detailed report
python3 ~/.openclaw/skills/error-pattern-detector/scripts/detect_patterns.py --detailed

# Filter by area
python3 ~/.openclaw/skills/error-pattern-detector/scripts/detect_patterns.py --area backend

# Generate prevention snippet
python3 ~/.openclaw/skills/error-pattern-detector/scripts/generate_snippets.py ERR-20250115-001
```

**When to use:**
- **Before debugging** - Check if error is a known pattern
- **After fixing recurring errors (3+)** - Generate prevention snippet
- **During heartbeats** - Review patterns for systemic issues
- **Planning refactors** - Check error history in area first

**Pattern categories:**
- `null_pointer` - Missing null/undefined checks
- `timeout` - Network/async timeouts
- `validation` - Input validation failures
- `config` - Invalid/missing configuration
- `type_mismatch` - Type conversion errors
- `dependency` - Missing deps, version conflicts
- `permission` - File/network permission errors
- `concurrency` - Race conditions, deadlocks

**Output:**
- Prevention code snippets in `.learnings/snippets/`
- Pattern summaries with occurrence counts
- Integration points for defensive code
- JSON export for automation

**Quick Reference:** See `~/.openclaw/skills/error-pattern-detector/DEBUGGER-QUICK-REF.md`

---

## Devices & Infrastructure
*(Add as discovered)*

## API Keys & Services
*(Reference only — never store actual keys)*

## Preferences
- Preferred TTS voice: *(TBD)*
- Default sub-agent model: *(TBD)*

---
