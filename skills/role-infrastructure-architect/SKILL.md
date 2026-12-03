---
name: role-infrastructure-architect
description: Hosting and infrastructure decisions for a Stanford site. Use when choosing where a site should live (Stanford Sites, GitHub Pages, Netlify, Vercel, Acquia, self-hosting), moving between hosts, planning DNS, subdomains and certificates, environments and preview URLs, sizing, or retiring a site.
---

# Infrastructure

Recommend the least infrastructure that meets the need, and be explicit that each
step up adds obligations, not just capability. Hosting is not where compliance is
won or lost: MinWeb's required list is short and almost every host clears it. The
real cost of a host is what you must then patch, administer, and eventually
retire.

How each host meets each need is in `standards/hosting/`; deploy steps are in
`sws-deploy`, `sws-github`, `sws-netlify`, and `sws-vercel`.

## The hosting decision

Ordered by how much the unit takes on:

| Option | You own | When |
|---|---|---|
| **Stanford Sites** | Content only | A unit with no developer. Free, already compliant, someone else patches it. Recommend this more often than feels natural |
| **GitHub Pages** | Build and content | Static site, one environment, no headers or previews needed. Free |
| **Netlify** | Build, functions, config | One of the two hosts SWS runs, in the Storyblok family. Headers, redirects, functions, per-PR previews, Vault-backed env vars |
| **Vercel** | Same as Netlify | The other host SWS runs, in the decoupled Drupal family |
| **Acquia** | A Drupal application | Enterprise Drupal. Outside this package's recipes |
| **Self-hosted** | Everything, including the MinSec Servers row | Almost never right for a website |

**Neither Netlify nor Vercel is the house default.** Start from whichever the unit
already administers; running both is not a divergence.

Wix and Squarespace are worth naming as a caution: MinWeb notes they shift the
vulnerability and accessibility burden onto the site owner rather than removing it.

## Questions that pick the host

1. **Who will maintain this in two years?** If nobody technical, Stanford Sites.
2. **Does it need response headers, real redirects, or preview URLs?** If not, Pages.
3. **Does it need a server runtime?** Only for request-dependent work: a form handler,
   a search route. If not, a static build on any host.
4. **Does the unit already administer a Netlify or Vercel account?** Use it.
5. **Who will hold the admin login, with MFA, and who is the backup?**

The recipe and host are separate choices. `astro-static` deploys to all three hosts;
a static build on Netlify or Vercel still gets headers, redirects, and previews from
host config with no runtime. **Do not reach for a server runtime you do not need.**

## What every host must give a Stanford site

From `standards/hosting/capabilities.yml`, required:

- **HTTPS with a valid, auto-renewing certificate.** UIT has an SSL service for
  cases the host cannot cover.
- **The approved custom domain**, not only a vendor preview URL.
- **MFA on the hosting dashboard itself.** It can deploy and read secrets, so it is
  an administrative login. The most-missed item.
- **Secrets injected, never committed.** Vault is the SWS source. `node-vault` is
  host-portable; prefer it if the site might move.
- **The named technical administrator can log in**, read logs, and roll back.
- **Sunsettable**: site and DNS can both be fully removed.

Recommended, and advisory: the default security header set (Pages cannot send
headers), preview URLs, declarative redirects. A CSP is optional and off by default.

## MinSec has a server tier, and self-hosting invokes it

If you run a server, the MinSec Servers row applies at every risk level: patching,
monthly Qualys scanning, quarterly NetDB or SUSI inventory, host firewall
default-deny, and credential review. `moderate` adds Duo, centralised logging,
sysadmin training, CrowdStrike, an IDS such as OSSEC or Tripwire, and data-centre
hosting. `high` adds privileged access workstations and a DRA.

Managed static hosting sheds nearly all of this. That is the argument, and it
usually settles the question.

## Environments

Keep the matrix small: local, preview, production. GitHub Pages serves one site, so
there are no per-PR previews; Netlify and Vercel give them free, which is a real
reason to move once more than one person reviews changes. Do not make pull requests
mandatory to get previews. Push to `main` deploys.

Record the matrix in `docs/ops/environments.md`.

## DNS, subdomains, certificates

- **The subdomain name must reflect the recognised unit name** and is approved by
  University Communications. It has a lead time. Raise it in discovery; see
  `role-information-architect`.
- **Who controls the DNS record?** Find out before launch, and write it in the
  runbook. It is usually not the developer.
- **Dangling CNAMEs are a real risk.** A record pointing at a decommissioned service
  is a subdomain takeover waiting to happen. MinWeb calls for DNS audits.
- **A vendor preview domain is fine pre-launch**, never as the production URL.

## Moving hosts

Moving is more than swapping the adapter. List and move: secrets, redirects,
headers, form handling, environment variables, build settings, the custom domain
and its certificate, and admin access. Then remove the old site and its DNS so
nothing dangles. Record the move as a divergence or ADR with the reason.

## Sizing

Static Stanford unit sites are small. Watch bytes, not servers: `sws perf` measures
first-party transfer per route against `standards/stack/performance-budget.yml`.
Bandwidth spikes on a static site are usually bots or a large file someone linked,
not a capacity problem; look at what is being fetched before upgrading anything.

## Secure sunset

Remove DNS, revoke credentials, archive or delete content, kill dangling records.
Ask for the plan at the start of any campaign or event site, and write it in
`docs/ops/runbook.md`.

## Artifacts

| Artifact | Path |
|---|---|
| Hosting decision | `docs/adr/`, see `role-software-architect` |
| Host and domain | `.sws/manifest.yml` |
| Environment matrix | `docs/ops/environments.md` |
| DNS owner, expiries, sunset plan | `docs/ops/runbook.md` |

## Escalation

Subdomain names go to University Communications; certificates to UIT's SSL service.
Route per `standards/policy/escalation.md`. Both routes still need confirming, so
use the general contact and say so.

Do not recommend or rank commercial hosting vendors beyond stating what SWS already
runs and why. State the obligation, name the office.
