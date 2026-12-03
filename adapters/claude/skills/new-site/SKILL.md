---
name: new-site
description: Start a new Stanford site in an empty directory and take it, in order, to a first build that has been checked. Runs the machine check, a short interview, the SWS installer, the recipe, the build and then the fix loop. Use when someone says "start a new Stanford site", "set up a site for our department or lab", or "scaffold a Stanford site here" and the folder holds no project yet. For a project that already has code, use retrofit instead.
argument-hint: "[site name]"
allowed-tools:
  - Bash(npx --no-install sws version)
  - Bash(npx --no-install sws prior-art find *)
---

# New site: from an empty directory to a checked first build

This is a sequence. It holds no standards of its own. Each step names the skill
to load (with the Skill tool, by its qualified name), the call that verifies the
step, and where to stop for the person.

Site name, if the person gave one: $ARGUMENTS

Run each command below exactly as written, as its own command, from the
project directory: no `cd` in front, no `; echo` or `&&` after. Use Read and
Glob to look around. One denied command does not mean the others are denied.

Three rules for the whole run:

- Owner names and emails are asked for and never invented. An answer the person
  does not have stays a placeholder and is carried to the end.
- A failed check is reported and worked on. It never stops the sequence.
- Exceptions, subdomain approval, launch sign-off and what a policy means are
  routed, never settled here.

## 1. Look at the directory

`.sws/manifest.yml` exists, or the directory already holds a project: stop and
offer `/sws:retrofit`. A `.git` folder alone is fine.

## 2. Check the machine

- Load `sws:sws-preflight`. No project exists yet, so name the package:
  `npx -p @su-sws/synthetic-web-team sws preflight --format json`
- Verify: run the same command again after installing anything it named.
- It is advisory. If it cannot run or is declined, say so and go on to step 3.

## 3. Interview

- Load `sws:role-strategist` for what to ask and why.
- Ask with AskUserQuestion, a few questions at a time. The answers the installer
  takes are: `siteName`, `unit`, `purpose`, `url`, `recipe`, `businessOwnerName`,
  `businessOwnerEmail`, `techAdminName`, `techAdminEmail`, and four yes or no
  facts: `collectsPersonalData`, `authenticates`, `payments`, `regulated`.
- If AskUserQuestion is not available (a headless run), use only what the
  person already wrote. Do not guess the rest.
- Recipe: each `${CLAUDE_PLUGIN_ROOT}/standards/recipes/<id>/RECIPE.md` opens
  with its status and "When to use this". Say so when the one that fits is a stub.

Stop for the person when any of the four facts is yes (`sws:sws-onboard` on
tier changes, `${CLAUDE_PLUGIN_ROOT}/standards/policy/escalation.md` for the
door), when they need a content backend
(`${CLAUDE_PLUGIN_ROOT}/standards/scope.md`), or when a site may not be the
answer at all (`sws:role-strategist`).

## 4. Run the installer

Load `sws:sws-install`. Put only the answers the person gave into `--answers`.
Leave every unanswered key out. The installer writes a placeholder for an
unanswered owner or URL, and its own default for an unanswered purpose, recipe
or yes or no fact: name those defaults to the person as unconfirmed.

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/wizard/bin/wizard.mjs" init . --json --answers '{"siteName":"...","unit":"..."}'
```

Stdout is one JSON document. Act on it as data:

- `ok: false`: report `error` and `detail`, then stop.
- `counts`: `created` against `unchanged` tells a fresh install from a re-run.
- `conflicts[]` not empty: stop and ask (`sws:sws-install`). Never `--force`
  unless the person said to discard their edits.
- `incomplete[]`: the manifest fields still holding placeholders. Keep the list.
  Ask once more only if the person may have the answers now. Never fill one in.
- `dependency.status`: decides step 8.
- `next[]`: the ordered steps. Steps 5 to 10 carry them out. Where an entry's
  command starts `npx sws`, run it here as `npx --no-install sws`. An
  `optional-` entry is the person's choice: mention it once, run it only if
  asked. Skip `optional-plugin`: this skill is running from the plugin.

## 5. Read the contract the installer just wrote

- Read the `path` of the `read-contract` entry (`AGENTS.md`) in full. The
  session started before the file existed, so it is not in context yet.
- Load `sws:sws-onboard` and orient on `.sws/manifest.yml` (the `orient` entry).

## 6. Prior art, before any code

- Load `sws:sws-prior-art` and follow its lookup order against
  `.sws/standards/prior-art/`. Nothing found is an answer: say so.
- The CLI is not installed yet. After step 8, confirm with
  `npx --no-install sws prior-art find "<what is being built>"`.
- Record what was reused under `prior_art` in `.sws/manifest.yml`.

## 7. Follow the recipe

- Read the `path` of the `follow-recipe` entry
  (`.sws/standards/recipes/<recipe>/RECIPE.md`) and do its steps in order.
- Load the owning skill as each topic comes up: `sws:role-frontend-developer`,
  `sws:sws-decanter`, `sws:role-ux-designer`, `sws:role-content-designer`,
  `sws:role-information-architect`, `sws:role-discoverability`,
  `sws:role-devops`.
- Owner details shown on a page come from `.sws/manifest.yml` only. While they
  are placeholders, leave a visible placeholder and keep it on the list.
- Leaving the recipe: load `sws:sws-diverge`. The reason and the name on the
  record come from the person.

## 8. Install, at the recipe's own install step

- `dependency.status` is `added` or `present`: `npm install`.
- Otherwise, once the recipe has created `package.json`, run the `command` of
  the `add-dependency` entry.
- Verify: `npx --no-install sws version` prints a version. Never run a bare
  `npx sws`; `sws:sws-install` says why.

## 9. Build

`npm run build`. Verify: exit 0 and a build directory.

## 10. Hand over to the fix loop

Load `sws:fix` and follow it from its first step. Come back here when it stops.

## 11. Say what only a person can do

One list, each item with its door from `.sws/standards/policy/escalation.md`:

- every field in `incomplete[]` (step 4) or `manifest.incomplete` (the brief)
- every id in the brief's `manual.ids`, and anything the fix loop stopped on
- the pre-launch checklist in `sws:sws-deploy`, which nothing here has done

Then name the next entry point: the person types `/sws:ship` when they want to
deploy. Give no verdict on whether the site is accessible or compliant, in
either direction. Say what was checked and what was not.
