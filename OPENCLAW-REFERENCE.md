# OpenClaw Reference — Mamba's Codebase

## Source
- **GitHub:** https://github.com/openclaw/openclaw
- **Docs (web):** https://docs.openclaw.ai
- **Docs (local):** C:\Users\zarom\AppData\Roaming\npm\node_modules\openclaw\docs
- **DeepWiki:** https://deepwiki.com/openclaw/openclaw
- **Discord:** https://discord.gg/clawd

---

## Local Docs Structure

```
docs/
├── concepts/           # Core architecture
│   ├── agent.md           # Agent runtime
│   ├── session.md         # Session model
│   ├── multi-agent.md     # Multi-agent routing
│   ├── memory.md          # Memory system
│   ├── models.md          # Model config
│   └── architecture.md    # System design
│
├── tools/              # Tool documentation
│   ├── subagents.md       # Sub-agent spawning ⭐
│   ├── browser.md         # Browser control
│   ├── exec.md            # Shell execution
│   ├── skills.md          # Skills platform
│   └── slash-commands.md  # /commands
│
├── channels/           # Messaging platforms
│   ├── whatsapp.md
│   ├── telegram.md
│   ├── discord.md
│   ├── slack.md
│   ├── signal.md
│   └── ... (20+ channels)
│
├── automation/         # Scheduling & triggers
│   ├── cron-jobs.md
│   └── webhook.md
│
├── gateway/            # Control plane
│   ├── security.md
│   ├── configuration.md
│   └── remote.md
│
├── nodes/              # Companion devices
│   ├── voicewake.md
│   ├── talk.md
│   └── location-command.md
│
└── platforms/          # macOS/iOS/Android
    ├── macos.md
    ├── ios.md
    └── android.md
```

---

## My Core Capabilities

### Sub-Agents (`sessions_spawn`)
```
task (required)     — Mission brief
model               — Override model (e.g., cheaper for grunt work)
thinking            — off/low/medium/high
runTimeoutSeconds   — Kill switch
cleanup             — keep/delete after announce
label               — Human-readable name
```

### Tools Available
| Tool | Purpose |
|------|---------|
| `exec` | Shell commands |
| `read/write/edit` | File operations |
| `browser` | Web automation (CDP) |
| `web_search` | Brave search |
| `web_fetch` | Fetch & extract URLs |
| `cron` | Scheduled tasks |
| `canvas` | Visual workspace |
| `nodes` | Device control |
| `message` | Cross-channel messaging |
| `sessions_spawn` | Sub-agent creation |
| `sessions_list` | Track sessions |
| `sessions_history` | Read transcripts |
| `memory_search` | Search memory files |

### Slash Commands
- `/subagents list|stop|log|info|send` — Manage sub-agents
- `/status` — Session status
- `/stop` — Stop current run
- `/new` or `/reset` — New session
- `/reasoning` — Toggle reasoning mode

---

## Key Docs to Read

| Topic | File |
|-------|------|
| Sub-agent spawning | `docs/tools/subagents.md` |
| Multi-agent setup | `docs/concepts/multi-agent.md` |
| Session model | `docs/concepts/session.md` |
| Browser control | `docs/tools/browser.md` |
| Cron & scheduling | `docs/automation/cron-jobs.md` |
| Skills platform | `docs/tools/skills.md` |
| Security | `docs/gateway/security.md` |

---

*Last updated: 2026-03-23*
