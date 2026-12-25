# The Codex, Cursor, Antigravity and Copilot adapters

Four more tools get the same five jobs (`new-site`, `retrofit`, `review`,
`fix`, `ship`) and five reviewers as Claude Code. This page is for whoever
maintains them. The Claude Code adapter, which the other four build on, is in
[`claude-harness.md`](claude-harness.md).

Written 7 December 2026 against each tool's documentation and, for Codex and
VS Code, its source. **None of the four has yet been installed and run in the
real tool.** `scripts/validate-adapters.mjs` checks the files and runs the
hooks with each tool's documented input, which is not the same thing.

## One set of steps, five vocabularies

The steps are written once, in Claude Code's terms, in
`adapters/claude/skills/<job>/SKILL.md` and
`adapters/claude/agents/<dimension>-reviewer.md`. Every other adapter has:

- `vocabulary.md`: what each Claude Code term in those steps means in that
  tool. `${CLAUDE_PLUGIN_ROOT}`, `sws:<skill>`, `/sws:<job>`, AskUserQuestion,
  "five Agent calls", `tools: Read, Grep, Glob`, and so on. It also carries the
  brief a reviewer is started with, in tools that cannot ship reviewer files.
- one entry point per job, in the tool's own skill format, with the job's
  description and three steps: find the plugin root, read the vocabulary, carry
  out the Claude Code step file.
- reviewer files, where the tool can ship read-only subagents, that point at
  the Claude Code reviewer file the same way.
- hook wiring in the tool's own format, running the Claude Code adapter's
  scripts with `--dialect=<tool>`.

**Why not five copies of the steps.** Each job is about 130 lines of sequencing
that has to stay identical in every tool: what runs, in what order, where to
stop for a person. Five copies would drift, which is the problem this project
exists to avoid. A vocabulary is a short table that changes only when a tool
does.

**What it costs.**

- The Claude Code adapter is now the reference for four others. Deleting it
  would take their steps with it. The knowledge is still in the core; only the
  sequencing lives there.
- A model in another tool reads a file written for Claude Code and translates
  as it goes. That is an extra file read per job, and a chance to misread a
  term. The vocabulary exists to make the second small.
- A Claude Code term added to a step file has to be added to four
  vocabularies. `validate-adapters.mjs` fails until it is (see below).

## The four tools

| | Codex | Cursor | Antigravity | GitHub Copilot |
|---|---|---|---|---|
| Manifest | `.codex-plugin/plugin.json` | `.cursor-plugin/plugin.json` | `.antigravity-plugin/plugin.json` | `.plugin/plugin.json` |
| Marketplace | `.agents/plugins/marketplace.json` | `.cursor-plugin/marketplace.json` | none (installs from the repository URL) | reads `.claude-plugin/marketplace.json` |
| Skills it registers | the 5 entry points only | the 5 entry points only | the 31 portable skills (default `skills/`) and the 5 entry points | the 31 portable skills (default `skills/`) and the 5 entry points |
| Entry point names | `sws:<job>`, typed `$sws:<job>` | `sws-<job>` | `sws:<job>` | `sws-<job>`; VS Code shows `/sws:sws-<job>` |
| Reviewers | none shipped; `spawn_agent` with the brief in the vocabulary | `adapters/cursor/agents/`, `readonly: true` | none shipped; `invoke_subagent` (built-in `research`) with the brief | `adapters/copilot/agents/`, `tools: [read, search]` |
| Hooks | `SessionStart`, `PostToolUse` | `sessionStart`, `postToolUse` | `SessionStart` only, in root `hooks.json` | `sessionStart`, `postToolUse` |
| MCP server | none in the plugin | none | none | none |

### Why the manifests sit where they do

