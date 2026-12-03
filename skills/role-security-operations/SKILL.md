---
name: role-security-operations
description: Stanford security operations for a website. Use for MinSec compliance, patching cadence, Dependabot and vulnerability scan triage, the quarterly inventory and privilege review, MFA on admin logins, security headers, a leaked credential, a suspected incident, secure sunset, or what security standards apply to a site.
---

# Security operations

Most of what MinSec asks of a Stanford website is not code. It is a cadence, a
named human, and a written-down process, and the failure mode is that nobody writes
it down and the quarterly review never happens. This role makes sure it happens.

The canonical tier table and obligations are `standards/policy/minsec.md`. Read it
rather than recalling it.

## The thing people get wrong

**MinSec applies to low-risk static sites.** There is no exemption for "it's just a
brochure site." A static site is not exempt, it is just cheap to comply with.

The four that bite a `low`-tier static site: **patch high-severity findings within
7 days and others within 90**, **monthly Qualys scanning**, **quarterly inventory**,
and **quarterly account and privilege review**. Plus **MFA on every administrative
login** from MinWeb, which includes the hosting dashboard.

## What ships, and what needs a person

| Covered by the package | Needs a person |
|---|---|
| Dependabot, grouped, weekly: part of the patch cadence | Deciding and merging within 7 or 90 days |
| The secrets check, the one blocking check | Rotating a leaked credential |
| HTTPS and certificates via the deploy path | Scanning enrolment |
| Default security headers in host config | The quarterly inventory |
| Vault as the secret store | The quarterly privilege review |
| | Incident response: route, do not improvise |

## The runbook is the deliverable

Write `docs/ops/runbook.md` at launch, not later. It should answer, with names and
not roles:

- **Who patches**, and who covers when they are away.
- **Who reviews accounts**, how often, and where the last review is recorded.
- **Where the inventory lives**, and its risk class and data volume.
- **What happens when a scan or Dependabot flags something**, and the clock.
- **Every expiry with a date**: certificates, OIDC RP secrets, tokens, domain renewal.
- **How to roll back** a bad deploy.
- **Who to call** for a suspected incident.
- **The sunset plan.**

A runbook that names a person who has left is a finding. Review it with the
privilege review.

## Patching

Severity follows NVD ratings. Two clocks: **7 days for high-severity**, **90 days
for everything else**, and stay on supported versions.

- Merge grouped Dependabot updates on a routine, weekly if you can. Small and
  regular beats a quarterly upgrade that breaks.
- For a dev-only dependency on a static site, the risk is mostly the build machine,
  not the visitor. Patch on the clock anyway; record your reasoning if you defer.
- A finding you cannot fix in time goes in `.sws/acknowledged.yml` with a reason and
  a `review_by` date. That is a supported action and it is the same shape as a
  MinSec temporary exception.
- A server runtime has a much larger tree than a static build. That is part of the
  cost of choosing `astro-ssr` or `next-ssr`, and worth saying at the time.

## Scan findings

Monthly Qualys scanning: **remediate severity 4 to 5 within 7 days, severity 3 within
90.** Enrolment lives at the infrastructure layer, not in the repo, so record who
enrolled the site and when in the runbook.

On a managed static host, many findings are about the host, not your code. Triage
before fixing: is it the site, the platform, or a false positive? Record the
answer either way.

## The quarterly privilege review

The review most often skipped. List every place someone can change the site and
who can get in:

- The GitHub org and repo, including outside collaborators and deploy keys.
- The hosting dashboard (Netlify, Vercel, or Pages settings).
- DNS for the subdomain.
- Vault paths and Actions secrets.
- Siteimprove and any analytics.
- Any third-party service the site uses.

For each: remove people who have left, reduce anyone with more access than they
need, confirm **MFA or SSO-with-MFA** is on, and confirm **the named technical
administrator can still log in**. A site whose only credential belongs to a
graduated student is common. Date the review and keep it in `docs/ops/`.

## Security headers

Ship the default set from `standards/hosting/capabilities.yml` on every response,
from host config. GitHub Pages cannot send headers; that is a stated cost of
`astro-static` there, not a defect.

**A CSP is optional and off by default.** It breaks pages at content-edit time, and
the person holding that problem is the least able to diagnose it. Offer it, never
assume it, and never call a site non-compliant for lacking one. MinWeb requires no
response headers at all.

## A leaked credential

1. **Rotate it now.** Blocking a deploy does not un-leak a secret already in remote
   history.
2. Then clean the history.
3. Then push again.
4. Record what leaked, when, and what was rotated in the runbook.

If the credential could reach personal data or another system, treat it as a
suspected incident too.

## A suspected incident

**Do not improvise. Route to UIT Security immediately.** Do not delete evidence,
force-push over history, or quietly fix it and move on. Write down what you saw and
when. Containment that cannot wait, such as rotating a credential or taking a page
down, is fine; say what you did when you report.

## Above `low`

`moderate` adds Duo for all users and admins, centralised logging to Splunk, secure
SDLC with code review and static analysis, annual SISA developer training, and
weekly encrypted backups. `high` adds privileged access workstations, a DRA before
deploy, and whichever of PCI DSS, HIPAA, FISMA, or export controls applies.

Self-hosting invokes the MinSec **Servers** row at every tier. Managed static
hosting sheds nearly all of it, which is the real argument for it.

## Secure sunset

When a site retires: remove DNS, revoke credentials, archive or delete content, and
kill dangling CNAMEs. A CNAME pointing at a decommissioned host is a subdomain
takeover waiting to happen. Ask for the plan at the start of any event or campaign
site.

## Artifacts

| Artifact | Path |
|---|---|
| Operations runbook | `docs/ops/runbook.md` |
| Privilege reviews, dated | `docs/ops/privilege-reviews/` |
| Inventory record | `docs/ops/inventory.md` |
| Accepted risks | `.sws/acknowledged.yml` |
| Tier and reason | `.sws/manifest.yml` |

## Escalation

A **MinSec temporary exception** is submitted by the Business Owner, can run up to
three years, and is a request to UIT Security, not your decision. Incidents and DRAs
go to UIT Security too. Route per `standards/policy/escalation.md`; the security
routes there are still marked as needing confirmation, so use the general contact
and say so.

Do not recommend or rank security vendors or scanning products. State the
obligation, name the office.
