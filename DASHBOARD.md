# Mamba Dashboard — Control Center UI

Real-time web dashboard for monitoring Mamba's status, learning system, sub-agents, and work.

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

### ❓ Help Mode
Click the **Help Mode** button (top right) to enable explanations. When active:
- All ℹ️ info icons pulse to show they're hoverable
- A help banner appears explaining how to use tooltips
- Hover over any ℹ️ to see what that metric means

### 📖 Quick Glossary
At the bottom of the page, click "Quick Glossary" to expand key term definitions:
- Learning System, Promotion, Sub-Agent, Session, Heartbeat, Pending vs Resolved

### Status Panel
- Mamba online/offline status (🟢 green = running)
- Last update timestamp
- System uptime
- **Hover ℹ️ for explanations**

### Learning System
- **Pending Errors** - Issues that need addressing
- **Critical Issues** - High-priority problems
- **Pending Learnings** - New insights to review
- **Promoted** - Learnings elevated to permanent docs
- **Promotion Rate** - How much of what we learn becomes doctrine (target: 20-30%)
- **Every metric has an ℹ️ icon** - Hover to learn what it means

### Sub-Agents
- **Debugger** 🐛 - Error diagnosis and debugging
- **Coder** 💻 - Feature building and refactoring
- **Researcher** 🔬 - Web research and knowledge gathering

Status: Shows whether idle or active (click buttons to spawn)

### Today's Work
- Summary of what's been logged today
- Word count and section count
- Preview of work completed

### Recent Session Logs
- List of the last 3 session logs
- File dates and line counts
- Click to view full logs

### Quick Actions
- **Spawn Debugger** - Launch error diagnosis agent
- **Spawn Coder** - Launch coding agent
- **Spawn Researcher** - Launch research agent
- **Refresh** - Immediate dashboard update

## Auto-Refresh

The dashboard automatically refreshes every 30 seconds. Data shown:
- `.learnings/ERRORS.md` - Error counts, status
- `.learnings/LEARNINGS.md` - Learning counts, promotion status
- `memory/YYYY-MM-DD.md` - Today's work logs
- `SOUL.md`, `MAMBA-MISSION.md` - Configuration

## Customization

Edit `dashboard/public/style.css` for:
- Colors (currently: dark with green accents)
- Layout and spacing
- Font sizes
- Animations

## API Reference

The backend exposes these endpoints:

```
GET /api/status        - Mamba system status
GET /api/learnings     - Learning metrics (errors, learnings, promotion rate)
GET /api/logs          - Recent session logs
GET /api/health        - System health (uptime, memory usage)
GET /api/daily-summary - Today's work summary
```

All endpoints return JSON data that the dashboard uses to update in real-time.

## Troubleshooting

**Port 3000 already in use?**
```bash
# Change port in dashboard/server.js, line: const PORT = 3000;
```

**Dashboard shows "Loading..." forever?**
- Ensure memory logs exist: `C:/Users/zarom/adforge/memory/YYYY-MM-DD.md`
- Check browser console (F12) for errors
- Restart the server

**Data not updating?**
- Click the **Refresh** button
- Check that files exist in `.learnings/` and `memory/`
- Server will auto-refresh every 30 seconds

---

**Dashboard Location:** `C:/Users/zarom/adforge/dashboard/`
**Access:** http://localhost:3000
**Default Port:** 3000
