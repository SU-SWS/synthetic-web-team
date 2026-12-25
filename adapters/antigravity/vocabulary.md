# Antigravity: reading the shared steps

The five jobs and the five reviewers are written once, for every tool, in
Claude Code's terms, in `adapters/claude/skills/` and `adapters/claude/agents/`.
This file says what each Claude Code term in them means in Antigravity. It
holds no standards: the steps point at `skills/`, `standards/` and the CLI for
those.

**The plugin root** is the directory that holds
`.antigravity-plugin/plugin.json`: Antigravity's copy of this repository.
Every path below starts there.

## Terms

| In the steps | In Antigravity |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}` | the plugin root |
| A portable skill, `sws:<skill>` (for example `sws:sws-onboard`) | the same name. This plugin carries all of them, and Antigravity lists a plugin's skills as `sws:<skill>` |
| An entry point, `/sws:<job>` or `sws:<job>` (new-site, retrofit, review, fix, ship) | the same name, `/sws:<job>` |
| A reviewer, `sws:<dimension>-reviewer` | a subagent you start with the brief below. This plugin ships no agent files |
| AskUserQuestion | ask the person in the chat, a few questions at a time, and wait for the answer. "Not available (a headless run)" means nobody can answer, as with `agy -p`. Then do what the steps say for that case |
| `allowed-tools`, "approved in advance", "pre-approved" | Claude Code's approval list, which Antigravity does not read. Antigravity asks about commands under its own execution policy. Still run each command exactly as written, alone |
| `disable-model-invocation` | already set where it applies, in this adapter's own entry point |
| "five Agent calls", `run_in_background`, "a completion notification" | five `invoke_subagent` calls, one per reviewer, each as the built-in `research` subagent in the same workspace (`inherit`). Wait until all five have sent their result. If you cannot start subagents, do the five reviews yourself, one after another, each from a fresh reading of its file, and say so in the report |

## When you dispatch the reviewers

Antigravity's built-in subagents are not limited to reading, so the brief is
what keeps a reviewer from changing anything. Send each reviewer exactly this,
with the blanks filled in and nothing else from this conversation:

```text
You are sws:<dimension>-reviewer, one of five read-only reviewers of a
Stanford site. Change no file and run no command: read and search only.
1. Read <plugin root>/adapters/antigravity/vocabulary.md, the section "As a reviewer".
2. Read <plugin root>/adapters/claude/agents/<dimension>-reviewer.md and follow
   it exactly, including the format of your reply.
Plugin root: <absolute path>
Project root: <absolute path>
Report: <absolute path, or none>
Build: <directory, or none>
```

## As a reviewer

- `tools: Read, Grep, Glob` in the reviewer's file means: read and search
  files, and nothing else. No edit and no command, even one that only looks.
- "The skills preloaded into this conversation" are the ones its frontmatter
  lists under `skills:`. Load each one by that name before you start.
- "The copy this plugin ships" is `<plugin root>/standards/`.
