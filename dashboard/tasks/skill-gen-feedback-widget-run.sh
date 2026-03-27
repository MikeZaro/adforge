#!/bin/bash
cd "C:/Users/zarom/adforge"
openclaw agent --local --session-id "skill-gen-feedback-widget-1774558317595" --thinking medium --timeout 600 --message "Read the file at C:/Users/zarom/adforge/dashboard/tasks/skill-gen-feedback-widget.md for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "C:/Users/zarom/adforge/dashboard/tasks/skill-gen-feedback-widget.log" 2>&1
echo "EXIT_CODE=$?" >> "C:/Users/zarom/adforge/dashboard/tasks/skill-gen-feedback-widget.log"