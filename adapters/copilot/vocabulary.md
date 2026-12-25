# GitHub Copilot: reading the shared steps

The five jobs and the five reviewers are written once, for every tool, in
Claude Code's terms, in `adapters/claude/skills/` and `adapters/claude/agents/`.
This file says what each Claude Code term in them means in GitHub Copilot, in
the Copilot CLI and in VS Code. It holds no standards: the steps point at
`skills/`, `standards/` and the CLI for those.

**The plugin root** is the directory that holds `.plugin/plugin.json`:
Copilot's copy of this repository. Every path below starts there.

## Terms

| In the steps | In Copilot |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}` | the plugin root |
| A portable skill, `sws:<skill>` (for example `sws:sws-onboard`) | read `<plugin root>/skills/<skill>/SKILL.md`. That is the copy these steps were written against. The same skill may be listed as `<skill>` or `sws:<skill>`, from this plugin or from `npx @su-sws/synthetic-web-team install` |
| An entry point, `/sws:<job>` or `sws:<job>` (new-site, retrofit, review, fix, ship) | `/sws-<job>` in the CLI, `/sws:sws-<job>` in VS Code. To load one from inside another, read `<plugin root>/adapters/copilot/skills/sws-<job>/SKILL.md` and follow it |
| A reviewer, `sws:<dimension>-reviewer` | the agent `sws-<dimension>-reviewer` |
| AskUserQuestion | ask the person, with the ask-user tool where the session has one or in the chat otherwise, a few questions at a time, and wait for the answer. "Not available (a headless run)" means nobody can answer, as with `copilot -p` or the cloud agent. Then do what the steps say for that case |
| `allowed-tools`, "approved in advance", "pre-approved" | Claude Code's approval list, which Copilot does not read. Copilot asks about commands its own way. Still run each command exactly as written, alone |
| `disable-model-invocation` | already set where it applies, in this adapter's own entry point |
| "five Agent calls", `run_in_background`, "a completion notification" | five subagent calls in one turn, one per reviewer agent: the `task` tool, or `runSubagent` where that is the tool. A plan that runs fewer at once queues the rest. Wait until all five have returned |

## When you dispatch the reviewers

Hand each reviewer a fourth item after the three the steps list: the plugin
root, as an absolute path. A reviewer cannot find it on its own.

## As a reviewer

- `tools: Read, Grep, Glob` in the reviewer's file is `tools: [read, search]`
  in Copilot's. Change nothing, exactly as the file says.
- "The skills preloaded into this conversation" are the ones its frontmatter
  lists under `skills:`. Nothing preloads them here: read each one from
  `<plugin root>/skills/<skill>/SKILL.md` first, dropping the `sws:` prefix.
- "The copy this plugin ships" is `<plugin root>/standards/`.
