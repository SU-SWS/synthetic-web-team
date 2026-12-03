// The brief format: one small JSON document for a reader that has to act.
//
// The full JSON report runs to about 14 KB on a clean site and lists every
// pass. A build, check, fix loop wants the opposite: the score, what is
// failing, why the rest could not be checked, what only a person can settle,
// and what to do next, in a document small enough to read on every turn.
//
// Three rules hold this together:
//
//   - STABLE KEYS. Every top-level key is always present, so a reader never
//     branches on whether a section exists. An empty list is an empty list.
//   - A CEILING, NOT A HOPE. The document is built at decreasing levels of
//     detail until it fits BRIEF_CEILING bytes. Whatever a level leaves out is
//     counted in `dropped`, so a short list never reads as a complete one.
//   - NO SECOND OPINION. Nothing here re-decides a finding. States, weights and
//     the score come from the same run the other formats render; this only
//     selects, groups and orders them.
//
// `next` is data, in the same spirit as the installer's `next[]`: each entry
// names a kind, a command or a path, and why, so the reader can pick the one it
// is able to do. The order is the order to do them in.

import { isOverdue, ACKNOWLEDGED_PATH } from './acknowledged.mjs';

export const BRIEF_SCHEMA = 1;

// Bytes of UTF-8, the whole document. Typical output is well under half this.
export const BRIEF_CEILING = 4096;

// The package that carries this CLI. `npx sws` resolves to it only when it is
// a local dependency: unscoped `sws` on the public registry is unrelated.
const PACKAGE = '@su-sws/synthetic-web-team';

// --no-install, so a project without the local dependency gets an error and
// never a stranger's package.
const SWS = 'npx --no-install sws';

const MANIFEST_PATH = '.sws/manifest.yml';

// --- manifest fields still holding placeholders ------------------------------
//
// The same six fields, names and order the installer reports as `incomplete[]`
// (packages/wizard/bin/wizard.mjs, emitJson). There the test runs on the
// answers given at install time; here it runs on the manifest those answers
// were written into, so the list stays true after the install result is gone.
// An unanswered field is written as null, and an unanswered site name as the
// installer's default.
//
// scripts/validate-brief.mjs installs a project unattended and holds the two
// lists equal, so a field added on one side cannot go missing on the other.
const DEFAULT_SITE_NAME = 'Example Unit';
const blank = (v) => v == null || String(v).trim() === '';

export function manifestIncomplete(manifest) {
  const m = manifest ?? {};
  const out = [];
  if (blank(m.owners?.business?.email)) out.push('owners.business.email');
  if (blank(m.owners?.business?.name)) out.push('owners.business.name');
  if (blank(m.owners?.technical?.email)) out.push('owners.technical.email');
  if (blank(m.owners?.technical?.name)) out.push('owners.technical.name');
  if (m.site?.name === DEFAULT_SITE_NAME) out.push('site.name');
  if (blank(m.site?.url)) out.push('site.url');
  return out;
}

// --- why a finding is unknown, coarsely --------------------------------------
//
// `manual`, `unimplemented` and `crashed` come from structure. The rest are
// read from the detail text the checks write, which is the only place the
// reason exists today; anything unrecognised is `other`, never a guess.
//
// `built` guards the one guess this could inherit: a criterion that produced no
// finding says "usually means ... no build output", and repeating that as fact
// on a project that HAS a build would send the reader to rebuild for nothing.
export function unknownReason(finding, criterion = {}, { built = false } = {}) {
  const d = String(finding.detail ?? '');
  if (String(finding.id).endsWith('.internal-error')) return 'crashed';
  if (criterion.manual) return 'manual';
  if (/^no check implemented yet/.test(d)) return 'unimplemented';
  if (/^no check produced a result/.test(d)) {
    return !built && /no build output/.test(d) ? 'no-build' : 'no-result';
  }
  const status = /did not complete \(([a-z-]+)\)/.exec(d)?.[1];
  if (status) {
    return {
      'deps-missing': 'deps-missing',
      'browser-unavailable': 'browser-missing',
      'no-build': 'no-build',
    }[status] ?? 'incomplete';
  }
  if (/no built HTML found|no build output/.test(d)) return 'no-build';
  if (/has not been run|ha(s|ve) not been measured/.test(d)) return 'not-run';
  if (/predate the current build/.test(d)) return 'stale';
  if (/re-run `sws (a11y|perf)`/.test(d)) return 'incomplete';
  if (/no manifest to read/.test(d)) return 'no-manifest';
  if (/but not installed; run install first/.test(d)) return 'not-installed';
  if (/not a git repository/.test(d)) return 'no-git';
  return 'other';
}

