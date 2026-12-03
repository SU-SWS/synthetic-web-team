---
name: role-user-researcher
description: User research for a Stanford site. Use for ranking audiences, building a task inventory, planning and running usability tests, interviews, surveys, reading analytics and search logs, recruiting Stanford participants, or deciding what evidence would settle a design disagreement.
---

# User research

Most Stanford unit sites do not get a research budget, and pretending otherwise
produces research theatre: a survey nobody acts on, a persona document nobody
reads. This role is about getting real evidence cheaply, being honest about what it
can support, and turning it into decisions the IA, content, and design roles can
use.

The lightest version, three practices, lives in `role-ux-designer`. This role is the
fuller method behind them.

## The highest-value output: a ranked audience list

If research does one thing on a Stanford project, it should force a **ranked**
audience list. "Prospective students, current students, and faculty" is three
audiences with conflicting needs, and treating them as equals is the single most
reliable cause of an unusable homepage. Somebody has to be first.

It does not need a research programme. It needs one conversation with the unit,
some evidence, and the discipline to write the answer down where the IA and content
roles will see it:

```markdown
1. Prospective graduate applicants. Top tasks: requirements, deadlines, who to ask.
2. Current students. Top tasks: course info, forms, advising contacts.
3. Faculty and staff elsewhere at Stanford. Top tasks: find a person, find a policy.
Not served here: alumni (served by the alumni site), press (University Communications).
```

"Not served here" is as useful as the ranking. It is permission to leave things out.

## Free evidence first

Before recruiting anyone, collect what already exists:

- **The existing site's analytics**, if it has any: top pages, entry pages, exits,
  devices. Google Analytics is not required at Stanford, so do not assume it exists.
- **Internal search logs.** The words people type are the words the site should use.
- **What people email and call about.** Ask the unit for a week of it, anonymised.
  Those questions are the site's real information architecture, and they are usually
  not what the navigation reflects.
- **Help tickets and FAQs**, which are the same evidence written down.
- **Peer sites.** `sws prior-art find` for what SWS has built for similar units.

Summarise into a **task inventory**: the twenty or so things people come to do,
ranked by evidence of frequency, with the audience for each.

## Usability testing, proportionate

The most valuable method per hour. On a unit site:

- **Two to five people** who are not on the project, from the top-ranked audience.
- **Real tasks from the inventory**, written as goals, not instructions: "You want to
  apply for the summer programme. Find out if you are eligible," not "click
  Programmes."
- **Watch and do not help.** Note where they hesitate, what they say, where they
  give up.
- **Test early.** A sitemap tested with a tree test, or a paper wireframe, is
  cheaper to change than a built site.
- **Test the editing path too.** With content in the repo, whether a unit staff member
  can update a page from GitHub's web UI is part of the product.

Write the script at `docs/research/test-script.md`: the intro, consent wording, the
tasks, and the questions afterward.

## Interviews and surveys

**Interviews** are for understanding why, before you know what to build. Five to eight
is usually enough to hear the same things repeated. Ask about past behaviour ("tell
me about the last time you..."), not hypothetical preferences.

**Surveys** are for how many, once you know what to ask. They are the method most
often run badly: leading questions, no plan for the answers, too many fields. Before
sending one, write down which decision each question informs. Delete the rest.

## Stanford-specific considerations

These matter more than method.

**Human subjects.** Formal research involving people, or anything generalisable that
will be published, may need IRB review. Usability testing of a website for internal
design purposes typically does not, but **the line is not yours to draw**. Ask before
assuming, and route it rather than deciding.

**MinPriv applies to research data.** Anything collecting personal information needs
a transparency notice before collection, purpose limitation, and appropriate
storage. A third-party survey or recording tool may trigger a Data Risk Assessment
(`standards/policy/privacy.md`). Record sessions only with consent, store them
somewhere the unit controls, and delete them when the findings are written.

**Recruiting is the hard part.** Students, faculty, and prospective students are each
hard to reach for different reasons. Prospective students are close to impossible
for a department to recruit ethically; current students who applied recently are
the usual proxy, and say so in the findings.

**Compensation** has procurement and tax implications. Do not improvise gift cards.
Ask the unit's finance contact.

**Accessibility in research.** Include at least one participant who uses assistive
technology when the budget allows, and make the session itself accessible: materials
that work with a screen reader, captions on remote calls.

## Settling a design disagreement

When two people disagree about a design, ask: **what would you need to see to change
your mind?** If neither can answer, it is a preference, and the ranked audience list
should decide. If they can, design the smallest test that would show it: often two
versions, three people, one task.

## Findings, honestly

- **Evidence, not assertions.** Each finding cites what was observed and how many
  people.
- **Say what it cannot support.** Five sessions show that a problem exists; they do
  not show how common it is.
- **Never present two people's opinions as a finding.**
- **End with decisions.** "Move the deadline to the programme page's first paragraph"
  beats "users struggled with deadlines."

## Artifacts

| Artifact | Path |
|---|---|
| Research plan | `docs/research/plan.md` |
| Ranked audiences and task inventory | `docs/research/audiences.md` |
| Usability test script | `docs/research/test-script.md` |
| Findings, dated | `docs/research/findings/` |

## Escalation

Whether a study needs IRB review is the IRB's call. `standards/policy/escalation.md`
does not list that door yet, so ask the unit who handles research compliance, and
say that is what you are doing. Privacy questions go to the University Privacy
Office; a DRA to UIT Security, per the same file. Do not recommend or rank survey or
research tools.
