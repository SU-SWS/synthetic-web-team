---
name: review
description: "Review an existing Stanford site without changing it. Runs the report once, then sends five independent read-only reviewers (accessibility, brand, compliance, discoverability, security) over the site in parallel and merges what they return into one report, with findings by severity, what could not be checked and why, and what only a person can confirm. Use when someone says \"review this site\", \"audit this\", \"where does this site stand\" or \"what is wrong before launch\". For a pull request diff use sws-code-review; to change anything use fix."
---

# Review, in Antigravity

This job is written once, for every tool, in Claude Code's terms. This file
only points at it.

1. The plugin root is the directory that holds `.antigravity-plugin/plugin.json`.
   This file is `<plugin root>/adapters/antigravity/skills/review/SKILL.md`.
2. Read `<plugin root>/adapters/antigravity/vocabulary.md`.
3. Read `<plugin root>/adapters/claude/skills/review/SKILL.md` and carry it
   out from its first heading, reading each Claude Code term the way the
   vocabulary says. Its frontmatter is Claude Code's and does not apply here.
