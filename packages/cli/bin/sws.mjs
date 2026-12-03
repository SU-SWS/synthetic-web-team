#!/usr/bin/env node
// sws: advisory compliance checks for Stanford websites.
//
// Design commitments, enforced here rather than documented elsewhere:
//   - `doctor` ALWAYS exits 0. It is a conversation, not a gate.
//   - `check` exits non-zero ONLY for a blocking finding. Today that is exactly
//     one thing: committed secrets.
//   - A check that cannot run reports `unknown`, never `pass`.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import YAML from 'yaml';
import { ALL, findHtml, scanSecrets } from '../src/checks.mjs';
import { runAxe, RESULTS_PATH as AXE_RESULTS_PATH } from '../src/axe.mjs';
import { runPerf, RESULTS_PATH as PERF_RESULTS_PATH } from '../src/perf.mjs';
import { runStates, RESULTS_PATH as STATE_RESULTS_PATH } from '../src/states.mjs';
import {
  score, renderTerminal, renderMarkdown, renderJson, renderBrief, group,
  renderPrComment, renderIssueBody, renderHtml, renderBadge,
} from '../src/report.mjs';
import * as history from '../src/history.mjs';
import * as gh from '../src/github.mjs';
import { preflight, summarise, whichPackageManager } from '../src/preflight.mjs';
import { findCatalog, loadCatalog, search, findJson, findText } from '../src/prior-art.mjs';
import { findStandards as locateStandards } from '../src/standards.mjs';
import { loadAcknowledged, applyAcknowledgements, sha256 } from '../src/acknowledged.mjs';
import { loadDivergences, applyDivergences } from '../src/divergences.mjs';
// Sibling directory inside the same published package (@su-sws/synthetic-web-team), so this
// relative path resolves in the repository and in a tarball alike. One reader
// of the install record means the CLI and the wizard cannot disagree about what
// "installed" means.
import { readInstalled } from '../../wizard/src/emit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// The version of the published package, @su-sws/synthetic-web-team, from its
// root package.json, which ships. packages/cli/package.json is a workspace
// manifest the package does not include, so reading it crashed `sws version`
// in every install while passing in this repository.
const OWN_VERSION = (() => {
  try { return JSON.parse(readFileSync(resolve(HERE, '..', '..', '..', 'package.json'), 'utf8')).version; }
  catch { return null; }
})();

