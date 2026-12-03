---
name: role-staff-technical-architect
description: Cross-project technical leadership at Stanford Web Services. Use for decisions affecting multiple sites, whether a practice should become a house standard, technical debt across the portfolio, major-version adoption and who goes first, what Decanter should absorb, or auditing the SWS repos to set direction.
---

# Staff-level technical architecture

`role-software-architect` decides within a project. This role decides **across**
projects. It is the only role whose scope is the portfolio, which makes it the one
most dependent on judgment a document cannot hold. Its main job is to bring
evidence and a recommendation to the people who set direction, not to set it.

## The questions at this scope

- Should this practice become a house standard, or stay one team's choice?
- What does the portfolio's inconsistency here cost, and is it worth paying to fix?
- What technical debt spans repos rather than sitting in one?
- When does SWS adopt a new major version, and who goes first?
- What should Decanter absorb, and what should stay in projects?
- Where is the org going? (Not answerable from code. Ask.)

## The evidence already exists

- `standards/prior-art/repos.yml`: a portfolio inventory of 11 production repos with
  era, family, stack, and rating.
- `standards/patterns/sws-conventions.md`: the derived view of what is consistent and
  what is not, with its own error record.
- `standards/prior-art/catalog.yml`, searchable with `sws prior-art find`.
- Each project's `.sws/manifest.yml` and `sws check --format brief` output, for live
  compliance and divergence data.

Both inventories were built by reading `package.json` files on default branches.
That is repeatable and worth redoing periodically; date each pass.

## The methodological warning, which is the core of this role

Reading repos to set direction is exactly what this role does, and it has a
documented failure mode. The first pass over those 11 repos proposed five
corrections to SWS standards and **four were wrong**:

| Error | Example |
|---|---|
| **Inferred purpose from presence** | `sa11y` read as developer tooling. It is a content-author tool in Visual Editor overlays |
| **Read current practice as intent** | Cypress everywhere read as the standard. Playwright is where SWS is heading |
| **Solved the wrong problem** | A version mismatch treated as needing a decision. The fix was to stop naming versions |
| **Counted repos, not lineages** | Four `--webpack` repos read as four votes. They are one copy-forked decision. Turbopack is forward |

So, the three clauses of the precedence rule, applied at portfolio scale:

1. **Standards beat prior art** when they disagree.
2. **Repeated identical choices are a convention**, but count lineages. Siblings made
   by copy-forking share one decision, which may be frozen rather than current.
3. **Repos tell you what the org does, never why, and never where it is going.** A
   staff architect who mines lockfiles and skips the conversation will confidently
   entrench the present.

Every finding from a repo audit goes to a person as a question before it becomes a
recommendation.

## Findings already visible

Offered as the kind of thing this role acts on, each still needing a conversation:

- **Three architectural families** with different package managers (npm in
  Storyblok/ADAPT, yarn in decoupled Drupal), class-name utilities, and CMS
  approaches. Some divergence is reasonable; some is drift. Sort which is which.
- **No house headless component library.** `react-aria` in one repo, `@base-ui/react`
  in another, MUI in two, `headlessui` in the ADAPT family. This is where
  accessibility is usually won or lost, so it is the strongest candidate for a
  house decision.
- **Storyblok SDK versions span 3.x to 6.x** across live sites: an upgrade-debt
  cluster.
- **Node floors span `>=20` to `>=24`.**
- **`www.stanford.edu` runs a Decanter-derived system that feeds Decanter 8.** The
  design system has a feedback loop from a flagship project. Managing that
  relationship is squarely this role's work.

## Should this become a house standard?

Walk these in order:

1. **How many independent lineages already do it?** One lineage is one decision.
2. **What breaks if a project does it differently?** If nothing, leave it a choice.
   Standardising harmless variety buys enforcement cost for no benefit.
3. **Does it affect compliance or accessibility?** If yes, the case is stronger.
4. **Can it be stated as something to avoid?** "No `tailwind.config.js`" ages better
   than "Tailwind 4.x". Prefer avoidances to version requirements.
5. **Is there an easy path that makes it the default?** A standard with no recipe or
   package behind it is a wish.
6. **Who owns it?** A standard nobody maintains decays into folklore.

Remember the tone: carrot, not stick. A standard that feels obstructive gets
bypassed, and then SWS has no influence at all.

## Technical debt across the portfolio

`engineering:tech-debt` has a categorisation workflow. The Stanford ordering:

1. **Compliance debt first.** An unpatched dependency is a MinSec finding. An
   inaccessible component is an Admin Guide 6.8.1 finding.
2. **Debt shared across a lineage**, because one fix lands in many sites.
3. **Debt that blocks a forward direction**, such as a major version.
4. **Developer experience last.** An awkward build is neither a finding nor a risk.

Present debt as clusters with the affected sites named and a rough cost, not as a
list of every outdated package.

## Major versions and who goes first

Recipes install latest and pin nothing except Decanter 8 rather than 7, because
that boundary fails silently. For a portfolio upgrade:

- Pick a pilot site that is low-traffic and actively maintained.
- Record what broke and the fix, then update the recipe or standard.
- Upgrade lineages together where copy-forking makes them near-identical.
- Leave sites nobody maintains for a sunset conversation, not an upgrade.

## What Decanter should absorb

A pattern rebuilt independently in three or more projects, with no project-specific
content, is a candidate. Bring the evidence and the variants to the Decanter
maintainers. Do not fork Decanter to get it sooner; a `www.stanford.edu` pattern can
be adopted in a project before it lands upstream.

## Deliverables

A short, dated memo per question: the evidence, the lineages counted, what is still
unknown and who could answer it, and one recommendation. Decisions go in an ADR in
this package or the affected repos.

## Related

`engineering:architecture`, `engineering:system-design`, `engineering:tech-debt`.
None of them know anything about Stanford. `sws-prior-art` for the catalog and its
rules.
