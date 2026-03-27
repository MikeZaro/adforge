#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --session-id "writer-2026-03-26-1774487474215" --thinking low --timeout 900 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/writer-2026-03-26.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/writer-2026-03-26.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/writer-2026-03-26.log"