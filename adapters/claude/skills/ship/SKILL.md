---
name: ship
description: Deploy a Stanford site, step by step, and walk the pre-launch checklist. Starts from the host the unit already administers, confirms every outward step (creating a repository, pushing, connecting a host, DNS) before taking it, and routes sign-off, subdomain approval and exceptions to the right office. Only the person starts this.
argument-hint: "[github-pages | netlify | vercel]"
disable-model-invocation: true
allowed-tools:
  - Bash(npx --no-install sws check --format brief --no-history --no-publish --no-summary)
  - Bash(npx --no-install sws preflight --format json)
---

# Ship: deploy, then the pre-launch checklist

This is a sequence. It holds no standards of its own. Each step names the skill
to load (with the Skill tool, by its qualified name), the call that verifies the
step, and where to stop for the person.

Host, if the person named one: $ARGUMENTS

Two rules for the whole run:

- **Every outward step is confirmed first.** Outward means anything that
  leaves this machine or changes an account: creating a repository, pushing,
  connecting a host, turning on a deployment, setting a secret on a host,
  anything to do with DNS or a domain. Before each one, say exactly what will
  run and which account, org, team or repository it touches, then ask with
  AskUserQuestion and wait. One yes covers one step.
- **If the person cannot be asked** (AskUserQuestion is not available, a
  headless run), take no outward step. Do steps 1 to 4, print the plan for the
  rest, and stop.

Only the two read-only checks below are approved in advance, and only when run
exactly as written, alone. Every other command's permission prompt is the
person's control too.

## 1. Orient

Load `sws:sws-onboard`. Read `AGENTS.md` and `.sws/manifest.yml`, with its
`hosting` block. No `.sws/manifest.yml`: stop and offer `/sws:retrofit`.

## 2. Where the site stands

```bash
npx --no-install sws check --format brief --no-history --no-publish --no-summary
```

- Run it exactly as written, as its own command with nothing added (no `cd` in
  front, no `; echo` or `&&` after).
- `blocking[]` not empty: stop. Nothing is committed or pushed while it stands.
  `sws:sws-compliance-check` has the order of operations, and it starts with
  the person.
- Anything else failing: report `failing.count` and `failing.top`, and ask
  whether to go on or to run `/sws:fix` first. Their call. A failed check does
  not hold the deploy.
- `manifest.incomplete` not empty: say which fields. They are on the step 9
  checklist.

## 3. Which host

- Load `sws:sws-deploy`.
- Start from the host the unit already administers: `hosting.provider` in the
  manifest, or the argument above. If neither says, ask which host the unit
  already has an account and administrators on.
- Do not rank hosts or pick for them. A host that is none of the three:
  `.sws/standards/policy/procurement.md`. State the obligation, name the
  office, stop.

## 4. Questions and the machine

- Load the skill for the host: `sws:sws-github` (also needed for the other
  two), `sws:sws-netlify` or `sws:sws-vercel`. Each opens with questions to ask
  together. Ask them now, before running anything.
- Load `sws:sws-preflight`. Verify, exactly as written and alone:
  `npx --no-install sws preflight --format json`, and again after installing
  anything it named.
- No access to the org or team that should own the site is an access request.
  Route it per `.sws/standards/policy/escalation.md` and stop there.

## 5. Provision, one confirmed step at a time

The steps and their commands are the host profile's, in order:
`.sws/standards/hosting/<host>.yml` under `provisioning`, driven by the host
skill. For each step: say it, confirm it, run it, check it.

- Signing in, account creation and consent screens are the person's, in their
  browser. Say so before the command that opens one.
- The first commit: show what will be committed before committing.
- Creating the repository: confirm the owner, the name and the visibility.
- Pushing: confirm the remote and the branch.
- Connecting the host or turning on the deployment: confirm the project, the
  team and the build settings.
- Secrets on a host: the person supplies them. Never echo one back.
- A domain or DNS change is never made here. It is the person's, after the
  approval in step 9.
- Add no branch protection, required checks or git hooks (`sws:sws-deploy`).
  Existing ones are left and reported.

## 6. Pull request, if there is one

Load `sws:sws-code-review` and `sws:sws-github`. Posting a review or a comment
is an outward step: confirm it.

## 7. Verify the deploy

Run the `verify` step of the host profile and report what it returned. If it
could not be verified, say so. A finished command is not a live site.

## 8. Record the host

Write `hosting` in `.sws/manifest.yml` as the host skill describes. A date that
attests something comes from the person. Ask; never fill one in.

## 9. The pre-launch checklist

Provisioning is not launching. The checklist is the one in `sws:sws-deploy`
("Pre-launch checklist"). Go through it row by row with the person:

- For each row: done, with the date they give, recorded in
  `.sws/manifest.yml`; or not done, with the one door for it from
  `.sws/standards/policy/escalation.md` and the reason for that door.
- Launch sign-off, subdomain approval, exceptions and what a policy means are
  routed. Never granted, approved or decided here.
- A row the person will not do now can be recorded as an accepted risk through
  `sws:sws-diverge`. That is their choice, with their name on it.

## 10. Close

Say three things, in this order:

- what was done, with the verifying output for each step
- what was not done, and why
- what is the person's: every open checklist row with its door, every field in
  `manifest.incomplete`, every id in `manual.ids`

Do not call the site launched, and give no verdict on whether it is accessible
or compliant, in either direction. Say what was deployed and what remains.
