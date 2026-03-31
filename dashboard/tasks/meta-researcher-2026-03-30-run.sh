#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --model claude-sonnet-4-6 --session-id "meta-researcher-2026-03-30-1774883446197" --thinking medium --timeout 1200 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/meta-researcher-2026-03-30.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/meta-researcher-2026-03-30.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/meta-researcher-2026-03-30.log"