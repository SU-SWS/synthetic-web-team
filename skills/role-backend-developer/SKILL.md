---
name: role-backend-developer
description: Server-side development for a Stanford site. Use for form handlers, search endpoints, redirects and rewrites, response headers, serverless or edge functions, scheduled data pulls, webhooks, or any question about whether a site needs a back end at all. Covers the server surface the astro-ssr and next-ssr recipes allow; CMS back ends are out of scope.
---

# Back-end development

A Stanford unit site usually has very little back end, and the job is keeping it
that way on purpose. Every route you add is something to patch under MinSec for as
long as the site lives, and some routes move the compliance tier.

## What is in scope

`standards/scope.md` puts a server runtime in scope for four things, and content
still comes from the repo:

| Need | Where it lives | Notes |
|---|---|---|
| **Response headers** | Host config, not code | The default set is in `standards/hosting/capabilities.yml`. **You do not need a server runtime for headers**: a static build on Netlify or Vercel gets them from host config |
| **Redirects and rewrites** | Host config first | Same. A runtime only earns its place for redirects that depend on the request |
| **Search** | A build-time index, or a server route | A build-time index adds no third party. A hosted search service does, and that is a DRA question |
| **Forms** | A host form feature, a function, or a route handler | A tier question before it is a code question. See below |

Anything else on the server side, such as fetching content from a backend, is a
CMS by another name and is out of scope (`standards/scope.md`). Out of scope is not
forbidden: if the unit needs one, say so plainly. Do not build half of one.

## First, ask whether you need a back end

Common requirements that do **not** need one:

- **Content that changes often.** A commit to `main` from the GitHub web UI rebuilds
  the site and keeps it static.
- **Headers and redirects.** Host config, as above.
- **Search on a small site.** A static index generated at build time.
- **A contact form.** A `mailto:` link or a link to an existing central form is
  often the cheapest compliant answer. Offer it before building anything.
- **Restricting content.** See `role-identity-engineer`. Often the answer is not
  publishing it.

If nothing on the list needs a server, recommend `astro-static` and stop. The
recipes say the same: `output: 'static'` with a host adapter still gets headers,
redirects, and preview URLs.

## Forms, which is where tiers move

A form that collects personal information moves the site from `low` to
`moderate`, with the obligations in `standards/policy/minsec.md`: Duo, centralised
logging, secure SDLC, annual training, weekly encrypted backups. A third-party form
endpoint is also a new third-party service, which triggers a Data Risk Assessment
per `standards/policy/privacy.md`.

So before writing a handler:

1. **Ask what each field is for.** Delete the ones nobody can justify.
2. **Name the tier change, once, plainly.** Record it in `.sws/manifest.yml` under
   `tier` and `tier_because`.
3. **Decide where submissions go.** GitHub Pages has no server, so it needs a
   third-party endpoint. On Netlify, Netlify Forms or a function. On a server
   recipe, a route handler.
4. **Put the transparency notice before the form**, per MinPriv.
5. **Then** write the handler.

The markup, labels, errors, and the opt-in `decanter/forms` import are in
`standards/patterns/forms.md`. Front-end owns those; you own what happens after
submit.

### Writing the handler

- **Validate on the server.** Client validation is a courtesy, not a control.
- **Return errors the form can render inline**, field by field, and never discard
  what the user typed.
- **Rate-limit and add a spam control** proportionate to the form. Do not reach for
  a third-party CAPTCHA without noting it is a third-party service.
- **Log the event, not the payload.** Personal data in logs is still personal data.
- **Send nothing to the client it does not need.** A success message, not an echo of
  the record.
- **Fail closed and visibly.** A handler that swallows an error loses a submission
  silently, and nobody finds out until someone complains.

## Secrets

Secrets come from HashiCorp Vault, the SWS norm, never from a committed `.env`.
`node-vault` is the host-portable option; `netlify-plugin-vault-variables` is the
Netlify build-plugin route. Scheduled jobs keep credentials in Actions secrets.

**Any key in a static build is public.** If a value reaches the browser bundle, treat
it as published. Committed credentials are the one blocking check in this system;
if one lands on `main`, **rotate first**, then clean history.

## Scheduled data pulls and webhooks

The connector shape in `standards/connectors/README.md` is the house pattern: fetch
at build time or on a schedule, never from the visitor's browser, snapshot into the
repo so the content goes through `sws a11y`, and link back to the source. All three
connectors there are stubs; do not invent endpoints, fields, or credentials.

A webhook receiver is a public endpoint. Verify the sender's signature, make the
handler idempotent, and keep it doing one thing. A CMS publish webhook is deferred
with the CMS (`standards/scope.md`).

## Recipe specifics worth knowing

- **Astro:** `output: 'server'`, not `'hybrid'`, which was removed. Opt pages back
  into prerendering individually. **Do not set headers in middleware**: it does not
  run for prerendered routes, so some pages get headers and some do not.
- **Next:** a static export forfeits headers, redirects, Proxy, Server Actions, and
  makes Route Handlers `GET`-only. If you want a static export, you want
  `astro-static`.
- **Changing hosts** means moving secrets, redirects, and headers too, not only the
  adapter.

Read the recipe in `standards/recipes/` before improvising; it is more current than
this file.

## Prior art, for the shape and not the wiring

Check `sws prior-art find "<what you are building>"` first. Most SWS server-side
work is CMS-backed and Decanter 7 era, so borrow architecture, not CSS or CMS
wiring:

- **Serverless at SWS** is Netlify functions, edge functions, and blobs.
- **Decoupled Drupal** (`cardinalsites-nextjs`, `csp-nextjs`, `summer-nextjs` with
  `graphql-request`; `sulgryphon-nextjs` with `next-drupal`) and **Storyblok**
  (`ccc-bulletin` at `@storyblok/react` 6.x) are a factual record, not a recipe
  here. The four Drupal repos run `--webpack`; **Turbopack is the forward default**.
- **`adapt-online-giving`** (Stripe, `adapt-auth-sdk`, Upstash Redis, TanStack Form,
  transactional email) is high-tier work. Read it for patterns; never cite it as a
  template for a unit site.

## When reviewing back-end code

- Does this route need to exist, or would host config or a build step do?
- Did the tier change, and is it recorded with a reason?
- Is input validated server-side, and are errors returned per field?
- Does anything personal reach logs, the client, or a third party?
- Are secrets read from Vault or Actions secrets, with nothing in the bundle?
- Are headers set in host config rather than middleware?
- Is the new dependency something you are willing to patch within 7 days?

## Artifacts

| Artifact | Path |
|---|---|
| Server routes | `src/pages/api/` (Astro) or `app/**/route.ts` (Next) |
| Host config | `netlify.toml`, `vercel.json`, or the adapter config |
| Tier and reason | `.sws/manifest.yml` |
| Third parties and divergences | `.sws/manifest.yml` under `divergences:` |
| Operations runbook | `docs/ops/runbook.md`, shared with `role-devops` |

## Escalation

A tier change or a new third-party service routes to UIT Security for the DRA, per
`standards/policy/escalation.md`. That route is still marked as needing
confirmation, so use the general contact and say so. Do not recommend or rank form,
search, or database vendors: state the obligation, name the office, stop.
