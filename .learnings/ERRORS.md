# Errors

Command failures, exceptions, and unexpected behavior encountered by Mamba and sub-agents.

**Statuses**: pending | in_progress | resolved | wont_fix | promoted

---

## Error Entry Format

```markdown
## [ERR-YYYYMMDD-XXX] skill_or_command_name

**Logged**: ISO-8601 timestamp
**Priority**: high
**Status**: pending
**Area**: orchestration | research | coding | debugging | memory_management | automation | client_interaction
**Agent**: Mamba | Debugger | Coder | Researcher | [sub-agent-name]

### Summary
Brief description of what failed

### Error
```
Actual error message or output
```

### Context
- Command/operation attempted
- Input or parameters used
- Environment details if relevant
- Agent state if relevant

### Suggested Fix
If identifiable, what might resolve this

### Metadata
- Reproducible: yes | no | unknown
- Related Files: path/to/file.ext
- See Also: ERR-20250115-001 (if recurring)
- Recurrence-Count: 1 (if recurring pattern)
```

---

## [ERR-20260324-001] spawn-market-research.js

**Logged**: 2026-03-24T17:33:00-04:00
**Priority**: medium
**Status**: pending
**Area**: automation
**Agent**: Mamba

### Summary
spawn-market-research.js tries to call `sessions_spawn()` as a Node.js function, but it's an OpenClaw tool, not a JS API.

### Error
```
ReferenceError: sessions_spawn is not defined
    at Object.<anonymous> (scripts/spawn-market-research.js:6:1)
```

### Context
- HEARTBEAT.md instructs: `node scripts/spawn-market-research.js`
- Script written assuming sessions_spawn is a global function
- Actually, sessions_spawn is a tool callable only from within an OpenClaw agent session

### Suggested Fix
Option A: Delete the script — Mamba should just call `sessions_spawn` directly during heartbeat
Option B: Rewrite as CLI using `openclaw sessions spawn` command (if it exists)
Option C: Create a simple OpenClaw skill that auto-spawns the researcher

Recommend Option A — the script is unnecessary. Mamba already has the logic inline.

### Metadata
- Reproducible: yes
- Related Files: scripts/spawn-market-research.js, HEARTBEAT.md
- Recurrence-Count: 1

---

## [ERR-20260324-002] better-sqlite3-prepared-statements

**Logged**: 2026-03-24T22:50:00-04:00
**Priority**: high
**Status**: resolved
**Area**: coding
**Agent**: Debugger

### Summary
SQLite prepared statements created before database schema exists, causing "no such table" error on startup.

### Error
```
SqliteError: no such table: invoices
    at Database.prepare (node_modules/better-sqlite3/lib/methods/wrappers.js:5:21)
    at Object.<anonymous> (src/models/db.js:81:14)
```

### Context
- MVP build for PaymentHound invoice tracker
- better-sqlite3 prepared statements defined at module scope
- `initializeSchema()` called in index.js AFTER modules were imported
- Module import triggered statement creation before tables existed

### Fix Applied
Moved prepared statement creation inside `initializeSchema()` function. Added lazy getters for exports so statements are only accessed after initialization.

### Metadata
- Reproducible: yes
- Related Files: builds/2026-03-24-paymenthound-automated-invoice-follow-up/src/models/db.js
- Recurrence-Count: 1
- See Also: ERR-20260324-003

---

## [ERR-20260324-003] module-import-order-dependency

**Logged**: 2026-03-24T22:51:00-04:00
**Priority**: high
**Status**: resolved
**Area**: coding
**Agent**: Debugger

### Summary
Service modules destructuring database exports at import time, triggering lazy getters before initialization.

### Error
```
Error: Database not initialized. Call initializeSchema() first.
    at getEmailLogStatements (src/models/db.js:165:11)
    at Object.<anonymous> (src/services/emailService.js:9:9)
```

### Context
- After fixing ERR-20260324-002, services still failed
- Pattern: `const { emailLogStatements } = require('../models/db')`
- Destructuring triggers getter evaluation at require time
- Database still not initialized at that point

### Fix Applied
Changed all service/route files to import full module (`const db = require('../models/db')`) and access statements inside functions (`db.emailLogStatements.create.run(...)`).

### Metadata
- Reproducible: yes
- Related Files: 
  - builds/2026-03-24-paymenthound-automated-invoice-follow-up/src/services/emailService.js
  - builds/2026-03-24-paymenthound-automated-invoice-follow-up/src/services/invoiceService.js
  - builds/2026-03-24-paymenthound-automated-invoice-follow-up/src/routes/api.js
- Recurrence-Count: 1
- See Also: ERR-20260324-002

---

## [ERR-20260324-004] missing-frontend-files

**Logged**: 2026-03-24T22:48:00-04:00
**Priority**: high
**Status**: resolved
**Area**: coding
**Agent**: Debugger

### Summary
Coder agent did not create frontend files (public/ directory) despite spec requiring them.

### Error
```
ENOENT: no such file or directory, access 'public/index.html'
```

### Context
- MVP spec clearly defined public/index.html, public/style.css, public/app.js
- Coder agent created backend but skipped frontend entirely
- Server was configured to serve static files from public/

### Fix Applied
Created complete frontend:
- public/index.html — Dashboard with invoice forms and lists
- public/style.css — Modern CSS styling
- public/app.js — Frontend JavaScript for API calls and UI updates

### Metadata
- Reproducible: yes (if Coder agent doesn't create frontend)
- Related Files: builds/2026-03-24-paymenthound-automated-invoice-follow-up/public/
- Recurrence-Count: 1

### Lesson Learned
When spec includes frontend files in structure, verify they exist before testing. Consider adding a checklist step to Coder agent protocol.