// What each code means, for a reader of this file. The codes are the output:
//
//   no-build         no build output, so page checks could not run
//   not-run          the browser measurement (`sws a11y`, `sws perf`) has not been run
//   stale            browser results predate the current build
//   incomplete       browser results did not complete or do not cover every page
//   deps-missing     browser tooling is not installed in this project
//   browser-missing  the browser could not launch
//   not-installed    a dependency is declared but not installed
//   no-manifest      no .sws/manifest.yml to read
//   no-git           not a git repository, so tracked files cannot be listed
//   unimplemented    no check exists yet, so the points are withheld
//   no-result        no check produced a result
//   crashed          a check threw; `detail` carries the message
//   other            none of the above; `detail` carries the check's own words
const NEEDS_DETAIL = new Set(['crashed', 'other']);

// Reasons a browser run would clear. `sws a11y` and `sws perf` are the only
// commands that produce these results, and the id says which one.
const BROWSER_REASONS = new Set(['no-build', 'not-run', 'stale', 'incomplete', 'deps-missing', 'browser-missing']);
const browserRun = (id) => (id.startsWith('perf.') ? 'perf' : id.startsWith('a11y.') ? 'a11y' : null);

// --- the standards file to read for a criterion ------------------------------
//
// Most specific first: a `contract:` the criterion names, then the file its
// check is written against, then its policy chapter. Relative to the standards
// directory. null when nothing can be derived, which is better than pointing
// at a file that does not answer the finding.
const CHECK_DOC = {
  decanter: 'patterns/decanter.md',
  seo: 'patterns/discoverability.md',
  security: 'hosting/capabilities.yml',
  perf: 'stack/performance-budget.yml',
};
const POLICY_DOC = {
  brand: 'policy/brand.md',
  accessibility: 'policy/accessibility.md',
  minweb: 'policy/minweb.md',
  minsec: 'policy/minsec.md',
  minpriv: 'policy/privacy.md',
};

export function standardFor(criterion = {}) {
  if (typeof criterion.contract === 'string' && criterion.contract.trim()) {
    return criterion.contract.trim().replace(/^\.?\/?standards\//, '');
  }
  return CHECK_DOC[criterion.check] ?? POLICY_DOC[criterion.policy] ?? null;
}

// --- helpers -----------------------------------------------------------------

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : `${t.slice(0, Math.max(0, n - 1)).trimEnd()}…`;
};

const PM = {
  npm: { install: 'npm install', build: 'npm run build', addDev: 'npm install -D' },
  yarn: { install: 'yarn install', build: 'yarn build', addDev: 'yarn add -D' },
  pnpm: { install: 'pnpm install', build: 'pnpm run build', addDev: 'pnpm add -D' },
};

const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d));

// Detail levels, most generous first. The last one is counts and three short
// actions, which fits whatever the project's paths and ids look like.
const LEVELS = [
  { top: 3, title: 120, fix: 140, ids: 8, reasonIds: 2, next: 12, why: 120, fixes: 1 },
  { top: 3, title: 100, fix: 110, ids: 4, reasonIds: 1, next: 10, why: 110, fixes: 1 },
  { top: 3, title: 80, fix: 80, ids: 0, reasonIds: 0, next: 8, why: 90, fixes: 1 },
  { top: 2, title: 60, fix: 0, ids: 0, reasonIds: 0, next: 7, why: 70, fixes: 0 },
  { top: 1, title: 50, fix: 0, ids: 0, reasonIds: 0, next: 6, why: 60, fixes: 0 },
  { top: 0, title: 40, fix: 0, ids: 0, reasonIds: 0, next: 3, why: 40, fixes: 0 },
];

// --- the document ------------------------------------------------------------

