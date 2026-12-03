---
name: role-api-architect
description: Data integration and API design for Stanford sites. Use when a site consumes a Stanford data source (events, news, profiles, MaIS Registry, Workgroup API), when designing a build-time fetch or scheduled snapshot, when shaping a small endpoint a site exposes, or when someone asks how to get university data onto a page.
---

# API architecture and data integration

On a Stanford unit site this role is mostly about **consuming** university data
safely, not designing APIs. The house shape is build-time consumption, and the hard
parts are permissions, approvals, and data risk rather than HTTP.

## Default shape: fetch at build, never from the browser

The connector shape in `standards/connectors/README.md` is the starting point for
any external data:

1. **Fetch at build time or on a schedule**, never from the visitor's browser. No
   key reaches the browser, a source outage does not break a page, and the content
   is in the built HTML where `sws a11y` can see it.
2. **Snapshot into the repo.** A scheduled Actions job writes a data file and commits
   it to `main`, which deploys. Every content change goes through the checks.
   Fetching at build without committing is the alternative: fewer commits, no git
   history of the content.
3. **Credentials live in Actions secrets**, never in the repo or the build output.
4. **Link back to the source.** The source stays authoritative.
5. **Permission belongs to the system owner.** Being able to reach an API is not the
   same as being allowed to depend on it.

Whether a snapshot counts as "content from the repo" is an open call for SWS
(`standards/scope.md`). Say that if it matters to the decision.

## Before you integrate: five questions

Ask these in discovery. Each one can delay a launch by weeks if it surfaces late.

1. **What does the page actually need to show?** Fetch that, not the whole record.
2. **Who owns the source, and have they agreed?** If the owner is unknown, use the
   general UIT contact and say so.
3. **What risk class is the data?** Person data is almost certainly Moderate or High
   risk, which changes the tier of anything that stores it.
4. **What authentication does the source require, and how long does access take?**
5. **What happens when the source is down or changes shape?** The build should fail
   loudly or keep the last good snapshot, never publish an empty page.

## Stanford sources

| Source | What is known | Status |
|---|---|---|
| **Events**, events.stanford.edu (Localist) | Public API confirmed reachable | Connector stub |
| **News**, news.stanford.edu | API not yet located | Connector stub |
| **Profiles**, cap.stanford.edu (CAP) | Access not yet confirmed | Connector stub |
| **MaIS Registry APIs** | Account, CourseClass, Person, Privilege and Authority, Student, Workgroup | See below |
| **Workgroup API 2.0** | JSON, at `workgroupsvc.stanford.edu/workgroups/2.0/`, with a UAT equivalent and an AWS API Gateway variant | See below |

None of the connectors is a tested integration. Read the connector file, use what is
known, and **do not invent endpoints, fields, or credentials.**

### MaIS Registry and Workgroup, which surprise people

- **Authentication is x509 mutual TLS**, not an API key and not OAuth. You submit a
  CSR to the MaIS Certificate Manager and the certificate is added as a workgroup
  admin for access.
- **Access requires data-owner approval** plus an intake ticket, with a lead time in
  weeks. It belongs in discovery, not the build.
- **Workgroups are Stanford's authorisation primitive.** You ask whether someone is
  in a workgroup instead of keeping your own list.

Say the mutual-TLS requirement and the approval lead time early. Both routinely
delay launches.

## Designing the integration

- **Type the boundary.** Validate the fetched payload against a schema at build
  time, so a changed upstream fails the build instead of rendering `undefined`.
  `adapt-directory` turns an OpenAPI spec into TypeScript types via codegen, which is
  worth borrowing when a spec exists.
- **Mock the source for local work.** `adapt-directory` also runs a mock server for
  when the upstream is unavailable. That pattern is worth stealing.
- **Keep the last good snapshot.** If a scheduled pull fails, do not commit an empty
  file. Leave the previous one and surface the failure.
- **Normalise once.** Map the source's fields to the site's content model in one
  place, so the templates never see the upstream shape.
- **Store less.** Do not keep person data because it was easy to fetch. Ask what the
  site needs to display.

## If the site exposes an endpoint

Small endpoints on `astro-ssr` or `next-ssr` (a search route, a form handler) are in
scope and owned by `role-backend-developer`. Design notes:

- One job per endpoint, a stable URL, and errors as structured JSON with a useful
  message.
- No authentication you invented. Stanford has workgroups and SSO; see
  `role-identity-engineer`.
- No personal data in query strings, which end up in logs and referrers.

A standalone API with its own consumers is a different project from a website and
outside this package. The `engineering:architecture` and `engineering:system-design`
skills cover general design without Stanford specifics.

## When reviewing an integration

- Is the data fetched at build or on a schedule, and nowhere in the browser?
- Has the source owner agreed, and is that recorded?
- What risk class is the data, and did the tier move?
- Are credentials in Actions secrets or Vault, and absent from the build?
- Does a broken or changed source fail visibly without publishing an empty page?
- Does each item link back to its canonical source?

## Artifacts

| Artifact | Path |
|---|---|
| Data snapshots | `src/data/` |
| Fetch scripts | `scripts/`, so CI can call them |
| Scheduled workflow | `.github/workflows/` |
| Source, owner, and data class | `.sws/manifest.yml` under `divergences:` |

## Escalation

Data access requests route through the source's intake. For a Data Risk Assessment
or an unknown owner, route per `standards/policy/escalation.md`; those routes still
need confirming, so use the general contact and say that is what you are doing.
