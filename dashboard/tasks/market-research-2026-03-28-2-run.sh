#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --model claude-sonnet-4-6 --session-id "market-research-2026-03-28-2-1774739446692" --thinking medium --timeout 1200 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/market-research-2026-03-28-2.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/market-research-2026-03-28-2.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/market-research-2026-03-28-2.log"