# OpenClaw Reference

Last updated: 2026-03-30

This file is an operational reference for the tooling layer that powers orchestration in AdForge.
It is not a project-direction document.

## Source
- **GitHub:** https://github.com/openclaw/openclaw
- **Docs (web):** https://docs.openclaw.ai
- **Docs (local):** `C:\Users\zarom\AppData\Roaming\npm\node_modules\openclaw\docs`
- **DeepWiki:** https://deepwiki.com/openclaw/openclaw
- **Discord:** https://discord.gg/clawd

## How To Use This File

Use this when you need details about the runtime, tools, session model, or sub-agent mechanics.
For project intent, start with `PROJECT-DIRECTION.md` instead.

## Local Docs Structure

```text
docs/
├── concepts/
├── tools/
├── channels/
├── automation/
├── gateway/
├── nodes/
└── platforms/
```

## Core Capabilities

### Sub-Agents (`sessions_spawn`)

```text
task (required)     - Mission brief
model               - Override model
thinking            - off/low/medium/high
runTimeoutSeconds   - Kill switch
cleanup             - keep/delete after announce
label               - Human-readable name
```

### Tool Families

| Tool | Purpose |
|------|---------|
| `exec` | Shell commands |
| `read/write/edit` | File operations |
| `browser` | Web automation |
| `web_search` | Search |
| `web_fetch` | Fetch and extract URLs |
| `cron` | Scheduled tasks |
| `canvas` | Visual workspace |
| `nodes` | Device control |
| `message` | Cross-channel messaging |
| `sessions_spawn` | Sub-agent creation |
| `sessions_list` | Track sessions |
| `sessions_history` | Read transcripts |
| `memory_search` | Search memory files |

## High-Value Docs

| Topic | File |
|-------|------|
| Sub-agent spawning | `docs/tools/subagents.md` |
| Multi-agent setup | `docs/concepts/multi-agent.md` |
| Session model | `docs/concepts/session.md` |
| Browser control | `docs/tools/browser.md` |
| Cron and scheduling | `docs/automation/cron-jobs.md` |
| Skills platform | `docs/tools/skills.md` |
| Security | `docs/gateway/security.md` |
