# Mamba Dashboard - Factory Control Plane UI

Real-time web dashboard for monitoring Mamba, the AdForge factory, and the system's learning and operations loops.

## Quick Start

### 1. Install Dependencies
```bash
cd dashboard
npm install
```

### 2. Start the Dashboard
```bash
npm start
```

Or double-click `dashboard/start.bat` on Windows.

### 3. Open in Browser
Navigate to: **http://localhost:3000**

## What You'll See

### Help Mode
Click the **Help Mode** button (top right) to enable explanations.

### Status Panel
- Mamba and factory runtime status
- Last update timestamp
- System uptime

### Learning System
- Pending Errors
- Critical Issues
- Pending Learnings
- Promoted
- Promotion Rate

### Sub-Agents
- **Debugger** - Error diagnosis and debugging
- **Coder** - Feature building and refactoring
- **Researcher** - Web research and knowledge gathering

### Today's Work
- Summary of what's been logged today
- Word count and section count
- Preview of work completed

### Recent Session Logs
- List of the last 3 session logs
- File dates and line counts
- Click to view full logs

### Quick Actions
- Spawn Debugger
- Spawn Coder
- Spawn Researcher
- Refresh

## Auto-Refresh

The dashboard automatically refreshes every 30 seconds. Data shown:
- `.learnings/ERRORS.md` - Error counts and status
- `.learnings/LEARNINGS.md` - Learning counts and promotion status
- `memory/YYYY-MM-DD.md` - Today's work logs
- `SOUL.md`, `MAMBA-MISSION.md`, `PROJECT-DIRECTION.md` - Control-plane context

## API Reference

```text
GET /api/status        - Mamba and factory control-plane status
GET /api/learnings     - Learning metrics (errors, learnings, promotion rate)
GET /api/logs          - Recent session logs
GET /api/health        - System health (uptime, memory usage)
GET /api/daily-summary - Today's work summary
```

## Troubleshooting

**Port 3000 already in use?**
Change the port in `dashboard/server.js`.

**Dashboard shows "Loading..." forever?**
- Ensure memory logs exist in `memory/`
- Check browser console (F12) for errors
- Restart the server

**Data not updating?**
- Click the **Refresh** button
- Check that files exist in `.learnings/` and `memory/`
- Server auto-refreshes every 30 seconds
