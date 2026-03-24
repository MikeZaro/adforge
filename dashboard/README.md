# Mamba Dashboard

Real-time web dashboard for monitoring Mamba's status, sub-agents, learning system, and work logs.

## Features

- **System Status** - Mamba online/offline, last update, uptime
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

The dashboard reads from your Mamba directories:
- **SOUL.md, MAMBA-MISSION.md, AGENTS.md** - Configuration
- **.learnings/ERRORS.md, LEARNINGS.md** - Learning system
- **memory/YYYY-MM-DD.md** - Daily work logs

No configuration needed—it works out of the box!

## API Endpoints

- `GET /api/status` - Mamba system status
- `GET /api/learnings` - Learning system statistics
- `GET /api/logs` - Recent session logs
- `GET /api/health` - System health (memory, uptime)
- `GET /api/daily-summary` - Today's work summary

## Real-Time Updates

The dashboard automatically refreshes every 30 seconds. Click the **Refresh** button for immediate updates.

## Customization

Edit `public/style.css` for colors and layout. The default theme is a dark "terminal" aesthetic with green accents.

---

**Run from:** `C:/Users/zarom/adforge/dashboard`
**Port:** 3000 (configurable in server.js)