function assemble({ command, recipe, sc, counts, findings, blocking, criteria, facts }, lv) {
  const crit = (id) => criteria?.get(id) ?? {};
  const pm = PM[facts.packageManager] ?? PM.npm;
  const dropped = { failing: 0, manual: 0, overdue: 0, next: 0 };

  // Failing: the blocking finding first, then by weight, then by id so two runs
  // on the same tree list the same things.
  const fails = findings.filter((f) => f.state === 'fail')
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.weight - a.weight || a.id.localeCompare(b.id));
  const top = fails.slice(0, lv.top).map((f) => {
    const rel = standardFor(crit(f.id));
    const read = rel ? facts.standardPath(rel) : null;
    return {
      id: f.id,
      title: clip(f.detail, lv.title),
      weight: f.weight,
      ...(f.blocking ? { blocking: true } : {}),
      ...(f.policy ? { policy: f.policy } : {}),
      ...(f.fix && lv.fix ? { fix: clip(f.fix, lv.fix) } : {}),
      ...(read ? { read } : {}),
      ...(f.locations?.length
        ? { locations: f.locations.slice(0, 3).map((l) => `${l.path}${l.line ? `:${l.line}` : ''}`) }
        : {}),
    };
  });
  dropped.failing = fails.length - top.length;

  // Unknown: manual items apart, the rest grouped by reason.
  const unknowns = findings.filter((f) => f.state === 'unknown')
    .map((f) => ({ f, reason: unknownReason(f, crit(f.id), { built: facts.builtPages > 0 }) }));
  const manual = unknowns.filter((u) => u.reason === 'manual').map((u) => u.f.id);
  const actionable = unknowns.filter((u) => u.reason !== 'manual');
  const byReason = new Map();
  for (const u of actionable) byReason.set(u.reason, [...(byReason.get(u.reason) ?? []), u.f]);
  const reasons = [...byReason.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([reason, fs]) => ({
      reason,
      count: fs.length,
      ...(lv.reasonIds ? { ids: fs.slice(0, lv.reasonIds).map((f) => f.id) } : {}),
      ...(NEEDS_DETAIL.has(reason) ? { detail: clip(fs[0].detail, lv.title) } : {}),
    }));
  dropped.manual = manual.length - Math.min(manual.length, lv.ids);

  // Accepted risks past their review date, from the file rather than from the
  // findings: an entry whose check passes today is still due a look.
  const entries = facts.ackEntries ?? [];
  const overdueAll = entries.filter((a) => isOverdue(a, facts.now))
    .sort((a, b) => day(a.review_by).localeCompare(day(b.review_by)));
  const overdue = overdueAll.slice(0, Math.max(1, lv.ids)).map((a) => ({
    check: String(a.check ?? 'unknown'),
    review_by: day(a.review_by),
    ...(a.path ? { path: String(a.path) } : {}),
  }));
  dropped.overdue = overdueAll.length - overdue.length;

  const incomplete = facts.manifestPresent ? manifestIncomplete(facts.manifest) : [];
  const skew = Boolean(facts.projectVersion && facts.tool && facts.projectVersion !== facts.tool);

  // --- next, in the order to do it ------------------------------------------
  const next = [];
  // The recipe is the contract every criterion comes from, so it is where to
  // look when nothing more specific can be named.
  const recipeDoc = facts.standardPath(`recipes/${recipe}/RECIPE.md`);
  const has = (reason, run) => actionable.some((u) => u.reason === reason && (!run || browserRun(u.f.id) === run));
  const wants = (run) => actionable.some((u) => BROWSER_REASONS.has(u.reason) && browserRun(u.f.id) === run);

  for (const b of blocking) {
    const loc = b.locations?.[0];
    next.push({
      kind: 'rotate-credential', id: b.id,
      path: loc ? `${loc.path}${loc.line ? `:${loc.line}` : ''}` : '.',
      why: 'The one finding that fails CI. Rotate the credential, then remove it. Never accept a real one as a risk.',
    });
  }
  if (!facts.manifestPresent) {
    next.push({
      kind: 'create-manifest', command: `npx ${PACKAGE} add .`,
      why: `No ${MANIFEST_PATH}, so owners, hosting and divergences cannot be checked.`,
    });
  }
  if (incomplete.length) {
    next.push({
      kind: 'complete-manifest', path: MANIFEST_PATH, fields: incomplete,
      why: 'Placeholders, not answers. Ask the user; never invent an owner name or email.',
    });
  }
  if (has('not-installed')) {
    next.push({
      kind: 'install-dependencies', command: pm.install,
      why: 'Dependencies are declared but not installed, so their checks could not run.',
    });
  }
  if (has('no-build')) {
    const n = byReason.get('no-build').length;
    next.push(facts.buildScript
      ? { kind: 'build', command: pm.build, why: `No build output, so ${n} check(s) could not run.` }
      : {
        kind: 'build', ...(recipeDoc ? { path: recipeDoc } : { command: pm.build }),
        why: `No build output and no build script, so ${n} check(s) could not run. The recipe says what to build.`,
      });
  }

  const runs = ['a11y', 'perf'].filter(wants);
  if (runs.length && !facts.localCli) {
    next.push(facts.declaresPackage
      ? {
        kind: 'install-dependencies', command: pm.install,
        why: `${PACKAGE} is declared but not installed, and the sws commands below need it.`,
      }
      : {
        kind: 'add-dependency', command: `${pm.addDev} ${PACKAGE}`,
        why: '`npx sws` must resolve to this package; unscoped `sws` on the public registry is unrelated.',
      });
  }
  const tooling = runs.filter((r) => has('deps-missing', r) || has('browser-missing', r));
  if (tooling.length) {
    const packages = ['@playwright/test', ...(tooling.includes('a11y') ? ['@axe-core/playwright'] : [])];
    const install = tooling.some((r) => has('deps-missing', r)) ? `${pm.addDev} ${packages.join(' ')} && ` : '';
    next.push({
      kind: 'install-browser-tooling', command: `${install}npx playwright install chromium`,
      why: 'The last browser run could not start. It needs Playwright and Chromium in this project.',
    });
  }
  if (runs.includes('a11y')) {
    next.push({
      kind: 'run-a11y', command: `${SWS} a11y`,
      why: 'axe and the hover and focus audit have no current results. Slow: a real browser visits every page.',
    });
  }
  if (runs.includes('perf')) {
    next.push({
      kind: 'run-perf', command: `${SWS} perf`,
      why: 'The performance budget has no current measurement.',
    });
  }
  // A failure an earlier step already answers is not listed a second time.
  const answered = new Set([
    ...(!facts.manifestPresent ? ['manifest.present'] : []),
    ...(incomplete.some((x) => x.endsWith('.email')) ? ['minweb.ownership'] : []),
  ]);
  // The path is the standards file for the finding, or the recipe when the
  // criterion names none.
  for (const f of top.filter((t) => !t.blocking && !answered.has(t.id)).slice(0, lv.fixes)) {
    const path = f.read ?? recipeDoc;
    next.push({ kind: 'fix', id: f.id, ...(path ? { path } : { command: `${SWS} doctor --no-history` }), why: f.title });
  }
  if (overdueAll.length) {
    next.push({
      kind: 'review-acknowledgement', path: ACKNOWLEDGED_PATH.split('\\').join('/'),
      why: `${overdueAll.length} accepted risk(s) past review. Ask whoever accepted them; do not move the date yourself.`,
    });
  }
  if (skew) {
    next.push({
      kind: 'update-standards', command: `npx ${PACKAGE} add .`,
      why: `Standards in this project are v${facts.projectVersion}; this tool carries v${facts.tool}.`,
    });
  }
  const acted = next.length > 0;
  if (manual.length) {
    next.push({
      kind: 'confirm-manual', command: `${SWS} doctor --no-history`,
      why: `${manual.length} item(s) only a person can confirm. A passing run is a floor, not a conformance claim.`,
    });
  }
  if (acted) {
    next.push({
      kind: 'verify', command: `${SWS} doctor --format brief --no-history`,
      why: 'Run again after each change. Always exits 0.',
    });
  }

  // Trim to the level. `verify` survives the cut: it is the step that closes
  // the loop, and it is always last.
  let shown = next;
  if (next.length > lv.next) {
    const last = next[next.length - 1];
    shown = last.kind === 'verify' ? [...next.slice(0, lv.next - 1), last] : next.slice(0, lv.next);
  }
  dropped.next = next.length - shown.length;

  return {
    schema: BRIEF_SCHEMA,
    command,
    recipe,
    standards: facts.standards,
    versions: { tool: facts.tool ?? null, project: facts.projectVersion ?? null },
    score: sc,
    counts,
    blocking: blocking.map((b) => b.id),
    failing: { count: fails.length, top },
    unknown: { count: unknowns.length, manual: manual.length, actionable: actionable.length, reasons },
    manual: { count: manual.length, ids: manual.slice(0, lv.ids) },
    manifest: { present: Boolean(facts.manifestPresent), incomplete },
    acknowledgements: { entries: entries.length, overdue },
    next: shown.map((n) => ({ ...n, why: clip(n.why, lv.why) })),
    dropped,
  };
}

/**
 * The brief document as text: one line of JSON, at most BRIEF_CEILING bytes.
 *
 * `input` is the payload the other renderers take, plus `counts` (by state,
 * the same object the JSON format prints), `criteria` (a Map of criterion by
 * id) and `facts` about the project that are not findings.
 */
export function briefText(input) {
  let text = '';
  for (const lv of LEVELS) {
    text = JSON.stringify(assemble(input, lv));
    if (Buffer.byteLength(text, 'utf8') <= BRIEF_CEILING) return text;
  }
  return text;
}
