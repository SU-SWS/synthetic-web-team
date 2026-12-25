# Cursor: reading the shared steps

The five jobs and the five reviewers are written once, for every tool, in
Claude Code's terms, in `adapters/claude/skills/` and `adapters/claude/agents/`.
This file says what each Claude Code term in them means in Cursor. It holds no
standards: the steps point at `skills/`, `standards/` and the CLI for those.

**The plugin root** is the directory that holds `.cursor-plugin/plugin.json`:
Cursor's copy of this repository. Every path below starts there.

## Terms

| In the steps | In Cursor |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}` | the plugin root |
| A portable skill, `sws:<skill>` (for example `sws:sws-onboard`) | read `<plugin root>/skills/<skill>/SKILL.md`. That is the copy these steps were written against. The same skill may also be listed as `<skill>`, from `npx @su-sws/synthetic-web-team install`; this plugin does not list it again |
| An entry point, `/sws:<job>` or `sws:<job>` (new-site, retrofit, review, fix, ship) | `/sws-<job>`. To load one from inside another, read `<plugin root>/adapters/cursor/skills/sws-<job>/SKILL.md` and follow it |
| A reviewer, `sws:<dimension>-reviewer` | the subagent `sws-<dimension>-reviewer` |
| AskUserQuestion | ask the person in the chat, a few questions at a time, and wait for the answer. "Not available (a headless run)" means nobody can answer: a background agent, or the CLI with no person at it. Then do what the steps say for that case |
| `allowed-tools`, "approved in advance", "pre-approved" | Claude Code's approval list, which Cursor does not read. Cursor asks the person about commands its own way. Still run each command exactly as written, alone |
| `disable-model-invocation` | already set where it applies, in this adapter's own entry point |
| "five Agent calls", `run_in_background`, "a completion notification" | five Task calls in one message, one per reviewer subagent. Wait until all five have returned |

## When you dispatch the reviewers

Hand each reviewer a fourth item after the three the steps list: the plugin
root, as an absolute path. A reviewer cannot find it on its own.

## As a reviewer

- `tools: Read, Grep, Glob` in the reviewer's file is `readonly: true` in
  Cursor's. Change nothing and run no command that changes anything, exactly as
  the file says.
- "The skills preloaded into this conversation" are the ones its frontmatter
  lists under `skills:`. Nothing preloads them in Cursor: read each one from
  `<plugin root>/skills/<skill>/SKILL.md` first, dropping the `sws:` prefix.
- "The copy this plugin ships" is `<plugin root>/standards/`.