// `standards/` ships in the same package as this file (@su-sws/synthetic-web-team), so the
// relative walk below finds it in both the published layout and this
// repository. There used to be an `import('@su-sws/standards')` fallback here;
// consolidating content and tools into one package removed the need for it,
// along with the cross-package version skew it could produce.

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dist: { type: 'string' },
    standards: { type: 'string' },
    recipe: { type: 'string' },
    format: { type: 'string', default: 'terminal' },
    out: { type: 'string' },
    strict: { type: 'boolean', default: false },
    'no-summary': { type: 'boolean', default: false },
    'no-publish': { type: 'boolean', default: false },
    'no-history': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    limit: { type: 'string' },
    'html': { type: 'string' },
    'badge': { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const cmd = positionals[0] ?? 'doctor';
const root = resolve(process.cwd());

// --json is shorthand for --format json, wherever --format json is understood.
// An explicit --format wins.
if (flags.json && flags.format === 'terminal') flags.format = 'json';

// With --format json or --format brief, stdout is exactly one JSON document.
// Every other line -- the trend, publish confirmations, warnings -- goes to
// stderr.
//
// This was a real bug: the trend line was appended to stdout after the JSON, so
// `sws doctor --format json | jq` failed, and the MCP server's sws_check tool
// reported "output that is not JSON" while looking at valid JSON with a
// sentence stuck to the end of it. Machine-readable means machine-readable.
const MACHINE = flags.format === 'json' || flags.format === 'brief';
const note = (...a) => (MACHINE ? console.error(...a) : console.log(...a));

const USAGE = `
  sws <command>

  preflight         Is this machine equipped to build and deploy? Checks the
                    tools in standards/stack/requirements.yml and reports what
                    is missing. It does NOT install anything and does not say
                    how to: install what it names, your own way, then run it
                    again to confirm. Exits 0 unless --strict.
  doctor            Friendly local report. Always exits 0.
  check             Full run for CI. Exits non-zero only on a blocking finding.
  a11y              Run axe over every built route, then measure hover and
                    focus states with a real mouse and a real Tab key. Writes
                    .sws/axe-results.json and .sws/state-results.json, which
                    check and doctor then read. Always exits 0.
                    Needs @playwright/test and @axe-core/playwright in THIS
                    project, plus: npx playwright install chromium
  perf              Measure the performance budget in a real browser. Writes
                    .sws/perf-results.json. Needs @playwright/test. Exits 0.
  digest <path>[:<line>]
                    Print the sha256 of each value the secrets check matches in
                    a file, to narrow an acknowledgement to one false positive.
                    Local only: no report ever carries these hashes.
  prior-art find <query>
                    Search the curated catalog of existing SWS work for
                    something like what you are about to build. Prints each
                    match with its era, its rating (a cautionary entry is
                    listed, and flagged), and what to use it for and not use it
                    for. Reads standards/prior-art/ in this project, else the
                    copy that ships with this CLI. Nothing found is an answer,
                    and it says so, with exit 0. --json for one JSON document,
                    --limit <n> for more than five results.
  prior-art scan    Index Stanford projects on this machine. Not built yet.
  version

  --dist <dir>      Build output (default: auto-detect dist, _site, build, out)
  --standards <dir> Standards directory (default: auto-detect)
  --recipe <id>     Recipe id (default: from .sws/manifest.yml, else astro-static)
  --format          terminal | json | markdown | brief   (--json means json)
                    brief is for an agent or a script that has to act on the
                    report: one line of JSON, a few kilobytes at most, with the
                    score, counts, the top failures (each with its fix and the
                    standards file to read), why the rest could not be checked,
                    manifest fields still holding placeholders, accepted risks
                    past their review date, and next[], the ordered steps to
                    take. Lists are cut to fit and dropped{} says by how much.
                    doctor and check only. Exit codes are unchanged.
  --out <file>      Write the report to a file as well as stdout
  --strict          Treat every failure as blocking. Opt-in, off by default.
  --no-summary      Do not append to \$GITHUB_STEP_SUMMARY.
  --no-publish      Do not write the PR comment or the Site health issue.
  --no-history      Do not record this run in .sws/score-history.json. For a
                    run nobody asked for, such as a hook or a script: it leaves
                    "since your last local run" meaning the last run a person
                    made, and writes no file into the project.
  --html <file>     Also write a standalone HTML report.
  --badge <file>    Write a shields.io endpoint JSON for a README badge.

  In CI, check upserts ONE PR comment on a pull request, or ONE persistent
  "Site health" issue on a run on the default branch. Both are updated in
  place, never duplicated. Needs issues:write and pull-requests:write. A run
  on any other branch, or where the event payload does not name the default
  branch, reports in the job summary only.
  Publishing never fails the build: a network or permission error is reported
  and the exit code is unaffected.

  In GitHub Actions the report is appended to the job summary automatically,
  unless --format markdown (you are handling output) or --no-summary. One
  invocation is enough; do not also redirect into the summary file.
`;

if (flags.help) { console.log(USAGE); process.exit(0); }

// Does this project look like it was installed by the wizard?
//
// A `.sws/manifest.yml` alone is NOT enough evidence, and assuming it was cost a
// false nag on this project's own docs site: `site/` is hand-built inside this
// repository and carries a manifest, but nothing was ever vendored into it. The
// advice "re-run the installer" would have written 46 files of standards and
// page furniture into a directory that wants none of them.
//
// The real signature of a wizard install is vendored content, so look for that.
//
// THE SIGNATURE MOVED when the install split in two. This used to look for
// `.agents/skills` or `.claude/skills`, which a project install no longer
// writes -- skills are installed once into the person's tool instead. So it
// returned false for every correctly installed project, and the caller's "no
// install record" nag silently stopped firing. Verified: a fresh project with
// its record deleted reported nothing.
//
// The vendored standards are the right test now. They are what a project
// install actually writes, and `site/` has neither them nor an AGENTS.md, so
// the original false nag stays fixed.
//
// They moved once more, from `standards/` at the root to `.sws/standards/`, so
// the install stops adding a top-level folder to someone else's repository.
// Either counts: an older install keeps the root copy until its next `add .`
// moves it.
function wizardInstalled(dir) {
  return existsSync(join(dir, 'AGENTS.md'))
    && (existsSync(join(dir, '.sws', 'standards')) || existsSync(join(dir, 'standards')));
}

// --- locate things ----------------------------------------------------------

// See src/standards.mjs for the order and why. The bundled copy ships in the
// same package as this file.
const findStandards = () => locateStandards(root, {
  explicit: flags.standards,
  bundled: resolve(HERE, '..', '..', '..', 'standards'),
});

const NO_STANDARDS = 'Could not find the standards: looked in .sws/standards/, standards/, '
  + 'and beside this CLI. Pass --standards <dir>.';

function findDist() {
  if (flags.dist) return resolve(flags.dist);
  for (const c of ['dist', '_site', 'build', 'out']) {
    if (existsSync(join(root, c))) return join(root, c);
  }
  return join(root, 'dist');
}

function loadManifest() {
  const p = join(root, '.sws', 'manifest.yml');
  if (!existsSync(p)) return {};
  try { return YAML.parse(readFileSync(p, 'utf8')) || {}; } catch { return {}; }
}

// Recipes may `extends: <recipeId>`. Only differences live in the child, so the
// shared criteria cannot drift between recipes, which is the failure this whole
// project is organised against.
//
// Merge rules:
//   - parent criteria are inherited
//   - `overrides:` with `applies: false` REMOVES an inherited criterion
//   - any other `overrides:` entry patches the inherited one field by field
//   - `criteria:` in the child adds new ones, or replaces by id
function loadAcceptance(standards, recipeId, seen = new Set()) {
  const p = join(standards, 'recipes', recipeId, 'acceptance.yml');
  if (!existsSync(p)) return null;
  if (seen.has(recipeId)) {
    console.error(`Circular recipe extends chain at "${recipeId}".`);
    process.exit(2);
  }
  seen.add(recipeId);

  const own = YAML.parse(readFileSync(p, 'utf8')) || {};
  if (!own.extends) return { ...own, criteria: own.criteria ?? [] };

  const parent = loadAcceptance(standards, own.extends, seen);
  if (!parent) {
    console.error(`Recipe "${recipeId}" extends "${own.extends}", which was not found.`);
    process.exit(2);
  }

  const merged = new Map((parent.criteria ?? []).map((c) => [c.id, c]));
  for (const o of own.overrides ?? []) {
    if (!merged.has(o.id)) {
      console.error(`Warning: ${recipeId} overrides "${o.id}", which the parent does not define.`);
      continue;
    }
    if (o.applies === false) merged.delete(o.id);
    else merged.set(o.id, { ...merged.get(o.id), ...o });
  }
  for (const c of own.criteria ?? []) merged.set(c.id, c);

  return {
    ...parent, ...own,
    extends: own.extends,
    inherited_from: [own.extends, ...(parent.inherited_from ?? [])],
    criteria: [...merged.values()],
  };
}

// --- facts for the brief format ---------------------------------------------
//
// What `--format brief` reports that is not a finding. Everything here is read
// from disk, never asked of the network, and nothing is written.

// Is this CLI reachable as `npx --no-install sws` from the project? npx looks
// in node_modules/.bin of the project and of each directory above it, which is
// how a workspace member finds a bin installed at the workspace root.
function localCli(dir) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, 'node_modules', '.bin', 'sws'))) return true;
    if (dirname(d) === d) return false;
  }
}

