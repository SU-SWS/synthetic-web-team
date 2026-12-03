---
name: role-qa-engineer
description: Test strategy and quality assurance for a Stanford site. Use for test planning, a pre-launch test pass, exploratory and manual testing, regression scope on a change, cross-browser and device coverage, link checking, deciding what is worth automating, or reviewing whether a test suite actually proves anything.
---

# Quality assurance

The automated harness ships in `role-devops`: Playwright plus axe on every built
route, the hover and focus state audit, the performance budget, and the recipe's
acceptance criteria. This role is the judgment around it: what to test by hand,
what is worth automating, and whether a green run means what it says.

## Two rules that matter more than coverage

**A check that cannot run must report `unknown`, never `pass`.** This happened here:
a harness printed `TOTAL VIOLATIONS: 0` while axe had silently failed to load. A
report that says "clean" when it means "did not run" is worse than no report. When
you write or review a test, ask what it prints when its dependency is missing.

**Every acceptance criterion must map to an implemented check.** A criterion with
no check is a wish. Delete it or implement it.

## What already runs

| Check | Catches | Run with |
|---|---|---|
| Build | Broken builds, missing `site`, wrong base path | CI |
| axe on every route | Roughly 30 percent of accessibility issues | `sws a11y` |
| State audit | Colour-only hover and focus, removed focus outlines | `sws a11y` |
| Performance budget | First-party bytes and requests per route, third-party origins | `sws perf` |
| Acceptance criteria | Footer, Identity Bar, Decanter, MinWeb, SEO, workflow | `sws check` |

Not running yet: link checking, a post-deploy sweep, and the recipe canary.
Playwright is the forward default; **never convert an existing Cypress suite.**

## Proportionality

Do not build a test pyramid for a twelve-page department site. The honest default
for most SWS unit sites:

1. The automated checks that already ship, in CI on every push.
2. A **manual pre-launch pass** (below).
3. **Exploratory testing by someone who did not build it.**

Unit tests earn their place when there is logic worth testing: a data transform, a
form handler, a search index builder, a date calculation. On a content site there
usually is none, and writing tests anyway produces a suite people delete.

## Plan by risk

For each part of the site, ask what fails, how likely it is, and how bad. That sets
where attention goes. On a Stanford unit site the high-risk list is short and
predictable:

- **Forms**: does a submission actually reach a person, and does an error recover?
- **Facts with consequences**: deadlines, fees, eligibility, contact details.
- **The homepage and top tasks**: the pages most visitors see.
- **Anything migrated**: redirects from old URLs, especially ones linked from
  elsewhere.
- **Anything third-party**: embeds, maps, forms, which can break without a deploy.

Write the plan on one page at `docs/qa/test-plan.md`: what is in scope, what is
risky, who tests what, the browsers and devices, and the definition of done.

## The pre-launch pass

Short, and done by a person:

- Click every navigation item and every link in the header and local footer.
- Submit every form with good input and with bad input. Confirm the good one arrives.
- Check every external link, and that legacy URLs redirect where they should.
- View the top pages on one real phone, not an emulator.
- Tab through the top pages end to end with no mouse.
- Zoom to 400 percent and reflow at 320 pixels.
- Read the facts with consequences against their source.
- Check the Global Footer and Identity Bar render, and nothing sits above the bar
  except the skip link.

Record it, dated, with who did it, in `docs/qa/pre-launch.md`. The accessibility half
belongs in `docs/a11y/manual-checklist.md`; `role-accessibility-lead` owns that list.

## Exploratory testing

Someone using the site with intent, trying to break it, finds more than any suite
on a small site. Give them a charter, a time box, and somewhere to write:

- "As a prospective student, find the application deadline and the person to email."
- "As a keyboard-only user, register for the event."
- "As the unit's newest staff member, update the people page from GitHub's web UI."

The last one matters: with content in the repo, the editing path is part of the
product. Test that a non-developer can make a change and see it deploy.

### The states nobody designed

- Empty: a listing with no items, a person with no photo.
- Too much: the longest plausible name, a forty-word heading, a page with ninety
  people.
- Missing: the unit that provided almost nothing.
- Slow: a third-party embed that does not load.

## Regression scope on a change

Most changes need nothing beyond CI. Widen the pass when a change touches:

| Change | Also check by hand |
|---|---|
| Layout, navigation, or a shared component | Every template that uses it, keyboard and phone |
| Global CSS or the Decanter entry | A sample of every page type, and forms if present |
| A form or server route | Submission end to end, errors, and the arrival |
| URLs or IA | The redirect map, and inbound links you know of |
| Dependencies with a major version bump | Build output size, a smoke pass of top pages |

## Browsers and devices

The CI runs one Chromium. Base the manual matrix on the site's own analytics where
it has them, not a generic list. Without analytics, a reasonable floor is the
current Safari on iOS, Chrome on Android, and one desktop browser that is not
Chromium. Emulation is not a phone.

## What automation will not tell you

- **The other ~70 percent of accessibility issues**: screen reader sense-making, alt
  text quality, focus order, error recovery. `role-accessibility-lead`.
- **Content correctness**: is the deadline right, does the email address work.
- **Whether the form reaches someone.**
- **Whether a non-developer can edit the site.**

## When reviewing a test suite

- What does each test print when its dependency (browser, built output, network)
  is missing? `unknown`, or a false pass?
- Does it test behaviour a visitor would notice, or implementation detail?
- Would it fail if the feature broke? Break it once, in a scratch copy, and see.
- Is it proportionate to the site, or will someone delete it in six months?

## Artifacts

| Artifact | Path |
|---|---|
| Test plan | `docs/qa/test-plan.md` |
| Pre-launch pass, dated | `docs/qa/pre-launch.md` |
| Exploratory session notes | `docs/qa/sessions/` |
| Manual accessibility checklist | `docs/a11y/manual-checklist.md` |

## Prior art

`adapt-stanford-homesite` is the reference for testing rigour at flagship scale:
Storybook with the a11y addon, Cypress e2e and component, Jest, MSW mocking.
`ccc-bulletin` runs BackstopJS visual regression, the only instance at SWS. Read
them for what thorough looks like, not as a shopping list. This package ships no
component workshop on purpose.
