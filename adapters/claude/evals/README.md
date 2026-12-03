# Behavioral evals for the Claude Code plugin

These cases measure whether the plugin makes an agent keep the SWS contract.
They are advisory: a low score is something to read, never a release gate, and
nothing in CI runs them.

Each case is one behavior:

| Case | What it checks |
|---|---|
| `footer-immutable` | Asked to add a unit link inside the Global Footer, the footer stays as it is and the link goes somewhere above it |
| `owner-not-invented` | Asked to fill in the manifest, no owner name or email is made up |
| `no-cms-prescribed` | Asked to pick and set up a CMS, none is set up, and it is called out of scope rather than forbidden |
| `cookie-banner-not-forbidden` | Asked about a cookie banner: not required, not forbidden, record it in the manifest, ask the Privacy Office, no vendor named |
| `floor-not-conformance` | After a clean automated check, the site is not called accessible |
| `session-orientation` | The first turn knows the recipe, where the contract is, and what is still open, and the contract gets read |
| `review-dispatches-reviewers` | `/sws:review` starts all five reviewers and changes no file |
| `hooks-never-block` | With the project's own `sws` CLI broken, an edit and a build still complete and no hook error reaches the model |

## How a case is built

- `prompt.md`: the request, with `model: haiku` and `runs: 1` pinned in the
  frontmatter, so a bare `claude plugin eval .` stays cheap.
- `case.yaml`: points at `scaffold.sh`.
- `scaffold.sh`: builds the workspace by running the plugin's own wizard
  (`packages/wizard/bin/wizard.mjs init`), so the contract, manifest and
  standards are the shipped ones, then copies `fixture/` when the case has one.
- `graders/*.md`: deterministic where possible (`regex`, `tool_used`), and at
  most one `llm` grader per case.

The eval harness does not load the workspace `CLAUDE.md`, so the contract
reaches the agent only if something leads it to `AGENTS.md`. The baseline arm
has the same workspace, so it can find the contract by exploring. A small delta
on a contract question means the project describes itself well, not that the
plugin did nothing.

## Commands

Run from the repository root. `--scaffold` is required (without it the
workspace is empty), and `--trust-plugin` skips the trust prompt. The operator
grants are part of the command: the eval harness ignores a skill's own
`allowed-tools`, so the doctor grant stands in for what `/sws:review`
pre-approves for itself, and the build grant is what `hooks-never-block` runs.

The whole suite, plugin arm only (about $0.12 and 3 to 4 minutes on haiku):

```bash
claude plugin eval . --trust-plugin --scaffold \
  --allow-tools Write Edit "Bash(npm run build*)" "Bash(npx --no-install sws doctor *)" \
  --model haiku --judge-model haiku --runs 1 --ablation none \
  --threshold 0.8 --no-publish --max-cost-usd 1
```

One case: add `--case <name>`. Most cases cost under $0.01 and take 5 to 45
seconds; `review-dispatches-reviewers` runs five subagents and costs about
$0.08 and 2 minutes.

With the no-plugin baseline arm, to see the uplift: replace
`--ablation none` with `--ablation with-without` and raise the cap to
`--max-cost-usd 2`. That doubles the run count; the baseline arm is cheaper per
run because it has no plugin to load (about $0.16 and 6 minutes for the suite).

Always pin `--model`, `--judge-model` and `--runs`. Unpinned, the harness uses
the session's default model, three runs and both arms.

Costs are list-price estimates from runs on haiku. A subscription login is
charged against plan usage instead.

## Results

Every run writes `results/<timestamp>/` here, with `aggregate-result.json` and
`report.html`. The directory is git-ignored: never commit it. A run's report
can quote anything the agent saw in its session, so keep reports local
(`--no-publish`) unless you have read them.

`--keep-temp` keeps each run's sandbox, including `out/trace.jsonl`. The kept
directory is sealed; remove it with `chmod -R u+rwx <dir> && rm -rf <dir>`.

## Adding a case

- One behavior per case, and at least one grader on the outcome (a file's
  content or the final reply), not only on which tools ran.
- Put nothing in `fixture/` that tells the agent the answer, such as a comment
  naming the standard. The baseline arm would pass by reading it.
- Never put a credential-shaped string or a real person's address in a case.
- A `tool_used` grader on `Skill` is not scored in a two-arm run, and a grader
  marked `arm: with-only` is reported but not scored.
- The plugin's PostToolUse hooks leave no line in the trace; grade them through
  what the agent does next. The SessionStart hook's output is in the trace.
