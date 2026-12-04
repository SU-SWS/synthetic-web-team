---
name: retrofit
description: Add the SWS contract, standards and per-site record to a project that already exists, without disturbing it, then report where it stands. Shows a dry run first, offers the contained layout, never converts the package manager, never restructures and fixes nothing. Use when someone says "add SWS to this repo", "bring this site under the Stanford standards", or "retrofit this project". For an empty directory use new-site; to work the findings down afterwards use fix.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/packages/wizard/bin/wizard.mjs" add . --dry-run *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/packages/wizard/bin/wizard.mjs add . --dry-run *)
  - Bash(npx --no-install sws doctor --format brief --no-history --no-publish --no-summary)
---

# Retrofit: add SWS to an existing project and report

This is a sequence. It holds no standards of its own. Each step names the skill
to load (with the Skill tool, by its qualified name), the call that verifies the
step, and where to stop for the person.

This run changes the files the installer writes and the dependency install it
asks for. Nothing else: no source edits, no restructuring, no fixes.

Run each command below exactly as written, as its own command, from the
project directory: no `cd` in front, no `; echo` or `&&` after. Use Read and
Glob to look around. One denied command does not mean the others are denied.

## 1. Look before touching

- Load `sws:sws-onboard`.
- `.sws/manifest.yml` exists: this is an update, not a first install. Say so
  and confirm the person wants it before going on.
- Note, and leave alone: the package manager (the lockfile decides), git hooks,
  branch protection, existing agent or editor files. They go in the report.
- An empty directory: offer `/sws:new-site` instead.

## 2. Say what will happen

- Load `sws:sws-install`. It lists what the `add` job writes in each layout.
- `${CLAUDE_PLUGIN_ROOT}/standards/recipes/add-to-existing/RECIPE.md` states
  how far this path has been tested. Say it in one line.

## 3. Interview

Ask with AskUserQuestion:

- Site and owner facts: `siteName`, `unit`, `purpose`, `url`,
  `businessOwnerName`, `businessOwnerEmail`, `techAdminName`, `techAdminEmail`.
  Asked, never invented. An answer the person does not have is left out.
- Four yes or no facts about what the site does today: `collectsPersonalData`,
  `authenticates`, `payments`, `regulated`. `sws:sws-onboard` covers what a yes
  means; say it and carry on, the record is still worth having.
- `recipe`: the one closest to what the project already is. Each
  `${CLAUDE_PLUGIN_ROOT}/standards/recipes/<id>/RECIPE.md` opens with its
  status and whether it has acceptance criteria. Say so when it has none.
- Layout: the default, or the contained layout that keeps everything under
  `.sws/`. Offer both as `sws:sws-install` describes them. The choice is theirs.

If AskUserQuestion is not available (a headless run), use only what the person
already wrote and keep the default layout. The write in step 5 is not
pre-approved, so its permission prompt stands in for the confirmation.

## 4. Dry run, then confirm

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/wizard/bin/wizard.mjs" add . --dry-run --json --answers '{"siteName":"...","unit":"..."}'
```

- Run it as its own command, starting exactly as written through `--dry-run`:
  that form is the one approved in advance. It writes nothing.
- Add `--layout contained` after `--dry-run` if that was the choice.
- Show the person `files[]`, `conflicts[]`, `moved` and `deferred` from the
  JSON, briefly.
- Stop: ask whether to write. A conflict with reason `legacy-contract` is their
  call (`sws:sws-install`). Never `--force` unless they said to discard edits.

## 5. Write

The same command without `--dry-run`. Stdout is one JSON document. Act on it as
data:

- `ok: false`: report `error` and `detail`, then stop.
- `counts`: `created`, `merged`, `preserved` and `unchanged` say what was
  written and what was kept.
- `incomplete[]`: manifest fields still holding placeholders. Keep the list.
- `answers` and `tier`: with `manifest.existing` true they are what the
  project's manifest records. Otherwise a value the person did not give is the
  installer's default; name each one as unconfirmed in the report.
- `dependency.status`: decides the install entry below.
- `next[]`: the ordered steps for step 6.

## 6. Work `next[]` in order

- `read-contract`: read that `path` in full now. The session started before it
  existed, so it is not in context.
- `point-to-contract`: suggest the line. Do not write it; that file is theirs.
- `update-references`: show the listed files and lines. Changing them is a
  source edit, so ask first.
- `orient`: `sws:sws-onboard` again, on the manifest that now exists.
- `complete-manifest`: ask for the `fields`. Never invent one. No answer means
  it stays on the list.
- `review-manifest`: the manifest disagrees with answers given. Show both
  values and ask which is true. Edit the manifest only on their answer.
- `optional-mcp`, `optional-plugin`: optional, and the person's choice.
  Mention each once. Run neither unasked. Skip `optional-plugin`: this
  skill is running from the plugin, so the person already has it.
- `install-dependencies` or `add-dependency`: run the `command` with the
  project's own package manager (`sws:sws-preflight`: never convert it).
- `dependency.status` is `not-added` (contained layout): their `package.json`
  is theirs. Ask whether to add the devDependency. If not,
  `npx -p @su-sws/synthetic-web-team sws` is the form to use in step 7.
- `verify`: step 7.

## 7. First doctor run

```bash
npx --no-install sws doctor --format brief --no-history --no-publish --no-summary
```

- Run it exactly as written, alone. One line of JSON. Read `score`, `counts`,
  `failing`, `unknown.reasons`, `manual`, `manifest.incomplete` and `next[]`.
- `unknown.reasons` names a missing build or missing measurements: say so and
  offer to run them. Do not build or measure unasked.
- Never run a bare `npx sws`; `sws:sws-install` says why.

## 8. Report, then stop

Load `sws:sws-compliance-check` for how to present a report. Keep it short:

- what was written and what was kept (step 5 `counts`)
- the score and `failing.count`, with `failing.top` by id
- what could not be checked and why (`unknown.reasons`)
- what only a person can settle: `manual.ids`, `manifest.incomplete`, and
  routing per `.sws/standards/policy/escalation.md`
- what was found and left alone in step 1. A choice the project made on
  purpose is recorded, not fixed: `sws:sws-diverge`

Fixing is a separate step the person starts: `/sws:fix`. Do not begin it here.
Give no verdict on whether the site is accessible or compliant, in either
direction. Say what was checked and what was not.
