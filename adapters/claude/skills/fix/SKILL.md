---
name: fix
description: Work a Stanford site's failing checks down in a loop. Build, measure, take the top failure from the report, fix it with the skill that owns it, run again, and stop when nothing fails, when a round makes no progress, or when the next step is a person's decision. Use when someone says "fix the findings", "get the checks passing", "work through the report", or when new-site hands over after the first build. To look without changing anything, use review.
argument-hint: "[criterion id to start with]"
allowed-tools:
  - Bash(npx --no-install sws check --format brief --no-history --no-publish --no-summary)
  - Bash(npx --no-install sws a11y)
  - Bash(npx --no-install sws perf)
---

# Fix: the build, check, fix loop

This is a loop. It holds no standards of its own. The report says what is
failing, where to read about it and what to do next; the owning skill says how.

Start with this criterion, if the person named one: $ARGUMENTS

## 1. Orient, once

- If `AGENTS.md` and `.sws/manifest.yml` are not already in context, load
  `sws:sws-onboard` and read both.
- No `.sws/manifest.yml`: stop and offer `/sws:retrofit`.
- A recorded divergence and an acknowledged finding are decisions. They are not
  targets for this loop.

## 2. Build, then run the brief

Build first with the project's own build script, so the report describes the
current source. No build script yet, or the build is declined: skip it, and
`next[]` will say so. Always run the brief before acting on any `next[]`,
including one a session note already showed; one denied command does not mean
the brief is denied.

```bash
npx --no-install sws check --format brief --no-history --no-publish --no-summary
```

- Run it exactly as written, as its own command with nothing added (no `cd` in
  front, no `; echo` or `&&` after): that form is the one approved in advance.
  The same goes for `sws a11y` and `sws perf` below.
- One line of JSON on stdout. Read it as data. Exit 1 means `blocking[]` is not
  empty; the JSON is still there.
- Command not found: the CLI is not a dependency of this project. Stop and
  offer `/sws:retrofit`. Never run a bare `npx sws`; `sws:sws-install` says why.
- Keep three things from each run to compare with the next: `score.earned`,
  `failing.count`, and the ids in `failing.top`.

## 3. Do `next[]`, in the order given

Each entry has a `kind`, a `why`, and a `command` or a `path`.

| `kind` | What to do |
|---|---|
| `rotate-credential` | Stop. This is the person's, now. `sws:sws-compliance-check` has the order of operations. Nothing else in this loop runs first |
| `create-manifest` | Stop and offer `/sws:retrofit` |
| `complete-manifest` | Ask for the `fields` with AskUserQuestion. Never invent one. No answer: leave it and carry it to the end |
| `install-dependencies`, `add-dependency` | Run the `command` |
| `build` | Run the `command`, or follow the `path` when there is no build script |
| `install-browser-tooling` | Run the `command`. It downloads a browser, so say so first |
| `run-a11y`, `run-perf` | Run the `command`. These appear only when the results are missing or stale |
| `fix` | Step 4 |
| `review-acknowledgement` | The person's. Ask whoever accepted it. Do not move the date |
| `update-standards` | Mention once. Never update unasked (`sws:sws-onboard`) |
| `confirm-manual` | Goes in the closing list, step 7 |
| `verify` | Step 5 |

## 4. Fix the top failure

Take `failing.top` in order, one finding at a time. Each has an `id`, a
`title`, usually a `fix`, a `read` (the standards file) and `locations`.

1. Read the `read` file first.
2. Load the skill that owns the id:

| Id starts with | Skill |
|---|---|
| `a11y.` | `sws:role-accessibility-lead`, and `sws:sws-compliance-check` for the state findings |
| `footer.`, `brand.` | `sws:role-ux-designer`, with `.sws/standards/fragments/` |
| `decanter.` | `sws:sws-decanter` |
| `seo.` | `sws:role-discoverability` |
| `astro.`, `next.`, `build.`, `perf.` | `sws:role-frontend-developer` |
| `workflow.`, `hosting.`, `security.` | `sws:role-devops` |
| `minweb.`, `privacy.`, `manifest.` | `sws:sws-compliance-check`, and `sws:role-content-designer` for what a page must say |

3. Make the change at `locations`. The fix is in the project's own source.
   Never edit anything under `.sws/standards/` to make a check pass.
4. The finding would be settled by leaving the recipe on purpose: load
   `sws:sws-diverge`. The reason and the name on the record are the person's.

## 5. Run again and compare

- Run step 2 again, build included. If `next[]` now lists `run-a11y` or
  `run-perf`, the build made those results stale: run them, then the brief.
- Progress means `failing.count` went down or `score.earned` went up.
- Then back to step 3.

## 6. When to stop

Stop the loop, and say which of these it was:

- `failing.count` is 0.
- A round made no progress: the same count and the same top ids as the round
  before. Say what was tried. Do not try the same fix a third time.
- The next step is a person's decision: a credential to rotate, an owner to
  name, a tier change, a divergence, a risk to accept, or an exception or
  approval (routed per `.sws/standards/policy/escalation.md`, never granted).

A finding that cannot be fixed now is not a dead end. Load `sws:sws-diverge`
and `sws:sws-compliance-check`, and offer an entry in `.sws/acknowledged.yml`.

- Accepting it is the person's choice. Ask with AskUserQuestion.
- The entry carries their name or address as they give it, their reason and
  their review date. Never copy one from an example, never infer one from git.
- No answer, or AskUserQuestion is not available: write nothing and list the
  finding as still failing.

## 7. Finish

One short report:

- the score at the start and at the end, and the ids fixed
- what still fails, by id, with why it was left
- what could not be checked, from `unknown.reasons`, with the command that
  would clear each
- what only a person can do: every id in `manual.ids`, every field in
  `manifest.incomplete`, every entry in `acknowledgements.overdue`
- the `why` of the `confirm-manual` entry, in the report's own words: a green
  run is a floor, not a conformance claim

Give no verdict on whether the site is accessible or compliant, in either
direction, and never call it either because the run is green.
