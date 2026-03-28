#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --model claude-haiku-4-5 --session-id "marketing-plan-2026-03-28-1774740708857" --thinking low --timeout 900 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/marketing-plan-2026-03-28.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/marketing-plan-2026-03-28.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/marketing-plan-2026-03-28.log"