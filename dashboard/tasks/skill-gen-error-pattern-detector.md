You are the Skill Generator. Create a new OpenClaw skill.

## SKILL TO CREATE:
- **Name:** error-pattern-detector
- **Description:** Analyzes .learnings/ERRORS.md for recurring patterns across products and generates preventive code snippets that agents can reuse.
- **For agent:** debugger

## REFERENCE (read this first for format):
Read ~/.openclaw/skills/self-improving-agent/SKILL.md to understand the skill format.

## YOUR TASK:
1. Create directory: ~/.openclaw/skills/error-pattern-detector/
2. Write SKILL.md with: name, description, detailed protocol, usage examples
3. If the skill needs helper scripts, create them in scripts/
4. The skill should be immediately usable by the debugger agent

Keep it focused. One capability per skill. Follow existing skill format.
Go.

## AVAILABLE SKILLS
These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.

- **feedback-widget**: Embeddable feedback widget for deployed products. Collects user feedback, stores locally, pipes into the iterate improvement loop. Use when: (1) Build → Read: C:/Users/zarom/.openclaw/skills/feedback-widget/SKILL.md
- **product-hunt-launcher**: Prepares Product Hunt launch materials: tagline, description, maker comment, first-day promotion plan, timing recommendations. Use when planning a PH  → Read: C:/Users/zarom/.openclaw/skills/product-hunt-launcher/SKILL.md
- **self-improving-agent**: Captures learnings, errors, and corrections to enable continuous improvement. Use when: (1) A command or operation fails unexpectedly, (2) User correc → Read: C:/Users/zarom/.openclaw/skills/self-improving-agent/SKILL.md
- **youtube-watcher**: Fetch and read transcripts from YouTube videos. Use when you need to summarize a video, answer questions about its content, or extract information fro → Read: C:/Users/zarom/.openclaw/skills/youtube-watcher/SKILL.md
