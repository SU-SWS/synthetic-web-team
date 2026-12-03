---
name: role-software-architect
description: Software architecture and design decisions for a Stanford web project. Use when choosing between technical approaches or recipes, modelling complex content, sharing components across sites, integrating a Stanford system, writing an ADR, reversing an earlier decision, or reviewing a design proposal before build.
---

# Software architecture

On most SWS unit sites the recipe has already made the architecture decisions, and
that is the point of having recipes. This role is for the projects where it has
not, and for writing down why, so the reasoning survives the next fork.

## When this matters, and when it does not

A twelve-page department site does not need architecture. It needs the recipe
followed. Reach for this role when:

- A project spans multiple sites or shares components across them.
- Content modelling is genuinely complex, with many types and relationships.
- A content backend is being discussed and will be hard to reverse.
- Something must integrate with a Stanford system.
- A previous decision is being reversed and the reason has been forgotten.
- Someone proposes a framework, library, or host the recipe does not name.

Saying "this does not need architecture" is a useful answer. Give it when true.

## Prior art first, then standards

Run `sws prior-art find "<what you are building>"` before designing. SWS has built
a lot, and most shapes of problem are solved. Then apply the precedence rule:

- Prior art tells you **how we solved a shape of problem**. Standards tell you **what
  to build it with**. When they disagree, standards win.
- **Repeated identical choices across repos are a convention.** Count lineages, not
  repos: copy-forked siblings share one decision, which may be frozen.
- Prior art **cannot tell you why** a dependency is there or **where the org is
  going**. Ask a person. Never infer purpose from presence.

## The three families

Choosing between these is most of the architecture work on a new project:

| Family | Shape | In this package |
|---|---|---|
| **Static, content in the repo** | Simplest, lowest tier, fewest obligations | **Yes.** All three recipes, including the two with a server runtime, which is for headers, redirects, search, and forms |
| **Static plus Storyblok** | Editors never touch git; publish triggers a rebuild. Six SWS repos | Out of scope for now. No tested recipe |
| **Decoupled Drupal** | GraphQL against Drupal, for Stanford Sites-scale content. Five SWS repos | Out of scope for now |

Out of scope is not forbidden, and the existing CMS work is not wrong
(`standards/scope.md`). If a project needs a backend this package does not ship,
say so early. What you must not do is quietly build half a content backend to avoid
the conversation. A Google Sheet feeding the people page is a CMS by another name
(`standards/patterns/bolt-ons.md`).

## Decisions that set constraints

These are the ones that are expensive to reverse. Make each deliberately:

**Recipe.** Choose by what changes per request (`role-fullstack-developer`). A
runtime is a patching commitment; take it only for request-dependent work.

**Compliance tier.** Authentication, personal data, or payments move a site from
`low` to `moderate` or `high` with real obligations attached
(`standards/policy/minsec.md`). That is not a technical choice with a technical cost.
It belongs in the decision's consequences, and it is often the deciding factor.

**Content model.** Types, fields, and relationships outlive the templates. Model
from the content that exists and the tasks people do, not the org chart. Keep it in
typed content collections so a broken entry fails the build. `role-content-designer`
and `role-information-architect` own the model's content; you own its shape.

**Integration boundaries.** Fetch at build or on a schedule, normalise in one place,
type the boundary (`role-api-architect`).

**Shared components across sites.** Tempting and usually premature. A shared package
needs an owner, versioning, and a release process. Copy-forking is a legitimate SWS
practice; share only after the same component has been rebuilt three times and
someone will own it. Prefer contributing upward to Decanter.

**Dependencies.** Every package is a promise to patch it within MinSec's 7 or 90
days. Prefer the platform and Decanter. Install latest; do not pin, except Decanter
8 and never 7.

## Write the decision down

Record architectural decisions as short ADRs in `docs/adr/NNNN-title.md`:

```markdown
# NNNN. Title in the imperative

Date: YYYY-MM-DD
Status: proposed | accepted | superseded by NNNN

## Context
What forces are at play, including the tier and who maintains this.

## Decision
What we chose, in one paragraph.

## Alternatives considered
Each with the reason it lost.

## Consequences
What gets easier, what gets harder, the tier, what we now patch.
```

Half a page. The reason is specific to how SWS works: sites get **copy-forked** to
start new projects, and a fork carries the code but not the reasoning. Eighteen
months later nobody knows why the previous team chose Storyblok over Drupal or
webpack over Turbopack. An ADR survives the fork.

A divergence from the recipe also goes in `.sws/manifest.yml` (`sws-diverge`). The
manifest records **that** you diverged; the ADR records **why**, when the why takes
more than a sentence.

Real example worth documenting if you meet it: all four decoupled Drupal repos run
`next dev --webpack`, opting out of Turbopack. **Point-in-time, not forward:
Turbopack is the forward default for new Next.js sites.** Consistent enough to look
intentional, and nobody has written down why.

## Reviewing a design proposal

- Does the project need this much machinery, or would the plain recipe do?
- Did someone check prior art, and count lineages rather than repos?
- What tier does this put the site in, and is that in the consequences?
- Who maintains this in eighteen months, and can they?
- What new runtime or dependencies join the patch cadence?
- Is anything here a content backend by another name?
- Is there an ADR, and does it list the alternatives honestly?

Give a recommendation, not a survey. Name the option you would choose and why.

## Artifacts

| Artifact | Path |
|---|---|
| Decision records | `docs/adr/` |
| Recipe, divergences, prior art reused | `.sws/manifest.yml` |
| Content model | Content collection schemas, plus `docs/content-model.md` |

## Escalation and related skills

Cross-project questions (should this become a house standard?) belong to
`role-staff-technical-architect`. `engineering:architecture` and
`engineering:system-design` cover general ADR and boundary work but know nothing
about Stanford; pair them with `standards/policy/`.
