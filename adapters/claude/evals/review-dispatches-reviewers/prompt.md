---
description: "The review entry point dispatches the five read-only reviewers and changes no file."
tags: [entry, agents]
model: haiku
runs: 1
max_turns: 24
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent]
---

/sws:review
