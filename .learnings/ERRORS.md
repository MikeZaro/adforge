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