function briefFacts({ standards, manifest, html, ack, now }) {
  // A path the reader can open from the project root: relative when the
  // standards are inside the project, absolute when they are the copy that
  // ships with this CLI.
  const rel = relative(root, standards);
  const inside = !rel.startsWith('..') && !isAbsolute(rel);
  const shown = (p) => (inside ? relative(root, p) || '.' : p).split('\\').join('/');
  let pkg = null;
  try { pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { /* no package.json */ }
  const declared = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };

  return {
    tool: OWN_VERSION,
    projectVersion: readInstalled(root)?.version ?? null,
    standards: shown(standards),
    standardPath: (file) => (existsSync(join(standards, file)) ? shown(join(standards, file)) : null),
    manifestPresent: existsSync(join(root, '.sws', 'manifest.yml')),
    manifest,
    ackEntries: ack,
    now,
    builtPages: html.length,
    buildScript: Boolean(pkg?.scripts?.build),
    packageManager: whichPackageManager(root),
    localCli: localCli(root),
    declaresPackage: '@su-sws/synthetic-web-team' in declared,
  };
}

// --- run --------------------------------------------------------------------

async function run() {
  const standards = findStandards();
  if (!standards) {
    console.error(NO_STANDARDS);
    process.exit(2);
  }

  const manifest = loadManifest();
  const recipeId = flags.recipe || manifest.recipe || 'astro-static';
  const acceptance = loadAcceptance(standards, recipeId);
  if (!acceptance) {
    console.error(`No acceptance.yml for recipe "${recipeId}" under ${standards}/recipes/.`);
    process.exit(2);
  }

  const dist = findDist();
  const html = findHtml(dist);
  const ctx = { root, dist, html, standards, manifest };

  // Run every check module once; they each return several findings.
  const raw = [];
  for (const [name, fn] of Object.entries(ALL)) {
    try {
      raw.push(...fn(ctx));
    } catch (err) {
      raw.push({ id: `${name}.internal-error`, state: 'unknown',
        detail: `check crashed: ${err.message}` });
    }
  }

  // Attach weights and severities from the criteria. A finding with no matching
  // criterion still reports, at weight 0, so a check is never silently dropped.
  const byId = new Map((acceptance.criteria || []).map((c) => [c.id, c]));
  const ack = loadAcknowledged(root);
  const divergences = loadDivergences(root);
  const now = new Date();

  // An acknowledgement covers what it names, not the whole check: see
  // src/acknowledged.mjs. Entries a blocking check cannot honour are reported.
  // Then a divergence that names a check still failing explains it, for checks
  // that are preferences rather than requirements: see src/divergences.mjs.
  const findings = raw.map((f) => {
    const c = byId.get(f.id) || {};
    const blocking = Boolean(f.blocking || c.severity === 'block');
    const entries = ack.filter((x) => x.check === f.id);
    const a = entries.length ? applyAcknowledgements(f, entries, { blocking, now }) : null;
    if (a?.ignored.length) {
      console.error(`  warning: ${a.ignored.length} acknowledgement(s) for ${f.id} ignored; the report says why.`);
    }
    const afterAck = { ...f, state: a?.state ?? f.state, detail: a?.detail ?? f.detail };
    const d = applyDivergences(afterAck, divergences, { blocking, policy: c.policy ?? null });
    if (d?.ignored.length) {
      console.error(`  warning: ${d.ignored.length} divergence(s) naming ${f.id} ignored; the report says why.`);
    }
    // The value hashes were for matching entries, just above. Nothing below
    // this line, no report, comment or artifact, gets to see them.
    const locations = (a?.locations ?? f.locations)?.map(({ sha256: _hash, ...l }) => l);
    return {
      ...f,
      state: d?.state ?? afterAck.state,
      detail: d?.detail ?? afterAck.detail,
      ...(locations ? { locations } : {}),
      weight: c.weight ?? 0,
      severity: c.severity ?? 'warn',
      blocking,
      policy: c.policy ?? null,
    };
  });

  // Any criterion that produced NO finding is reported as `unknown`, never
  // silently dropped. A criterion absent from the report is invisible: the
  // reader cannot tell it passed, failed, or never ran. This bit us on a Next
  // project with no build output, where five inherited criteria vanished.
  for (const c of acceptance.criteria || []) {
    if (findings.some((f) => f.id === c.id)) continue;
    findings.push({
      id: c.id,
      state: 'unknown',
      detail: c.manual
        ? 'manual step, not automatable'
        // Declared debt reads differently from a missing prerequisite, and
        // conflating them was how `perf.budget` looked like a build problem for
        // weeks. Say "not built yet" plainly; the points stay withheld either way.
        : c.unimplemented
          ? `no check implemented yet, so its ${c.weight ?? 0} point(s) are withheld. ${
              String(c.unimplemented).trim().replace(/\s+/g, ' ')}`
          : `no check produced a result. Usually means a prerequisite is missing: ${
              c.check === 'footer' || c.check === 'identity' || c.check === 'a11y' || c.check === 'seo'
                ? 'no build output, so run the build first'
                : c.check === 'decanter'
                  ? 'dependencies are not installed'
                  : 'see the recipe'}`,
      weight: c.weight ?? 0,
      severity: c.severity ?? 'info',
      blocking: false,
      policy: c.policy ?? null,
    });
  }

  // A criterion the recipe removed via `applies: false` should not appear at
  // all, even if its check still emits a finding.
  const declared = new Set((acceptance.criteria || []).map((c) => c.id));
  for (let i = findings.length - 1; i >= 0; i--) {
    const f = findings[i];
    if (!declared.has(f.id) && f.state === 'not_applicable') findings.splice(i, 1);
  }

  findings.sort((a, b) => a.id.localeCompare(b.id));
  const sc = score(findings);
  const blocking = findings.filter((f) => f.blocking && f.state === 'fail');

  const payload = { findings, sc, recipe: recipeId, blocking };
  const render = {
    json: renderJson, markdown: renderMarkdown, terminal: renderTerminal,
    // The brief format needs what the findings do not carry: the criteria they
    // came from, and facts about the project. Gathered only when asked for.
    brief: (p) => renderBrief({
      ...p, command: cmd, criteria: byId,
      facts: briefFacts({ standards, manifest, html, ack, now }),
    }),
  };
  const text = (render[flags.format] ?? renderTerminal)(payload);
  console.log(text);

  if (flags.out) {
    mkdirSync(dirname(resolve(flags.out)), { recursive: true });
    writeFileSync(resolve(flags.out), text);
  }

  // GitHub job summary, so a trunk push reports somewhere a human will look.
  //
  // Only when the caller did NOT ask for markdown on stdout. Otherwise a
  // workflow doing `sws check --format markdown >> $GITHUB_STEP_SUMMARY` gets
  // the report twice from one invocation, and a workflow that also runs the
  // terminal format gets it three times. That happened on the first real run of
  // this project's own Pages workflow.
  //
  // `--no-summary` opts out entirely, for a caller that wants full control.
  const wantsSummary =
    process.env.GITHUB_STEP_SUMMARY && flags.format !== 'markdown' && !flags['no-summary'];
  if (wantsSummary) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, renderMarkdown(payload) + '\n', { flag: 'a' });
  }

  // --- trend, artifacts, publishing ----------------------------------------
  //
  // Two histories, deliberately not reconciled. The LOCAL one is a
  // per-developer convenience for `doctor`'s "since your last run"; the SHARED
  // one lives in the Site health issue body so the project trend is not
  // polluted by one person's local runs. See src/history.mjs.

  const ghCtx = gh.context();
  const entry = history.entryFor({
    score: sc.value, findings, sha: ghCtx?.sha, ref: ghCtx?.ref, runId: ghCtx?.runId,
  });

  // Local delta. Recorded for both commands, shown only by doctor: in CI the
  // shared trend is the meaningful one and two numbers would confuse.
  //
  // --no-history reads the history and does not add to it. A run nobody asked
  // for (a hook at session start, a script in a loop) would otherwise move the
  // "since your last local run" baseline out from under the person, and create
  // a file in a project that has not ignored it.
  const localBefore = history.readLocal(root);
  if (!flags['no-history']) history.appendLocal(root, entry);
  if (cmd === 'doctor') {
    const t = history.trend(sc.value, localBefore);
    if (t) {
      note(t.delta === 0
        ? `  Unchanged since your last local run.\n`
        : `  Score ${sc.value}, ${t.text} since your last local run.\n`);
    }
  }

  // Read the shared history BEFORE composing anything, because the trend line
  // has to compare against the previous run rather than this one.
  let existingIssue = null;
  let sharedHistory = [];
  const dest = gh.destination(ghCtx);
  const wantsPublish = ghCtx && ghCtx.token && !flags['no-publish'] && cmd === 'check' && dest.to;
  if (wantsPublish) {
    const found = await gh.findHealthIssue(ghCtx);
    if (found.error) console.error(`  note: could not read the Site health issue (${found.error})`);
    existingIssue = found.issue ?? null;
    sharedHistory = history.parseFromBody(existingIssue?.body);
  }

  const trend = history.trend(sc.value, sharedHistory.length ? sharedHistory : localBefore);
  const spark = history.sparkline([...sharedHistory, entry]);

  if (flags.html) {
    mkdirSync(dirname(resolve(flags.html)), { recursive: true });
    writeFileSync(resolve(flags.html), renderHtml(payload, { trend, spark, sha: ghCtx?.sha, runUrl: ghCtx?.runUrl }));
  }
  if (flags.badge) {
    mkdirSync(dirname(resolve(flags.badge)), { recursive: true });
    writeFileSync(resolve(flags.badge), renderBadge(sc) + '\n');
  }

  if (wantsPublish) {
    if (wantsPublish === 'pr') {
      const r = await gh.upsertPrComment(ghCtx, renderPrComment(payload, { trend, runUrl: ghCtx.runUrl }));
      if (r.error) console.error(`  note: PR comment failed (${r.error})`);
      else if (r.action) note(`  PR comment ${r.action}: ${r.url}`);
    } else {
      const body = renderIssueBody(payload, {
        trend, spark, runUrl: ghCtx.runUrl, sha: ghCtx.sha,
      }) + '\n\n' + history.embedInBody([...sharedHistory, entry]);
      const r = await gh.upsertHealthIssue(ghCtx, body, existingIssue);
      if (r.error) console.error(`  note: Site health issue failed (${r.error})`);
      else if (r.action) note(`  Site health issue ${r.action}: ${r.url}`);
    }
  } else if (ghCtx && !ghCtx.token && cmd === 'check' && !flags['no-publish']) {
    console.error('  note: in CI without GITHUB_TOKEN, so no PR comment or issue was written.');
  } else if (ghCtx && cmd === 'check' && !flags['no-publish'] && !dest.to) {
    // Said in the job summary too, because that is now the only report this
    // run has, and a reader looking for the issue should learn why it is quiet.
    const why = `No PR comment or Site health issue was written: ${dest.reason}.`;
    note(`  note: ${why}`);
    if (wantsSummary) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `\n_${why}_\n`, { flag: 'a' });
  }

  // --- is this project on stale standards? ---------------------------------
  //
  // A doctor NOTE, deliberately not a finding. Being behind is a maintenance
  // fact about the toolchain, not a compliance fact about the site, and scoring
  // it would mean a project loses points for something that has nothing to do
  // with whether it meets Stanford's requirements.
  //
  // The comparison is free because content and tools ship in ONE package
  // (@su-sws/synthetic-web-team), so the version of this CLI *is* the version of the standards
  // it carries. No network call, no registry lookup.
  if (cmd === 'doctor') {
    const installed = readInstalled(root);
    const mine = OWN_VERSION;
    if (installed?.version && mine && installed.version !== mine) {
      note(`  Standards in this project are v${installed.version}; this tool carries v${mine}.`);
      note(`  To update:  npx @su-sws/synthetic-web-team add .`);
      note(`  ${'Content is rewritten, your .sws state is preserved, and files you edited'}`);
      note(`  are reported rather than overwritten.\n`);
    } else if (!installed && wizardInstalled(root)) {
      note(`  No .sws/installed.json, so an update cannot tell your edits from an old`);
      note(`  version. Re-run the installer once to create it.\n`);
    }
    return 0;                                           // never gates
  }
  if (blocking.length) return 1;
  if (flags.strict && findings.some((f) => f.state === 'fail')) return 1;
  return 0;
}

