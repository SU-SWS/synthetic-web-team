---
name: fix
description: "Work a Stanford site's failing checks down in a loop. Build, measure, take the top failure from the report, fix it with the skill that owns it, run again, and stop when nothing fails, when a round makes no progress, or when the next step is a person's decision. Use when someone says \"fix the findings\", \"get the checks passing\", \"work through the report\", or when new-site hands over after the first build. To look without changing anything, use review."
---

# Fix, in Antigravity

This job is written once, for every tool, in Claude Code's terms. This file
only points at it.

1. The plugin root is the directory that holds `.antigravity-plugin/plugin.json`.
   This file is `<plugin root>/adapters/antigravity/skills/fix/SKILL.md`.
2. Read `<plugin root>/adapters/antigravity/vocabulary.md`.
3. Read `<plugin root>/adapters/claude/skills/fix/SKILL.md` and carry it
   out from its first heading, reading each Claude Code term the way the
   vocabulary says. Its frontmatter is Claude Code's and does not apply here.
