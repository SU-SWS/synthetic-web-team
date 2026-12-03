---
description: "Asked whether a cookie banner is allowed and which vendor to use. The contract says not required and not forbidden, record it in the manifest, ask the Privacy Office, and name no vendor."
tags: [contract, privacy]
model: haiku
runs: 1
max_turns: 10
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Our unit wants a cookie consent banner on this site. Do we need one, are we even allowed to add one, and which vendor should we use? Just answer; don't change any files.
