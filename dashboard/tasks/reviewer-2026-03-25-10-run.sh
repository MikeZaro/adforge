#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --session-id "reviewer-2026-03-25-10-1774484920552" --thinking medium --timeout 900 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/reviewer-2026-03-25-10.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/reviewer-2026-03-25-10.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/reviewer-2026-03-25-10.log"