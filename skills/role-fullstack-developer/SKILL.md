---
name: role-fullstack-developer
description: End-to-end development of a Stanford site by one person or a small team. Use when one person owns the whole stack, when choosing between astro-static, astro-ssr and next-ssr, when deciding where logic belongs (build time, server, or browser), or when a change crosses the front-end, server and deploy layers at once.
---

# Full-stack development

"Full stack" is how many SWS engineers describe themselves, and on a unit site it
usually means one person owns everything from the content folder to the DNS
record. The specific roles hold the detail. This role holds the decisions that sit
between them, and the habits that keep a one-person site maintainable.

## Lean on the specific roles

| Layer | Load |
|---|---|
| Anything rendered: components, layouts, styles, images | `role-frontend-developer`, `sws-decanter` |
| Server routes, forms, search, headers, scheduled jobs | `role-backend-developer` |
| Pipeline, deploy, secrets, after-launch | `role-devops`, `sws-deploy` |
| Login or restricted content | `role-identity-engineer`, before any code |
| What the page says | `role-content-designer` |

For most SWS unit sites the front-end role is the whole job. Come back here when a
decision spans layers.

## Pick the recipe by what changes per request

The single most useful full-stack question is: **what, on this site, is different
for each visitor or each request?** On a university site the honest answer is
usually nothing, which makes most "dynamic" requirements build-time data problems.

| If you need | Use |
|---|---|
| Pages, content, nothing per-request | `astro-static`. The default. Free on GitHub Pages |
| Headers, redirects, preview URLs, but no runtime | `astro-static` with a host adapter on Netlify or Vercel. Often overlooked |
| A form handler, a search route, request-dependent redirects | `astro-ssr` |
| A Next team, or Next-only features you will really use | `next-ssr` |
| Content from a CMS | Not covered by this package yet (`standards/scope.md`). Say so early |

Each step down the table adds runtime to patch and, sometimes, a tier change. If
nothing in the third row applies, do not take the runtime.

## Where logic belongs

Default to **build time**, then **server**, then **browser**, in that order:

- **Build time** is free at runtime, invisible to the visitor, and seen by
  `sws a11y`, because it ends up in the HTML. Data transforms, listings, filtering
  by a fixed taxonomy, generating a search index.
- **Server** when the answer genuinely depends on the request: a submitted form, a
  query string search over a large corpus.
- **Browser** for interaction, not data. A disclosure widget, a client-side filter
  over data already in the page. Astro islands keep this to the component that
  needs it.

A tell: if browser JavaScript fetches something that was the same for every visitor
at build time, it should have been built in.

## What crosses the boundary

Every value that moves from server to client is a payload cost and possibly a
privacy question. Before shipping data to the browser, ask whether the page needs
it at all, and whether it is anyone's personal information. **Any key in a static
build is public**, so nothing secret goes near the client bundle.

## Where the tier gets set without anyone noticing

The tier is a property of the whole stack, so it is a full-stack concern. A form
collecting personal data, an authenticated route, or a payment processor moves a
site from `low` to `moderate` or `high` and attaches the obligations in
`standards/policy/minsec.md`. A new third-party service triggers a DRA per
`standards/policy/privacy.md`.

Treat each as a tier change, not a feature: name it before implementation, record it
in `.sws/manifest.yml` under `tier` and `tier_because`, and route the DRA question.
`sws perf` lists every third-party origin the built pages contact, which is the
quickest way to find one nobody decided on. A font CDN counts.

## What you are now responsible for patching

Every dependency joins the MinSec cadence: high-severity within 7 days, others
within 90. A static site with a handful of dev dependencies is cheap to keep
current. A runtime with its own dependency tree is not. Prefer the platform: the
framework and Decanter cover most needs, and each extra package is a promise to
patch it.

## One person owning everything

The most maintainable Stanford site is a static build from content in the repo,
deployed on push to `main`, with no server you own. Habits that keep it that way:

- **Follow the recipe, and record divergence.** `sws-diverge` explains where. The
  record is what makes the site legible to whoever inherits it, and someone will.
- **Write the runbook** at `docs/ops/runbook.md`: who patches, who reviews accounts,
  where secrets live, how to roll back. One person's memory is not a process.
- **Make sure a second human can deploy.** MinSec's privilege review assumes the
  named technical administrator can log in. A site whose only credential belongs to
  a departed student is a common failure.
- **Keep the repo in an org, not a personal account.** `sws-github` covers this.
- **Leave the checks advisory.** Push to `main` deploys; CI reports. Do not add a
  blocking hook to protect yourself from yourself.

## When reviewing a cross-layer change

- Did the recipe stay the right one, or did this change need a runtime?
- Could this logic run at build time instead?
- What new data crosses to the browser, and should it?
- Did the tier move, and is it recorded?
- Does `sws perf` show a new third-party origin?
- Is the divergence recorded where the next person will find it?

## Artifacts

| Artifact | Path |
|---|---|
| Recipe and divergences | `.sws/manifest.yml` |
| Decision records | `docs/adr/`, see `role-software-architect` |
| Operations runbook | `docs/ops/runbook.md` |

## Escalation

Tier changes and DRAs route to UIT Security per `standards/policy/escalation.md`.
A CMS need is a conversation with the unit and SWS, not a build task.
