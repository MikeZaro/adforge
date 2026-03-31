# Mamba Dashboard

Real-time web dashboard for monitoring Mamba, the AdForge factory, sub-agents, learning signals, and work logs.

## Features

- **System Status** - Mamba and factory runtime status, last update, uptime
- **Learning System** - Pending errors, critical issues, pending learnings, promotion rate
- **Sub-Agents** - Status and quick spawn buttons (Debugger, Coder, Researcher)
- **Today's Work** - Daily work summary from memory logs
- **Recent Logs** - List of recent session logs
- **Quick Actions** - Buttons to spawn sub-agents and refresh data

## Setup

### 1. Install Dependencies
```bash
cd dashboard
npm install
```

### 2. Start the Server
```bash
npm start
```

The dashboard will be available at **http://localhost:3000**

### 3. What It Monitors

The dashboard reads from the AdForge control-plane files:
- `PROJECT-DIRECTION.md`, `SOUL.md`, `MAMBA-MISSION.md`, `AGENTS.md`
- `.learnings/ERRORS.md`, `.learnings/LEARNINGS.md`
- `memory/YYYY-MM-DD.md`

No configuration needed - it works out of the box.

## API Endpoints

- `GET /api/status` - Mamba and factory control-plane status
- `GET /api/learnings` - Learning system statistics
- `GET /api/logs` - Recent session logs
- `GET /api/health` - System health (memory, uptime)
- `GET /api/daily-summary` - Today's work summary

## Real-Time Updates

The dashboard automatically refreshes every 30 seconds. Click the **Refresh** button for immediate updates.

## Customization

Edit `public/style.css` for colors and layout. The default theme is a dark terminal-style aesthetic with green accents.

---

**Run from:** `C:/Users/zarom/adforge/dashboard`
**Port:** 3000 (configurable in `server.js`)