// --- a11y -------------------------------------------------------------------
// Separate command, not folded into `check`, for two reasons: `check` must stay
// fast and runnable without a browser, and CI wants axe as its own step so a
// browser download failure is legible instead of buried in a compliance report.
//
// Two measurements, one command and one browser launch: axe over every route,
// then the interactive-state audit. They belong together -- both need Chromium,
// both are accessibility, and a second command would be a second thing for CI
// and for people to forget. The state audit is what catches a hover or focus
// state that is only a colour change, which axe cannot see because it audits a
// static snapshot.
//
// Always exits 0. These are measurements, not gates: the resulting findings are
// scored by `check` like everything else.

async function a11y() {
  const dist = findDist();
  const html = dist ? findHtml(dist) : [];
  console.log(`  axe: ${html.length} route(s) from ${dist ? relative(root, dist) || '.' : 'no build output'}`);

  const r = await runAxe({ root, dist, html });

  if (r.status !== 'ok') {
    console.log(`\n  Did not complete: ${r.status}`);
    console.log(`  ${r.detail}`);
    console.log(`\n  Recorded in ${AXE_RESULTS_PATH}. This reports as \`unknown\`, never as a pass,`);
    console.log('  so the criterion withholds its points rather than flattering the score.');
    // Still attempt the state audit. It needs Playwright but NOT
    // @axe-core/playwright, so the commonest reason axe bails -- that one
    // package missing -- says nothing about whether states can be measured.
    // Returning here would have turned one missing dependency into four
    // unknowns instead of one.
    await states();
    return 0;
  }

  const v = r.totals.violations;
  console.log(`  axe ${r.versions.axe} on ${r.versions.browser}, tags: ${r.tags.join(', ')}`);
  if (!v) {
    console.log(`\n  0 violations across ${r.totals.routes} route(s).`);
    console.log('  That is a floor, not a conformance claim: automation covers roughly 30%');
    console.log('  of accessibility issues per ODA guidance. The manual checklist covers the rest.');
  } else {
    console.log(`\n  ${v} violation(s):\n`);
    for (const route of r.routes.filter((x) => x.counts?.violations)) {
      console.log(`  ${route.route}`);
      for (const x of route.violations) {
        console.log(`    ${x.impact ?? 'unknown'}  ${x.id}${x.nodeCount > 1 ? ` (${x.nodeCount} nodes)` : ''}  ${x.help}`);
        if (x.nodes[0]?.target) console.log(`      ${x.nodes[0].target}`);
        console.log(`      ${x.helpUrl}`);
      }
      console.log('');
    }
  }
  if (r.totals.incomplete) {
    console.log(`  ${r.totals.incomplete} incomplete result(s) need human review. axe could not decide;`);
    console.log('  these are not failures and are not scored. See the results file.');
  }
  console.log(`  Full detail: ${AXE_RESULTS_PATH}`);

  await states();
  return 0;
}