Every plugin root is the repository root, for the reason in
[`claude-harness.md`](claude-harness.md#why-the-plugin-root-is-the-repository-root):
the portable skills are read in place, and a plugin can only reach files
inside its own root.

- **Codex** would otherwise load `.claude-plugin/plugin.json`, which it reads
  as a fallback, and get only the Claude Code entry points. Its own manifest
  wins over that.
- **Copilot** reads `.plugin/plugin.json` ahead of `.claude-plugin/plugin.json`
  in both the CLI and VS Code. `.github/plugin/plugin.json` would lose to the
  Claude manifest in VS Code.
- **Antigravity** reads components only at fixed paths under the plugin root,
  so its one hook file is `hooks.json` at the repository root. It ignores the
  root `AGENTS.md`, which is this repository's own, as it should.
- **Gemini CLI** was considered and left out. Antigravity CLI is its successor
  (`agy plugin import gemini` converts extensions), and a Gemini extension
  needs its own `agents/`, `commands/` and `hooks/` at the repository root, in
  a format that collides with Antigravity's.

### Why Codex and Cursor leave the skills to `install`

Both read `~/.agents/skills/` at user level, which `install` writes. A plugin
that also registered the 31 skills would list each one twice, once bare and
once as `sws:<skill>`, from two update channels: the problem
`install --claude-plugin` solves for Claude Code. For a path that several
tools share, stepping aside is not available, because removing
`~/.agents/skills/` for one tool removes it for all of them. So these two
manifests point `skills` at the adapter's own directory, which replaces the
default `skills/`.

The entry points still read `<plugin root>/skills/<skill>/SKILL.md`, the
plugin's own copy, so they work before `install` has run and always match the
steps they come from.

Antigravity is the other way round: at user level it reads
`~/.gemini/config/skills/` and `~/.gemini/skills/`, not `~/.agents/skills/`, so
`install` never reaches it and its plugin carries the skills. Copilot adds
manifest paths to its defaults, so it carries them too. The Copilot CLI lets a
same-named personal skill win without listing both; whether VS Code lists both
is not established.

### Why there is no MCP server in these plugins

The Claude Code plugin's MCP entry matches the one `add .` writes into
`.mcp.json`, so Claude Code connects one server. The other tools namespace
plugin servers (`plugin-sws-sws`, `sws_sws`), so a plugin entry would be a
second server beside the project's. `add .` already writes the server into
each tool's project config, and the entry points use the CLI rather than MCP
tools, as the Claude Code ones do.

## Hooks: one set of scripts, five dialects

`adapters/claude/hooks/lib.mjs` reads `--dialect=<tool>` from its command
line. No flag is Claude Code. A dialect decides:

- where stdin puts the session's directory (`cwd`, `workspace_roots[0]`,
  `workspacePaths[0]`), its id and the tool call (`tool_input`, `toolArgs`,
  `toolCall.args`)
- how a failed shell command shows up. Claude Code does not fire PostToolUse
  for one; Codex, Cursor and Copilot do, with the exit code or result type in
  the tool's output, and the build note then says nothing
- the one output shape the runner reads:

| Dialect | Output |
|---|---|
| `claude`, `codex` | `{"hookSpecificOutput": {"hookEventName", "additionalContext"}}` |
| `cursor` | `{"additional_context"}` |
| `copilot` | `{"additionalContext"}` |
| `antigravity` | `{"injectSteps": [{"systemMessage": {"systemMessage"}}]}`, and `{}` when there is nothing to say |

An unknown dialect prints nothing. Every other promise in `lib.mjs` holds in
every dialect: exit 0 on every path, one JSON object or nothing, a timeout well
inside the handler's, `SWS_HARNESS_HOOKS=off` silences all of it.

Events stay limited to ones that cannot block: session start and after a
tool. Antigravity's after-a-tool hook receives no tool output and cannot add
context, so it has only the session note.

**Known gaps.**

- Copilot's `postToolUse` matcher is not documented for its camelCase
  events, so the two after-a-tool scripts run on every tool call and filter
  for themselves. That is two short Node processes per call.
- Codex documents plugin hooks for "plugins installed manually in Codex
  desktop", and asks the person to review each hook in `/hooks` before it runs.
  Whether they run from a CLI marketplace install is not established.
- Cursor documents `sessionStart` as fire and forget. A slow report may miss
  the start of the conversation.
- The Copilot CLI's hook defaults include a root `hooks.json`, which here is
  Antigravity's. VS Code's parser ignores its keys; whether the CLI warns is
  not established.

## What `scripts/validate-adapters.mjs` holds them to

- Each manifest: name `sws`, version equal to `package.json`, keys from the
  tool's schema, component paths inside the root, no MCP entry. Each is listed
  in `scripts/set-version.mjs` and staged by `release.yml`.
- Each marketplace: `su-sws`, one plugin, source `./`, no version.
- Each entry point: name matches its folder; description is the Claude Code
  step's own, with only the other jobs' names changed; `ship` is the only one
  the model may not start (`disable-model-invocation`, or for Codex
  `agents/openai.yaml` `policy.allow_implicit_invocation: false`); it points
  at a step file and a vocabulary that exist.
- Each reviewer file: read-only by configuration, description from the Claude
  Code reviewer, pointing at its step file. In Codex and Antigravity, the
  vocabulary carries the read-only brief instead.
- **Every Claude Code term the shared steps use is in every vocabulary.** The
  list is `TERMS` in the script. A term the steps stop using is reported, and
  a Claude Code tool name the list does not know (`SendMessage`, `TodoWrite`
  and so on) appearing in a step fails the check until someone translates it.
- Each tool's hook configuration: non-blocking events only, explicit
  timeouts, and every command a shared script with the right dialect. Then the
  scripts run in every dialect, in scratch projects: they speak in a project,
  stay silent outside one, on empty stdin, with the off switch and after a
  failed build, and name that tool's entry points.
- The same no-knowledge rule as the Claude Code adapter: no `stanford.edu`
  address or URL, no Global Footer label, a byte budget per file.

## Changing the shared steps

- Edit `adapters/claude/skills/<job>/SKILL.md` or a reviewer file as before.
  All five tools follow the change.
- Using a new Claude Code term there? Add a row to each `vocabulary.md` and a
  line to `TERMS`.
- Changing a job's description? Change it in each wrapper too, with the job
  names in that tool's form. The validator says which ones disagree.
- A new reviewer or job means a new file in each adapter that ships them, and
  in `JOBS` or `DIMENSIONS` in the validator.
