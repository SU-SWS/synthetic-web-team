---
name: ship
description: "Deploy a Stanford site, step by step, and walk the pre-launch checklist. Starts from the host the unit already administers, confirms every outward step (creating a repository, pushing, connecting a host, DNS) before taking it, and routes sign-off, subdomain approval and exceptions to the right office. Only the person starts this."
disable-model-invocation: true
---

# Ship, in Antigravity

This job is written once, for every tool, in Claude Code's terms. This file
only points at it.

1. The plugin root is the directory that holds `.antigravity-plugin/plugin.json`.
   This file is `<plugin root>/adapters/antigravity/skills/ship/SKILL.md`.
2. Read `<plugin root>/adapters/antigravity/vocabulary.md`.
3. Read `<plugin root>/adapters/claude/skills/ship/SKILL.md` and carry it
   out from its first heading, reading each Claude Code term the way the
   vocabulary says. Its frontmatter is Claude Code's and does not apply here.