// --- interactive states -----------------------------------------------------
// Hover and focus, measured rather than inferred: real mouse, real Tab key,
// computed style diffed property by property. A change that is only a colour
// is a finding (SC 1.4.1 via G183); no change at all on focus is a finding
// (SC 2.4.7). Never gates, and reports `unknown` rather than `pass` when it
// could not measure.

async function states() {
  const dist = findDist();
  const html = dist ? findHtml(dist) : [];

  console.log('');
  console.log(`  states: hover and focus on ${html.length} route(s)`);

  const r = await runStates({ root, dist, html });

  if (r.status !== 'ok') {
    console.log(`\n  Did not complete: ${r.status}`);
    console.log(`  ${r.detail}`);
    console.log(`\n  Recorded in ${STATE_RESULTS_PATH}. Reports as \`unknown\`, never as a pass.`);
    return 0;
  }

  const t = r.totals;
  console.log(`  ${t.controls} distinct control shape(s), ${t.instances} instance(s)`);

  const flagged = r.routes.flatMap((x) => (x.findings ?? []).map((f) => ({ ...f, route: x.route })));
  if (!flagged.length) {
    console.log('\n  Every hover and focus state carries a cue that does not depend on colour.');
  } else {
    console.log(`\n  ${flagged.length} control shape(s) to fix:\n`);
    for (const f of flagged) {
      const what = f.verdict === 'no-change' ? 'no visible focus state' : `${f.state}: colour only`;
      console.log(`    ${what}  ${f.label ? `"${f.label}"` : f.target}${f.occurrences > 1 ? ` (${f.occurrences} instances)` : ''}`);
      console.log(`      ${f.route}  ${f.target}`);
      if (f.classes?.length) console.log(`      classes: ${f.classes.join(' ')}`);
      if (f.changed?.length) console.log(`      changed: ${f.changed.join(', ')}`);
      console.log(`      fix: ${f.graphic
        ? 'no text on this control, so an underline is not the fix -- add an outline, a border, or a shape change'
        : 'add or remove an underline (`hover:underline`, `focus-visible:underline`, or `hocus:underline`)'}`);
    }
    console.log('');
    console.log('  WCAG 2.1 SC 1.4.1 via technique G183: where colour identifies a control,');
    console.log('  hover AND focus each need a cue that does not depend on colour vision.');
  }

  if (t.inconclusive) {
    console.log(`\n  ${t.inconclusive} control(s) could not be hovered by a real mouse: covered by another`);
    console.log('  element, moving under the pointer, or not pointer-reachable at all, which is');
    console.log('  normal for a visually hidden skip link. Not counted either way -- the');
    console.log(`  inventory in ${STATE_RESULTS_PATH} says which, and why.`);
  }
  console.log(`\n  Full detail: ${STATE_RESULTS_PATH}`);
  return 0;
}

