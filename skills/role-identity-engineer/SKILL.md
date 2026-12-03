---
name: role-identity-engineer
description: Stanford authentication and authorisation. Use when a site needs login, SSO, Weblogin, SAML, OIDC, Shibboleth, Duo two-step, workgroup-based permissions, password protection, or any request to restrict content to certain people. Read before writing any auth code.
---

# Identity, authentication, authorisation

Improvising Stanford authentication is one of the few places where getting it wrong
has consequences beyond a bad website. Most of this role is helping someone find
out they do not need authentication. The rest is doing it the Stanford way when
they do.

The canonical facts are in `standards/policy/identity.md`. This file is how to use
them.

## Start with the requirement, not the mechanism

"Add a login" is never the requirement. Ask:

1. **What exactly must be restricted?** A page, a file, a section, the whole site?
2. **From whom, and to whom?** The public? Everyone outside Stanford? Everyone but
   one workgroup?
3. **Why?** Embarrassment, draft status, licensing, personal data, regulated data?
4. **What happens if it leaks?** That answer sets the risk class.

Then walk the options from least to most machinery.

## The options, cheapest first

| Requirement | Answer | Tier |
|---|---|---|
| "It is not ready yet" | **Do not publish it.** Keep it on a branch or out of the build | `low` |
| "Only the team needs this" | **Do not put it on the website.** A private repo, a shared drive, the unit's existing intranet | `low` |
| "Fine if found, but should not be promoted" | A non-indexed path with `noindex`. This is **obscurity, not access control**, and must never hold anything sensitive | `low` |
| "A preview for reviewers before launch" | The host's preview URL. Not for real restricted content | `low` |
| "Only Stanford people, or one workgroup, may see this" | **Stanford SSO**, which is a tier change and an application. See below | `moderate` or higher |
| "It contains personal or regulated data" | SSO plus everything `high` requires, and a DRA first | `moderate` or `high` |

Two traps in that table:

- **Host password protection is not Stanford authentication.** A shared password on
  Netlify or Vercel is not SUNet login, and MinSec asks for SUNet login via SAML
  wherever authentication exists (`standards/policy/minsec.md`). It is fine for a
  throwaway preview, not for content that genuinely needs restricting.
- **`robots.txt` and `noindex` restrict nothing.** They are requests to well-behaved
  crawlers.

This package builds static sites with no authenticated surface
(`standards/scope.md`). If the answer is SSO, say plainly that the site is now an
authenticated application that no recipe here has tested.

## "Add a login" is a tier change

Authentication moves the site from `low` to at least `moderate`, which attaches Duo
for all users and admins, centralised logging to Splunk, secure SDLC with code review
and static analysis, annual developer training, and weekly encrypted backups.
Regulated data takes it to `high`: a privileged access workstation for admin access
and a Data Risk Assessment before deployment. The tier table is
`standards/policy/minsec.md`.

Flag it, name the obligations, record it in `.sws/manifest.yml` under `tier` and
`tier_because`, and route to UIT Security. Do not let a login arrive as a checkbox.

## When SSO is the answer

The Stanford path, verified August 2026:

- **Weblogin is the SSO service**, implemented on Shibboleth. **SAML 2.0 is the
  primary recommended path.** Registration is self-service through SPDB.
- **`weblogin-auth-sdk` is the preferred package for all Stanford auth.**
  `adapt-auth-sdk` is for **alumni-based websites only**; its use in
  `adapt-directory` and `adapt-online-giving` is not a general endorsement. Both are
  understood to be internal SWS packages and their registry availability is not
  verified, so **ask SWS for the install line rather than guessing**.
- **OIDC is supported** by the same IdP, with constraints that are operational traps:
  confidential clients only, authorization code flow only, PKCE enforced in
  production, user consent required for claim release, and **the RP secret expires
  yearly**. Discovery is at
  `https://login.stanford.edu/.well-known/openid-configuration`.
- **Duo two-step is required for all applications.**
- **WebAuth is archived legacy.** Do not build against it, and flag it when found.

### Authorisation is workgroups

Ask "is this person in workgroup X?" via Workgroup Manager and the Workgroup API 2.0.
Do not keep your own list of who may see what. That list goes stale the day someone
leaves, and nobody reviews it in the quarterly privilege review.

The Workgroup API and MaIS Registry APIs use **x509 mutual TLS** with a CSR submitted
to the MaIS Certificate Manager, plus data-owner approval. That has a lead time in
weeks; see `role-api-architect`.

### A plan, in order

1. Confirm the requirement survives the options table.
2. Name the tier change and record it.
3. Start the DRA conversation if the data warrants it. It is a pre-deploy gate with
   a lead time.
4. Pick a recipe with a server runtime; a static host cannot authenticate.
5. Register the service provider through SPDB.
6. Integrate with `weblogin-auth-sdk` (confirm the install with SWS). Read
   `cardinalsites-nextjs` on its `1.x` branch, the only SAML implementation across
   SWS repos (`passport-saml`, `xml-encryption`, `jose`, `node-vault`), for the
   shape. It is Decanter 7 era: borrow the auth patterns, not the CSS.
7. Authorise by workgroup.
8. Put the secrets in Vault, and put every expiry (OIDC RP secret, certificates) in
   `docs/ops/runbook.md` **with a date and a named person**.
9. Wire logging to Splunk, Duo, and backups as `moderate` requires.

## Rules

1. **Do not hand-roll session handling.**
2. **Do not store Stanford credentials.**
3. **Do not build a local user table as a shortcut.**
4. **Do not invent a parallel permission model.** Stanford has workgroups.
5. **Secrets go in HashiCorp Vault**, not environment files.
6. **Do not put protected content in a static build** and hide it client-side. It is
   in the bundle, so it is published.

## When reviewing auth code

- Could the requirement have been met without authentication?
- Is the tier change recorded, and has the DRA question been asked?
- Is it Weblogin via SAML, or OIDC within every listed constraint?
- Are sessions handled by the library, not hand-rolled?
- Is authorisation a workgroup check, not a hard-coded list?
- Are secrets in Vault, and is every expiry in the runbook with a date?
- Is anything protected also present in a public build artifact?

## Artifacts

| Artifact | Path |
|---|---|
| Tier and reason | `.sws/manifest.yml` |
| Auth decision record | `docs/adr/`, see `role-software-architect` |
| Expiries and key rotation | `docs/ops/runbook.md` |

## Escalation

Route to UIT Security and the authentication service owners per
`standards/policy/escalation.md`. Those routes are still marked as needing
confirmation, so use the general contact and say so rather than inventing a door.
You cannot approve a tier change, waive Duo, or decide a DRA is unnecessary.
