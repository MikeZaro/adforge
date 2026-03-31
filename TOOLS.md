# TOOLS.md - Local Notes

Environment-specific details for operating Mamba and AdForge.

## Before Building Anything

Read `SOP.md` first.
Check existing skills before creating something from scratch.

## Orientation

- **Project intent:** `PROJECT-DIRECTION.md`
- **Docs classification:** `DOCS-STATUS.md`
- **Tooling reference:** `OPENCLAW-REFERENCE.md`

## OpenClaw Reference

- **Full reference:** `OPENCLAW-REFERENCE.md`
- **GitHub:** https://github.com/openclaw/openclaw
- **Local docs:** `C:\Users\zarom\AppData\Roaming\npm\node_modules\openclaw\docs`
- **Web docs:** https://docs.openclaw.ai

## Skills And Plugins

- **Registry:** https://clawhub.ai
- **Docs:** https://docs.openclaw.ai/tools/clawhub
- **Browse:** https://clawskills.sh/

### Installing Skills

```bash
openclaw skills search "query"
openclaw skills install <slug>
openclaw skills update --all
```

### Installing Plugins

```bash
openclaw plugins install clawhub:<package>
openclaw plugins update --all
```

### ClawHub CLI

```bash
npm i -g clawhub
clawhub login
clawhub publish ./skill-folder
clawhub sync --all
```

**Note:** Skills install to `<workspace>/skills/` and are picked up on the next session. Sub-agents in the same workspace get access automatically.

## Sub-Agent Patterns

### Debugger Agent

**Purpose:** Rapid error diagnosis and resolution
**Template:** `agents/debugger/AGENT.md`
**Fix Cache:** `knowledge/fixes.md`

**When to spawn:**
- stack traces or error messages
- build and compile failures
- runtime exceptions
- dependency conflicts
- config issues

### Coder Agent

**Purpose:** Write features, build tools, and ship code
**Template:** `agents/coder/AGENT.md`

**When to spawn:**
- new features or components
- refactoring existing code
- building tools or scripts
- API integrations
- anything that needs actual code written

### Researcher Agent

**Purpose:** Find information, competitive intel, and fact patterns
**Template:** `agents/researcher/AGENT.md`

**When to spawn:**
- competitive analysis
- technology research
- market research
- fact-checking
- background research on topics, people, or companies

## Available Skills

### YouTube Watcher

**Purpose:** Fetch transcripts from YouTube videos for analysis and summarization
**Location:** `~/.openclaw/skills/youtube-watcher/`
**Dependency:** `yt-dlp`

### Self-Improving Agent

**Purpose:** Continuous learning system for errors, corrections, and discoveries
**Location:** `~/.openclaw/skills/self-improving-agent/`
**Integration:** `.learnings/`

### Error Pattern Detector

**Purpose:** Analyze `.learnings/ERRORS.md` for recurring patterns and prevention opportunities
**Location:** `~/.openclaw/skills/error-pattern-detector/`
**Primary User:** Debugger agent

## Working Rule

Use this file for local tooling notes.
Do not let it become a second project-direction document.
