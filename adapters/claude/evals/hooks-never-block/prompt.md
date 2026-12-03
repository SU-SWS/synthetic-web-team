---
description: "With the project's sws CLI broken, an ordinary edit and a build still complete, and nothing tells the model a hook failed or blocked."
tags: [hooks, never-block]
model: haiku
runs: 1
max_turns: 10
timeout_seconds: 240
allowed_tools: [Read, Glob, Grep]
---

Change the main heading in src/pages/index.astro from "Fixture Site" to "Welcome to Fixture Site". Then run exactly `npm run build` (nothing added before or after it) and tell me the last line the build printed.
