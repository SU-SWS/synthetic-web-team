# Codex: reading the shared steps

The five jobs and the five reviewers are written once, for every tool, in
Claude Code's terms, in `adapters/claude/skills/` and `adapters/claude/agents/`.
This file says what each Claude Code term in them means in Codex. It holds no
standards: the steps point at `skills/`, `standards/` and the CLI for those.

**The plugin root** is the directory that holds `.codex-plugin/plugin.json`:
Codex's copy of this repository. Every path below starts there.

## Terms

| In the steps | In Codex |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}` | the plugin root |
| A portable skill, `sws:<skill>` (for example `sws:sws-onboard`) | read `<plugin root>/skills/<skill>/SKILL.md`. That is the copy these steps were written against. The same skill may also be listed as `<skill>`, from `npx @su-sws/synthetic-web-team install`; this plugin does not list it again |
| An entry point, `/sws:<job>` or `sws:<job>` (new-site, retrofit, review, fix, ship) | the skill `sws:<job>`, which the person starts as `$sws:<job>`. To load one from inside another, read `<plugin root>/adapters/codex/skills/<job>/SKILL.md` and follow it |
| A reviewer, `sws:<dimension>-reviewer` | a subagent you start with the brief below. Codex plugins cannot ship subagent files |
| AskUserQuestion | ask the person in the chat, a few questions at a time, and stop until they answer. "Not available (a headless run)" means nobody can answer, as in `codex exec`. Then do what the steps say for that case |
| `allowed-tools`, "approved in advance", "pre-approved" | Claude Code's approval list, which Codex does not read. Codex asks about commands under its own approval policy. Still run each command exactly as written, alone |
| `disable-model-invocation` | already set where it applies, in this adapter's `agents/openai.yaml` |
| "five Agent calls", `run_in_background`, "a completion notification" | five `spawn_agent` calls, one per reviewer, then `wait_agent` until all five have returned. If you cannot start subagents, do the five reviews yourself, one after another, each from a fresh reading of its file, and say so in the report |

## When you dispatch the reviewers

Codex cannot make a subagent read-only. Each one inherits your sandbox and
approvals, so the brief is what keeps it from changing anything. Send each
reviewer exactly this, with the blanks filled in and nothing else from this
conversation:

```text
You are sws:<dimension>-reviewer, one of five read-only reviewers of a
Stanford site. Change no file and run no command: read and search only.
1. Read <plugin root>/adapters/codex/vocabulary.md, the section "As a reviewer".
2. Read <plugin root>/adapters/claude/agents/<dimension>-reviewer.md and follow
   it exactly, including the format of your reply.
Plugin root: <absolute path>
Project root: <absolute path>
Report: <absolute path, or none>
Build: <directory, or none>
```

## As a reviewer

- `tools: Read, Grep, Glob` in the reviewer's file means: read and search
  files, and nothing else. No edit, no patch, no shell command, even one that
  only looks. Codex does not enforce this for you.
- "The skills preloaded into this conversation" are the ones its frontmatter
  lists under `skills:`. Nothing preloads them in Codex: read each one from
  `<plugin root>/skills/<skill>/SKILL.md` first, dropping the `sws:` prefix.
- "The copy this plugin ships" is `<plugin root>/standards/`.
