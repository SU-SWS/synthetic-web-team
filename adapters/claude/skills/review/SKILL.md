---
name: review
description: Review an existing Stanford site without changing it. Runs the report once, then sends five independent read-only reviewers (accessibility, brand, compliance, discoverability, security) over the site in parallel and merges what they return into one report, with findings by severity, what could not be checked and why, and what only a person can confirm. Use when someone says "review this site", "audit this", "where does this site stand" or "what is wrong before launch". For a pull request diff use sws-code-review; to change anything use fix.
allowed-tools:
  - Bash(npx --no-install sws doctor --format brief --no-history --no-publish --no-summary)
  - Bash(npx --no-install sws doctor --format json --no-history --no-publish --no-summary --out .sws/review-report.json)
---

# Review: five reviewers, one report, nothing changed

This is a sequence. It holds no standards of its own. The report and the
reviewers carry the substance; this file says what runs, in what order, and
what the merged report looks like.

Read-only means: no edit to any source, config, manifest or acknowledgement,
no fix, no commit, nothing posted anywhere. The only files this run may create
are derived ones, and step 2 says which before any of them is written.

## 1. Orient

- Load `sws:sws-onboard`. Read `.sws/manifest.yml` and `AGENTS.md` if they
  exist.
- No `.sws/manifest.yml`: the project is not SWS-managed. Say so in one line,
  write nothing into it, and go to step 4 with no report. The review still
  runs; `/sws:retrofit` is how the project gets a report.

## 2. Say what may be written, and ask before building

```bash
npx --no-install sws doctor --format brief --no-history --no-publish --no-summary
```

Run it exactly as written, as its own command with nothing added (no `cd` in
front, no `; echo` or `&&` after): that form is the one approved in advance. Do not inspect `node_modules` to predict whether
it will work. If it cannot run for any reason (the CLI is not installed, the
command is denied, or it errors), do not install anything and do not look for
another way to run it: go to step 4 with no report. The reviewers still run.

One line of JSON, nothing written. Read `unknown.reasons` and `next[]`. Then
tell the person plainly, before going on:

- The full report is written to `.sws/review-report.json`. It is derived and
  safe to delete.
- `next[]` has `build`: there is no build. Building creates a build directory
  and runs the project's own scripts. Ask before building.
- `next[]` has `run-a11y` or `run-perf`: the browser measurements are missing
  or stale. Running them writes result files under `.sws/`. Ask.
- A no is a fine answer. The criteria that depend on it are then reported as
  could not check, with the reason.
- Every other `next[]` entry (installing, fixing, completing the manifest) is
  reported in step 5, not done.

Ask with AskUserQuestion. If it is not available (a headless run), do not
build and do not measure. Never run a bare `npx sws`; `sws:sws-install` says
why.

## 3. Run the report, once

After the `command` of each entry the person said yes to in step 2, in order:

```bash
npx --no-install sws doctor --format json --no-history --no-publish --no-summary --out .sws/review-report.json
```

Exactly as written again, alone, once: no `cd` in front, no `; echo` or `&&`
after it. Read the exit code from the tool result. If it is denied or fails,
go on to step 4 with "none" as the report. The reviewers cannot run commands.

## 4. Dispatch the five reviewers

`sws:accessibility-reviewer`, `sws:brand-reviewer`, `sws:compliance-reviewer`,
`sws:discoverability-reviewer` and `sws:security-reviewer`.

Hand each one the same three things, and nothing else from this conversation:

1. the project root, as an absolute path
2. the absolute path of the report from step 3, or "none"
3. whether built output exists, and its directory

Each reviewer takes its own slice of the report: the findings whose ids belong
to its dimension. Do not cut the report for them and do not pass conclusions.

How to dispatch:

- Start all five reviewers in one message, as five Agent calls.
- Pass `run_in_background: false` on every Agent call if the tool offers it.
- Otherwise the reviewers run in the background and each result arrives later
  as a completion notification.
- Do not report until every reviewer's result is held. Five were started, so
  five results. Until then say only that the reviewers are running.
- A reviewer that fails or returns nothing is named in the report as not run.
  Do not fill in for it.

## 5. Merge into one report

Load `sws:sws-compliance-check` for how findings are explained. Then write one
report, in this order:

1. **Where it stands.** Recipe, tier, standards version, the score and the
   counts by state, from the report. One or two lines.
2. **Findings, most severe first.** A blocking finding first, then by weight,
   then reviewer findings no check covers. For each:
   - the criterion id, or "no criterion" and which reviewer raised it
   - the evidence: `path:line`, as the report or the reviewer gave it
   - the standards file that says so
   - the fix on offer
   - one entry per finding: where the report and a reviewer agree, merge them;
     where they disagree, say so and leave it to the person
3. **Could not check, and why.** Every `unknown` that is not manual, with its
   reason from the brief and the command that would clear it. Include what the
   person declined in step 2 and what each reviewer listed as not checked.
4. **Manual only.** Every id in `manual.ids` and every item a reviewer marked
   for a person, each with its door from
   `.sws/standards/policy/escalation.md` (in a project without one,
   `${CLAUDE_PLUGIN_ROOT}/standards/policy/escalation.md`).
5. **Already decided.** Acknowledged and diverged findings, listed once and not
   re-raised. An acknowledgement past its review date is mentioned once.
6. **Not reviewed.** Any failing or unknown finding in the report that no
   reviewer returned, taken from the report as is, and any reviewer that did
   not run.

Keep it to findings. Do not list what passed.

## 6. Close

- Say that nothing was changed, and list the derived files this run created.
- Give no verdict on whether the site is accessible or compliant, in either
  direction. A review reports what was found. Where nothing was found, say
  that the checks and the reviewers found nothing in what they looked at, and
  that the manual items remain.
- Fixing is a separate step the person starts: `/sws:fix`. Do not begin it.
