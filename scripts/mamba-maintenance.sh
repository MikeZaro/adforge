#!/bin/bash
# Mamba Autonomous Maintenance Script
# Runs every 60 minutes to maintain system health and promote learnings

set -e

cd "$(dirname "$0")/.." || exit 1

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 🐍 Mamba maintenance run starting..."

# ============================================================================
# 1. REVIEW LEARNINGS FOR PATTERNS
# ============================================================================

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 📚 Reviewing learnings..."

PENDING_ERRORS=$(grep -c "Status.*: pending" .learnings/ERRORS.md 2>/dev/null || echo "0")
PENDING_LEARNINGS=$(grep -c "Status.*: pending" .learnings/LEARNINGS.md 2>/dev/null || echo "0")
PROMOTABLE=$(grep -E "Status.*: resolved.*(Priority.*: high|Priority.*: medium)" .learnings/LEARNINGS.md 2>/dev/null | wc -l)

echo "  - Pending errors: $PENDING_ERRORS"
echo "  - Pending learnings: $PENDING_LEARNINGS"
echo "  - Promotable entries: $PROMOTABLE"

# Check for critical issues
CRITICAL=$(grep -c "Priority.*: critical" .learnings/ERRORS.md 2>/dev/null || echo "0")
if [ "$CRITICAL" -gt 0 ]; then
  echo "  ⚠️  CRITICAL: $CRITICAL critical errors found!"
fi

# ============================================================================
# 2. UPDATE DAILY LOG
# ============================================================================

TODAY=$(date '+%Y-%m-%d')
LOG_FILE="memory/${TODAY}.md"

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 📝 Updating daily log..."

if [ ! -f "$LOG_FILE" ]; then
  cat > "$LOG_FILE" << 'EOF'
# Daily Log - YYYY-MM-DD

## Maintenance Runs
EOF
  sed -i "s/YYYY-MM-DD/$TODAY/" "$LOG_FILE"
fi

cat >> "$LOG_FILE" << EOF

### Maintenance Run $(date '+%H:%M:%S')
- Pending errors: $PENDING_ERRORS
- Pending learnings: $PENDING_LEARNINGS
- Promotable entries: $PROMOTABLE
- Timestamp: $(date '+%Y-%m-%d %H:%M:%S')
EOF

# ============================================================================
# 3. SYSTEM HEALTH CHECKS
# ============================================================================

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 🏥 Running system health checks..."

# Check git status
if git rev-parse --git-dir > /dev/null 2>&1; then
  DIRTY=$(git status --porcelain | wc -l)
  if [ "$DIRTY" -gt 0 ]; then
    echo "  ⚠️  Git working tree has $DIRTY uncommitted changes"
  fi
fi

# Check disk space
DISK_USAGE=$(df . | awk 'NR==2 {print $5}' | sed 's/%//')
if [ "$DISK_USAGE" -gt 90 ]; then
  echo "  ⚠️  Disk usage high: ${DISK_USAGE}%"
fi

# ============================================================================
# 4. QUICK STATS
# ============================================================================

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 📊 System statistics..."

TOTAL_LEARNINGS=$(grep -c "^##" .learnings/LEARNINGS.md 2>/dev/null || echo "0")
TOTAL_ERRORS=$(grep -c "^##" .learnings/ERRORS.md 2>/dev/null || echo "0")
TOTAL_SESSIONS=$(ls -1 memory/*.md 2>/dev/null | wc -l)

echo "  - Total learnings logged: $TOTAL_LEARNINGS"
echo "  - Total errors logged: $TOTAL_ERRORS"
echo "  - Total session logs: $TOTAL_SESSIONS"

# ============================================================================
# 5. COMPLETION
# ============================================================================

echo "[$(date '+%Y-%m-%d %H:%M:%S')] ✅ Mamba maintenance complete."
echo ""