// --- perf -------------------------------------------------------------------
// Budgets first-party uncompressed bytes and request counts, not Lighthouse
// scores. See standards/stack/performance-budget.yml for why. Always exits 0.

async function perf() {
  const standards = findStandards();
  const dist = findDist();
  const html = dist ? findHtml(dist) : [];
  console.log(`  perf: ${html.length} route(s) from ${dist ? relative(root, dist) || '.' : 'no build output'}`);

  const r = await runPerf({ root, dist, html, standards, manifest: loadManifest() });

  if (r.status !== 'ok') {
    console.log(`\n  Did not complete: ${r.status}`);
    console.log(`  ${r.detail}`);
    console.log(`\n  Recorded in ${PERF_RESULTS_PATH}. Reports as \`unknown\`, never as a pass.`);
    return 0;
  }

  const L = r.budget.limits;
  console.log(`  budget v${r.budget.version}, measuring ${r.budget.measures}`);
  if (Object.keys(r.budget.overrides).length) {
    console.log(`  project override: ${JSON.stringify(r.budget.overrides)}`);
    if (r.budget.overrideReason) console.log(`    reason: ${r.budget.overrideReason.trim().split('\n')[0]}`);
  }
  console.log('');

  for (const route of r.routes) {
    const f = route.firstParty;
    const flag = r.breaches.some((b) => b.route === route.route) ? '!' : ' ';
    console.log(`  ${flag} ${route.route}  ${f.total_kb} KB / ${L.total_kb} KB, ${f.requests} req`);
    const parts = Object.entries(f.by_type_kb).filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`);
    if (parts.length) console.log(`      ${parts.join('  ')}`);
    if (route.timings_ms_unscored) {
      console.log(`      unscored: DCL ${route.timings_ms_unscored.domContentLoaded}ms, load ${route.timings_ms_unscored.load}ms`);
    }
  }

  if (r.breaches.length) {
    console.log(`\n  ${r.breaches.length} breach(es):`);
    for (const b of r.breaches) {
      console.log(`    ${b.route}  ${b.key.replace(/_kb$/, '')} ${b.actual} > ${b.limit}${b.overridden ? ' (overridden limit)' : ''}`);
    }
    console.log('\n  Usual wins: fewer and correctly sized images, fewer islands, no');
    console.log('  client-side framework for static content.');
  } else {
    console.log(`\n  Within budget on all ${r.totals.routes} route(s).`);
  }

  // Third party is reported, never scored. It is also a privacy signal.
  if (r.totals.third_party_origins) {
    console.log(`\n  ${r.totals.third_party_origins} third-party origin(s), ${r.totals.third_party_kb} KB, not counted against the budget:`);
    for (const o of r.thirdPartyOrigins) console.log(`    ${o}`);
    console.log('  These are a privacy surface as well as a performance cost: MinPriv treats');
    console.log('  a new third-party service as disclosable, and it can trigger a DRA.');
    console.log('  See standards/policy/privacy.md.');
  }
  console.log(`\n  Full measurement: ${PERF_RESULTS_PATH}`);
  return 0;
}

// --- preflight --------------------------------------------------------------

function runPreflight() {
  const standards = findStandards();
  if (!standards) {
    console.error(NO_STANDARDS);
    return 2;
  }

  const { results, error, packageManager, provider, notRequired } =
    preflight({ standardsDir: standards, root, manifest: loadManifest() });

  if (error) { console.error(error); return 2; }

  const { blocking, unknown, optional, ready } = summarise(results);

  if (flags.format === 'json') {
    console.log(JSON.stringify({
      ready, packageManager, provider,
      results, blocking: blocking.map((b) => b.id), notRequired,
    }, null, 2));
    return ready || !flags.strict ? 0 : 1;
  }

  const MARK = {
    pass: 'ok', missing: 'MISSING', too_old: 'TOO OLD',
    unknown: 'unknown', not_applicable: '-', skip: '-',
  };

  console.log('\nSystem preflight\n');
  for (const r of results) {
    const tag = MARK[r.state] ?? r.state;
    console.log(`  ${tag.padEnd(9)} ${String(r.name || r.id).padEnd(34)} ${r.detail || ''}`);
  }

  // The actionable part. Say WHAT to install and WHY it matters, never how.
  if (blocking.length) {
    console.log('\nInstall these, however you normally would on this machine:\n');
    for (const b of blocking) {
      console.log(`  - ${b.name || b.id}`);
      if (b.why) console.log(`      why:    ${b.why.trim().split('\n').join(' ')}`);
      if (b.blocks) console.log(`      blocks: ${b.blocks.trim().split('\n').join(' ')}`);
    }
    console.log('\n  Then run `sws preflight` again. Verifying the install is the point:');
    console.log('  an install that reported success and did not put the binary on PATH is');
    console.log('  the common failure, and it is invisible until something else breaks.');
  }

  if (unknown.length) {
    console.log('\nCould not determine (present but the probe failed). Not a pass:');
    for (const u of unknown) console.log(`  - ${u.name || u.id}: ${u.detail}`);
  }

  if (optional.length) {
    console.log('\nOptional, missing, nothing is blocked:');
    for (const o of optional) console.log(`  - ${o.name || o.id}`);
  }

  if (ready) console.log('\nReady. Everything required for this project is present.\n');
  else console.log('');

  return ready || !flags.strict ? 0 : 1;
}

// --- digest -----------------------------------------------------------------
// The sha256 that narrows an acknowledgement to one matched value. Computed
// here, on this machine, from the file itself, because no report carries it:
// a hash of a human-chosen password in a public PR comment is a guess-checker.
// Reading the value from the file also keeps it out of shell history.

function runDigest() {
  const target = positionals[1];
  const m = target?.match(/^(.+?)(?::(\d+))?$/);
  if (!m) {
    console.error('Usage: sws digest <path>[:<line>]');
    return 2;
  }
  const [, rel, lineArg] = m;
  const p = resolve(root, rel);
  if (!existsSync(p)) {
    console.error(`No such file: ${rel}`);
    return 2;
  }
  const hits = scanSecrets(readFileSync(p, 'utf8'))
    .filter((s) => !s.placeholder && (!lineArg || s.line === Number(lineArg)));
  if (!hits.length) {
    console.log(`  Nothing the secrets check would report in ${rel}${lineArg ? ` at line ${lineArg}` : ''}.`);
    return 0;
  }
  for (const s of hits) console.log(`  ${rel}:${s.line}  ${s.label}  sha256: ${sha256(s.value)}`);
  console.log('');
  console.log('  Only if a match is NOT a credential, accept just that one, in .sws/acknowledged.yml:');
  console.log(`    - check: minweb.no-secrets\n      path: ${rel.replace(/^\.\//, '')}\n      sha256: <from above>`);
  console.log('  A real credential is rotated, never accepted.');
  return 0;
}

// --- prior art --------------------------------------------------------------
// `find` searches the curated catalog: see src/prior-art.mjs for what a match
// does and does not mean. The catalog is located the way the standards are, in
// the project first and then beside this CLI, with one difference: a project
// whose own standards carry no prior-art directory falls through to the bundled
// copy rather than reporting nothing.

function runPriorArt() {
  const sub = positionals[1];

  if (sub === 'scan') {
    console.log('prior-art scan is not implemented yet. It will index Stanford');
    console.log('projects on this machine (metadata only) to .sws/prior-art.local.yml,');
    console.log('which is gitignored and never transmitted.');
    console.log('');
    console.log('To search the curated catalog:  sws prior-art find "<what you are building>"');
    return 0;
  }

  const usage = 'Usage: sws prior-art find "<what you are building>" [--json] [--limit <n>]';
  if (!sub) { console.log(usage); return 0; }
  if (sub !== 'find') { console.error(usage); return 2; }

  const query = positionals.slice(2).join(' ').trim();
  if (!query) { console.error(usage); return 2; }

  const bundled = resolve(HERE, '..', '..', '..', 'standards');
  const dir = findCatalog(flags.standards
    ? [resolve(flags.standards)]
    : [join(root, '.sws', 'standards'), join(root, 'standards'), bundled]);
  if (!dir) {
    console.error('Could not find the prior-art catalog: looked in .sws/standards/prior-art/, '
      + 'standards/prior-art/, and beside this CLI. Pass --standards <dir>.');
    return 2;
  }

  const limit = Number.parseInt(flags.limit ?? '5', 10);
  if (!Number.isInteger(limit) || limit < 1) {
    console.error('--limit takes a whole number, 1 or more.');
    return 2;
  }

  let catalog;
  try { catalog = loadCatalog(dir); }
  catch (err) {
    console.error(`Could not read the prior-art catalog in ${dir}: ${err.message}`);
    return 2;
  }
  const { entries, sources } = catalog;
  const { terms, results, total } = search(entries, query, { limit });
  if (!terms.length) {
    console.error(`Nothing to search for in "${query}": every word is too common to tell one entry from another.`);
    console.error('Name the thing: sws prior-art find "event listing", "faceted search", "giving form".');
    return 2;
  }

  // Shown relative to the project when the catalog is inside it.
  const rel = relative(root, dir);
  const shownDir = (!rel.startsWith('..') && !isAbsolute(rel) ? rel : dir).split('\\').join('/');
  const out = { query, dir: shownDir, sources, entries, terms, results, total };
  console.log(flags.format === 'json' ? findJson(out) : findText(out));
  return 0;
}

// --- dispatch ---------------------------------------------------------------

switch (cmd) {
  case 'preflight':
    process.exit(runPreflight());
    break;
  case 'doctor':
  case 'check':
    process.exit(await run());
    break;
  case 'a11y':
    process.exit(await a11y());
    break;
  case 'perf':
    process.exit(await perf());
    break;
  case 'digest':
    process.exit(runDigest());
    break;
  case 'prior-art':
    process.exit(runPriorArt());
    break;
  case 'version':
    if (!OWN_VERSION) {
      console.error('sws: could not read the version of @su-sws/synthetic-web-team');
      process.exit(1);
    }
    console.log(OWN_VERSION);
    process.exit(0);
    break;
  default:
    console.log(USAGE);
    process.exit(cmd ? 2 : 0);
}
