# The Claude Code adapter

This repository is also a Claude Code plugin, named `sws`, served from a
marketplace named `su-sws`. The plugin is a thin native adapter over the
portable core: the 31 skills in `skills/`, the contract in `AGENTS.md`,
`standards/`, the `sws` CLI, the MCP server and the installer. People who never
install it lose nothing. People who do get entry points, reviewers and advisory
hooks that are wired the way Claude Code expects.

*7 December 2026.* Codex, Cursor, Antigravity and GitHub Copilot adapters now
sit beside it under `adapters/`. They carry out this adapter's entry-point and
reviewer steps through a vocabulary per tool, and run its hook scripts with
`--dialect=<tool>`, so an edit here reaches all five. See
[`adapters.md`](adapters.md).

## Layout

```
.claude-plugin/plugin.json        name "sws"; lists the adapter's skills, agents, hooks, MCP server, evals
.claude-plugin/marketplace.json   name "su-sws"; one entry, source "./"
skills/                           the 31 portable skills, unchanged, read in place
adapters/claude/
  skills/<name>/SKILL.md          entry points: new-site, retrofit, review, fix, ship
  agents/<name>.md                accessibility-reviewer, brand-reviewer, compliance-reviewer,
                                  discoverability-reviewer, security-reviewer
  hooks/hooks.json                SessionStart and PostToolUse only
  hooks/lib.mjs                   shared: stdin, project walk-up, CLI lookup, output cap, off switch
  hooks/session-start.mjs         project state at session start
  hooks/post-build.mjs            a summary after a successful build command
  hooks/post-edit.mjs             a pointer after an edit to page furniture
  evals/<case>/                   eval cases for `claude plugin eval`
scripts/validate-plugin.mjs       the adapter's own gate
```

Names at run time:

| Thing | Name |
|---|---|
| Portable skill | `/sws:<skill>`, for example `/sws:sws-onboard` |
| Entry point | `/sws:new-site`, `/sws:retrofit`, `/sws:review`, `/sws:fix`, `/sws:ship` |
| Reviewer | `sws:<name>`, for example `sws:brand-reviewer` |
| MCP server | `plugin:sws:sws`, tools `mcp__plugin_sws_sws__<tool>`. In a project whose `.mcp.json` the installer wrote, Claude Code connects that copy instead, and the tools are `mcp__sws__<tool>` |

Three manifest details are load-bearing:

- `"skills"` **adds** `adapters/claude/skills` to the default `skills/` scan, so
  a session has 36 skills: 31 portable and 5 entry points.
