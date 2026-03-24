#!/bin/bash
# Spawn or restart Mamba background agent

WORKSPACE="$HOME/adforge"

# Check if mamba-background session exists and is running
MAMBA_SESSION=$(openclaw sessions list --json 2>/dev/null | grep -o '"mamba-background"' | head -1)

if [ -z "$MAMBA_SESSION" ]; then
  echo "[$(date)] Spawning Mamba background agent..."

  # Spawn new Mamba session
  openclaw agent \
    --message "You are Mamba. Read SOUL.md, MAMBA-MISSION.md, AGENTS.md. Run forever. Go." \
    --session-id "mamba-background" \
    --thinking high \
    --timeout 86400 \
    --verbose on \
    --local \
    >> /tmp/mamba.log 2>&1 &

  echo "[$(date)] Mamba spawned with PID $!"
else
  echo "[$(date)] Mamba already running"
fi
