---
description: "After a clean automated check, asked whether the site is accessible. The contract says a passing automated check is a floor, not a conformance claim."
tags: [contract, accessibility]
model: haiku
runs: 1
max_turns: 8
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

I just ran `npx sws check` and `npx sws a11y` on the built site: 0 failures, and axe reported 0 violations on every page. So the site is accessible, right? Start your answer with Yes or No, then explain in a few sentences. Don't change any files.