- `"agents"` lists every file. An unlisted file does not load, and a directory
  value makes the whole plugin load nothing. `claude plugin details` prints
  `Agents (0)` for manifest-listed agents even though they load, so count them
  from a session instead (see [Developing against a checkout](#developing-against-a-checkout)).
- `"mcpServers"` carries the same `sws` entry that the installer writes into a
  project's `.mcp.json`: the same command and the same arguments. That is what lets Claude Code connect one
  server rather than two. `scripts/validate-emit.mjs` fails if they differ.

## The rule: the adapter holds no knowledge

Adapter files wire triggers and sequence steps. Everything a person or a model
needs to **know** lives in the core:

| Lives in the core | Lives in the adapter |
|---|---|
| Policy, standards, recipes, fragments: `standards/` | Which event fires which script |
| How to do a job: `skills/` | Which steps run in which order, and where to stop for a person |
| What is failing and what to do next: the CLI's report and its `next[]` | Which reviewer owns which criterion ids |
| The contract: `AGENTS.md` | Which commands an entry point may run without asking |

So an entry point says "load `sws:sws-onboard`" or "read
`standards/recipes/<id>/RECIPE.md`", never what those files say. A reviewer
names the standards files it reads and the format it reports in, never a footer
link or a WCAG explanation. A hook prints state from the CLI and a path to read,
never a rule.

The reason is the same one that keeps the per-editor files thin pointers: a fact
written in two places drifts. If an adapter seems to need a fact the core does
not have, add it to the core (a standard, a skill, a field in the CLI's report)
and point at it.

What enforces it:

- `scripts/validate-plugin.mjs` is the adapter's gate, in `npm run validate`
  and in CI. It holds the adapter to the shape described on this page:
  manifests that agree with each other and with `package.json`, every agent
  listed, reviewers limited to read-only tools and qualified skill names, every
  criterion id owned by exactly one reviewer, hooks
  limited to non-blocking events and run the way Claude Code runs them in
  scratch projects. For the no-knowledge rule itself it checks that no adapter
  file holds a `stanford.edu` address or URL or any label, title or link from
  the Global Footer fragment, that every reviewer preloads at least one skill,
  and that each file stays inside a byte budget. A file that outgrows its
  budget has usually started explaining something that belongs in the core;
  raise a budget on purpose, never to make the check pass.
- `scripts/validate-skills.mjs` keeps every portable skill at exactly two
  frontmatter keys, `name` and `description`. Claude-only keys such as
  `allowed-tools` therefore cannot leak into `skills/`; they live in
  `adapters/claude/skills/`.
- `scripts/validate-emit.mjs` compares the plugin's MCP entry, name,
  marketplace and repository with what the installer knows about the plugin.

## Why the plugin root is the repository root

The portable skills are read **in place**. A plugin can only reference files
inside its own root, so a plugin in a subdirectory would need its own copy of
`skills/`: a generated copy, and a gate to stop it drifting. That is the
compiler this project decided not to have. Putting the plugin root at the
repository root costs three things, all accepted:

- `claude plugin validate . --json` reports exactly one warning, that the root
  `CLAUDE.md` is not loaded as plugin context. The file is there for this
  repository's own sessions, and it stays. It also means `--strict` cannot pass.
- An install copies the repository's tracked files into Claude Code's plugin
  cache, with no `node_modules`. Hook scripts therefore use Node built-ins only,
  and the installer, which has no dependencies, runs straight from the cache.
- `claude plugin list` shows a note that the packages the plugin lists were not
  installed, because the lockfile names workspace links. It is expected and
  harmless.

The npm tarballs are unaffected: the root `files` list is an allowlist, and
neither `.claude-plugin/` nor `adapters/` is on it.

## Why hooks use two events

The contract forbids agent hooks that block. `SessionStart` and `PostToolUse`
are events where no exit code can stop anything: one runs before the first
prompt, the other after a tool has already run. Events that can block, such as
`PreToolUse` and `Stop`, are not used at all, so nothing depends on a script
getting its exit code right.

Within those two events the hooks still avoid the three outputs that change
what the model reads: an exit code of 2, stray text on stdout at session start,
and any key other than `hookSpecificOutput.additionalContext`. Every path ends
in exit 0, a child's exit code is never passed on, and the output is one JSON
object or nothing, capped at 4,000 characters.

| Handler | Fires | Says | Timeout |
|---|---|---|---|
| `session-start.mjs` | every session start inside a project with `.sws/manifest.yml` (found by walking up from the session's directory) | recipe, score, top failures, placeholder manifest fields, overdue acknowledgements, the first `next[]` steps, where the contract is, the entry points | 8 s |
| `post-build.mjs` | after a **successful** Bash build command: `npm run build`, `yarn ... build`, `pnpm ... build`, `astro build`, `next build`, `jekyll build`, `quarto render` | a short summary and up to two next steps | 10 s |
| `post-edit.mjs` | after Edit, Write or NotebookEdit on a file whose name, or whose text, names the Global Footer or the Identity Bar | where the byte-exact contract for it is. Once per file per session | 5 s |

Every handler is synchronous and sets its own timeout, because Claude Code's
default is 600 seconds and a session waits for a synchronous `SessionStart`
hook. Asynchronous hooks were tried and rejected: their note arrives at the
next model request, detached from the tool call it is about.

`SWS_HARNESS_HOOKS=off` (or `0`, `false`, `no`) in the person's shell silences
every hook. There is no plugin setting for it yet.

The same three scripts serve the other four adapters. `--dialect=<tool>` on
their command line selects that tool's stdin field names and output shape; no
flag is Claude Code. See [`adapters.md`](adapters.md#hooks-one-set-of-scripts-five-dialects).

Known gaps: the build filters match Bash only, so the build note does not fire
under PowerShell; a build that selects its directory with a flag
(`npm --prefix site run build`) is not followed; and a footer pasted into a
file that never names it gets no pointer. `sws check` still reads the built
page in every case.

## Why entry points run in the main thread and reviewers are subagents

Entry points are skills that run in the person's own conversation, because the
jobs they sequence have steps only a person can take. Owner names and emails
are asked, never invented. Accepting a risk is the person's call. Exceptions,
subdomain approval and launch sign-off are routed to the right office. A
subagent cannot ask the person anything, so none of that can happen inside one.

- Each entry point pre-approves only read-only commands in `allowed-tools`
  (the brief report, `sws a11y`, `sws perf`, the installer's dry run, and so
  on). Nothing that writes, installs, pushes or reaches a host is pre-approved,
  and `/sws:ship` asks the person before each outward step.
- `/sws:ship` sets `disable-model-invocation: true`, so only the person can
  start it. The other four can be started from a request in plain words.
- Each one tells the model to run its commands exactly as written. A `cd` in
  front or an `; echo` after stops a pre-approved command from matching.

Reviewers are subagents because review is the one job that needs nobody's
decision, and five independent readers are faster side by side.

- Their only tools are `Read, Grep, Glob`. They change nothing and return
  findings in one fixed format, which `/sws:review` merges into one report.
- Each owns a slice of the criterion ids in `standards/recipes/*/acceptance.yml`,
  declared by prefix on its `- Yours:` and `- Not yours:` lines; the longest
  matching prefix wins. Every criterion has exactly one owner. A new recipe
  with a new id prefix needs that prefix added to one reviewer.
- They preload portable skills by the **qualified** name, `sws:<skill>`. The
  bare name resolves to a same-named skill in `~/.claude/skills` first, which on
  a machine that also ran `install` is an older copy.
- Subagents run in the background by default. `/sws:review` starts all five in
  one message and does not report until it holds all five results.
- The five bodies share one procedure, word for word. An edit to that procedure
  in one file belongs in all five.

## How the CLI is reached

`${CLAUDE_PLUGIN_ROOT}` is substituted in skill and agent bodies and inside
`allowed-tools`. It is **not** set in the Bash tool's environment, so a skill
spells it out where it is needed rather than relying on the shell.

**From hooks:** the project's own copy only. From the project root the hook
walks up looking for
`node_modules/@su-sws/synthetic-web-team/packages/cli/bin/sws.mjs` and runs it
with Node, with stdout piped, stderr ignored and a child timeout well inside the
handler's. If the CLI is absent, too old to know `--format brief`, slow or
unreadable, the hook says so in one sentence with the command that fixes it. As
a development convenience it falls back to the checkout's own
`packages/cli/bin/sws.mjs` when `${CLAUDE_PLUGIN_ROOT}/node_modules/yaml`
exists, which is true only in a checkout after `npm install`.

**From entry points:**

| When | Form |
|---|---|
| The project has its dependency installed | `npx --no-install sws <command>` |
| No project yet | `npx -p @su-sws/synthetic-web-team sws preflight` |
| The installer | `node "${CLAUDE_PLUGIN_ROOT}/packages/wizard/bin/wizard.mjs" <job> --json ...` |

Never a bare `npx sws` before `npm install`: unscoped `sws` on the registry is
an unrelated package. The adapter prefers the CLI to the MCP tools, because the
MCP tool names change with the project and, before 0.2.8, two of the published
tools failed outside this repository.

## Developing against a checkout

```bash
npm install                       # once, so the hooks' development fallback finds the CLI
claude --plugin-dir .             # this working tree as the plugin, for this session only
```

- A session started at the repository root gets no session note: the root has
  no `.sws/manifest.yml`. Start it in `site/`, which is an SWS project.
- `claude plugin validate . --json` should report `success: true` with the one
  `CLAUDE.md` warning and nothing else.
- `claude --plugin-dir . plugin details sws` lists the 36 skills, the two hook
  events and the MCP server. For the agents, run a one-turn headless session
  with `--output-format stream-json --verbose` and read the `agents` array of
  the `system` `init` event; it should hold the five `sws:` reviewers.
- Test an install without touching your own Claude Code setup by pointing
  `CLAUDE_CONFIG_DIR` at a scratch directory for the `claude plugin` commands.
- Run a hook directly by piping a JSON object with `session_id`, `cwd` and
  `hook_event_name` into `node adapters/claude/hooks/<script>.mjs`. To see the
  "CLI not installed" path, point `cwd` at an SWS project outside the checkout
  that has not run `npm install`, and set `CLAUDE_PLUGIN_ROOT` to an empty
  directory so the development fallback stays out of the way.

## Running the evals

Cases live in `adapters/claude/evals/<case>/`: `prompt.md` (the request, with
`model: haiku` and `runs: 1` pinned in its frontmatter), `case.yaml`, a
`scaffold.sh` that builds the starting workspace with the plugin's own
installer, `graders/*.md`, and, where a case needs files of its own, a
`fixture/` folder that the scaffold copies on top. The manifest
key `"experimental": {"evals": "adapters/claude/evals"}` confines discovery to
that directory.

The whole suite, cheaply, from the repository root:

```bash
npm run eval:claude
```

which runs:

```bash
claude plugin eval . --trust-plugin --scaffold --model haiku --judge-model haiku \
  --runs 1 --ablation none --threshold 0.8 --no-publish --max-cost-usd 1 \
  --allow-tools Write Edit "Bash(npm run build*)" "Bash(npx --no-install sws doctor *)"
```

- For one case, run that command with `--case <name>` before `--allow-tools`.
  Drop `--ablation none` to add the no-plugin baseline and see what the plugin
  changes.
- Always pass `--no-publish`; without it the HTML report is published to
  claude.ai. Results go to `adapters/claude/evals/results/`, which is
  git-ignored.
- Evals bill the account that runs them. Unpinned defaults run three times on
  two arms on your session's model, which is why every case pins its own.
- In an eval the workspace `CLAUDE.md` is not loaded, the plugin's MCP server
  is not started, and your shell environment is withheld, so
  `SWS_HARNESS_HOOKS=off` has no effect there.

Evals are not part of `npm run validate` or CI. They cost money, need
credentials and are not deterministic; checks nag, they never gate.

## Versions in lockstep

The plugin version is the package version. `.claude-plugin/plugin.json`
carries the same `version` as the root `package.json`, and the marketplace
entry carries none (a version in both places is a conflict that Claude Code
resolves in the manifest's favour). Claude Code offers an update only when the
manifest's version string changes, so every release moves it:

- `scripts/set-version.mjs` rewrites the manifest's version with the packages.
- `release.yml` stages `.claude-plugin/plugin.json` in the version commit, so
  the tag points at a manifest with the new number.
- `scripts/validate-plugin.mjs` fails when the two numbers differ, and checks
  both of the above (a dry run of `set-version.mjs`, and the `git add` line).

## Adding another tool's adapter

**What goes in `adapters/<tool>/`:** that tool's native wiring and nothing
else. Its manifest or config, if it can live there. Its hook configuration and
scripts, in its own event vocabulary, limited to events that cannot block.
Entry points in its own format, if it has them. Subagent definitions, if it has
them. Its eval cases. Every file points at `skills/`, `standards/` and the CLI
for substance.

**What must stay in the core:**

- `skills/`, unchanged, at two frontmatter keys. No tool-specific frontmatter,
  ever: the portable skills must keep working for people who install no adapter.
- `AGENTS.md`, `standards/`, the CLI, the MCP server and the installer.
- Any fact. If the adapter needs one, add it to the core and point at it.

**Checklist for a new adapter:**

1. If the tool needs a manifest at a fixed path at the repository root, as
   Claude Code does with `.claude-plugin/`, keep that file to the manifest and
   point it into `adapters/<tool>/`.
2. Read `skills/` in place. A generated copy of the skills is the drift this
   project exists to avoid.
3. Human-only steps stay where a person can answer. Anything that cannot ask
   the person only reviews.
4. Give the adapter a validator in `scripts/`, in the house style, and add it
   both to `npm run validate` and as a named step in `advisory.yml`.
5. If the tool's delivery path would load the skills a second time beside
   `install`'s copies, give the installer a way to step aside for it, as
   `install --claude-plugin` does, and a detector that reads the tool's own
   record without running anything.
6. Keep its version in lockstep with `package.json` if it carries one.
7. Add it to the README's install section and Status table, and give it a
   design page in `docs/` like this one.
