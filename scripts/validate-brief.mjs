#!/usr/bin/env node
// `--format brief` and `--no-history`, against scratch projects.
//
// The brief format is what a script or an agent reads on every turn of a build,
// check, fix loop, so the things that would hurt it are the things held here:
//
//   - it must say the same thing as the JSON format about the same tree (score,
//     counts, blocking) and exit with the same code, or the two disagree about
//     whether a project is in trouble
//   - it must stay small whatever the project looks like, and say what it left
//     out, or a short list reads as a complete one
//   - its list of placeholder manifest fields must match the installer's
//     `incomplete[]`, or there are two definitions of "not filled in yet"
//   - `--no-history` must write nothing, or a run nobody asked for moves the
//     baseline a person's next `sws doctor` compares against
//
// Everything that can run through the real CLI does, because the exit code and
// the bytes on stdout are what a caller acts on.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { renderBrief, renderJson, score } from '../packages/cli/src/report.mjs';
import { BRIEF_CEILING, BRIEF_SCHEMA, manifestIncomplete, unknownReason, standardFor } from '../packages/cli/src/brief.mjs';

const CLI = resolve('packages/cli/bin/sws.mjs');
const WIZARD = resolve('packages/wizard/bin/wizard.mjs');
const STANDARDS = resolve('standards');

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) { passes++; console.log(`OK     ${msg}`); }
  else { console.log(`::error::${msg}`); console.log(`FAIL   ${msg}`); failures++; }
};
const scenario = (name) => console.log(`\n${name}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bytes = (s) => Buffer.byteLength(s, 'utf8');

// Assembled at run time, so this file is not a finding in this repository's
// own secrets check.
const KEY = ['Xk29dLq8', '3mZpQw01', 'vB7n'].join('');

const KEYS = ['schema', 'command', 'recipe', 'standards', 'versions', 'score', 'counts', 'blocking',
  'failing', 'unknown', 'manual', 'manifest', 'acknowledgements', 'next', 'dropped'];

const OWNERS = {
  business: { name: 'Pat Example', email: 'pat@stanford.edu' },
  technical: { name: 'Sam Example', email: 'sam@stanford.edu' },
};
const MANIFEST = { recipe: 'astro-static', site: { name: 'Scratch', url: 'https://scratch.stanford.edu' }, owners: OWNERS };
// A page that builds and gets almost everything wrong: no footer, no Identity
// Bar, no lang, no alt.
const BAD_PAGE = '<!doctype html><html><head><title>x</title></head><body><h1>Hi</h1><img src="a.png"></body></html>\n';

const scratch = [];
function project(files, { git = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sws-brief-'));
  scratch.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), typeof text === 'string' ? text : YAML.stringify(text));
  }
  if (git) {
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
  }
  return root;
}

const ENV = { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', GITHUB_REPOSITORY: '', NO_COLOR: '1' };

// `standards: false` leaves the CLI to find them itself, as it would in a
// project that vendored them.
function sws(root, cmd, format, { args = [], standards = true, history = false } = {}) {
  const argv = [CLI, cmd, '--format', format, '--no-publish', '--no-summary',
    ...(history ? [] : ['--no-history']), ...(standards ? ['--standards', STANDARDS] : []), ...args];
  const r = spawnSync('node', argv, { cwd: root, encoding: 'utf8', env: ENV });
  let doc = null;
  try { doc = JSON.parse(r.stdout); } catch { /* left null; the caller checks */ }
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr, doc };
}

const HISTORY = join('.sws', 'score-history.json');
const entriesIn = (root) => JSON.parse(readFileSync(join(root, HISTORY), 'utf8')).entries.length;

// Every `read` and every `path` in a brief must open from the project root.
const opens = (root, p) => existsSync(isAbsolute(p) ? p : join(root, p.replace(/:\d+$/, '')));

function wellFormed(r, label) {
  check(r.doc !== null, `${label}: stdout parses as JSON`);
  if (!r.doc) return false;
  check(r.stdout === `${JSON.stringify(r.doc)}\n`, `${label}: stdout is exactly one line of JSON and nothing else`);
  check(same(Object.keys(r.doc), KEYS), `${label}: the top-level keys are the stable set, in order (${Object.keys(r.doc).join(', ')})`);
  check(r.doc.schema === BRIEF_SCHEMA, `${label}: schema ${BRIEF_SCHEMA}`);
  check(bytes(r.stdout) <= BRIEF_CEILING, `${label}: ${bytes(r.stdout)} bytes, within the ${BRIEF_CEILING} byte ceiling`);
  check(r.doc.next.every((n) => n.kind && n.why && (n.command || n.path)),
    `${label}: every next[] entry has a kind, a why, and a command or a path`);
  check(r.doc.unknown.manual + r.doc.unknown.actionable === r.doc.unknown.count
    && r.doc.unknown.reasons.reduce((n, x) => n + x.count, 0) === r.doc.unknown.actionable,
  `${label}: unknown splits into manual and actionable, and the reasons add up`);
  return true;
}

// --- a clean report ----------------------------------------------------------
// Built from the real criteria rather than from a scratch site: a project that
// passes every automated check is a whole compliant build, and what is under
// test here is what the format says when there is nothing to fix.

const criteria = YAML.parse(readFileSync(join(STANDARDS, 'recipes', 'astro-static', 'acceptance.yml'), 'utf8')).criteria;
const byId = new Map(criteria.map((c) => [c.id, c]));
const finding = (c, state, extra = {}) => ({
  id: c.id, state, detail: state === 'unknown' ? 'manual step, not automatable' : 'fine',
  weight: c.weight ?? 0, severity: c.severity ?? 'warn', blocking: c.severity === 'block', policy: c.policy ?? null, ...extra,
});
const facts = (over = {}) => ({
  tool: '9.9.9', projectVersion: '9.9.9', standards: '.sws/standards',
  standardPath: (f) => `.sws/standards/${f}`,
  manifestPresent: true, manifest: MANIFEST, ackEntries: [], now: new Date('2026-06-01'),
  builtPages: 3, buildScript: true, packageManager: 'npm', localCli: true, declaresPackage: true, ...over,
});
const payload = (findings, over = {}) => ({
  command: 'doctor', recipe: 'astro-static', findings, sc: score(findings),
  blocking: findings.filter((f) => f.blocking && f.state === 'fail'), criteria: byId, facts: facts(over),
});

scenario('a clean project: nothing to fix, and the brief says only that');
{
  const findings = criteria.map((c) => finding(c, c.manual ? 'unknown' : 'pass'));
  const text = renderBrief(payload(findings));
  const doc = JSON.parse(text);
  const manual = criteria.filter((c) => c.manual).length;
  check(same(Object.keys(doc), KEYS), 'the top-level keys are the stable set, present even when empty');
  check(doc.score.value === 100 && doc.failing.count === 0 && doc.failing.top.length === 0, 'score 100 and no failures');
  check(doc.unknown.actionable === 0 && doc.unknown.reasons.length === 0, 'nothing unknown that a command would clear');
  check(doc.manual.count === manual && doc.manual.ids.length === manual, `the ${manual} manual items are counted and named, apart from the unknowns`);
  check(doc.manifest.present && doc.manifest.incomplete.length === 0, 'the manifest is complete');
  check(doc.next.length === 1 && doc.next[0].kind === 'confirm-manual',
    'the only next step is the one a person has to take: a clean run is a floor, and the brief does not call it done');
  check(Object.values(doc.dropped).every((n) => n === 0), 'nothing was dropped');
  check(bytes(text) < 2048, `a clean brief is ${bytes(text)} bytes, under 2 KB`);
  check(!text.includes('\n'), 'one line');
}

// --- a failing project -------------------------------------------------------

scenario('a failing project: same verdict as the JSON format, plus what to do about it');
{
  const root = project({
    'package.json': JSON.stringify({ scripts: { build: 'astro build' } }),
    '.sws/manifest.yml': MANIFEST,
    'dist/index.html': BAD_PAGE,
  });
  const b = sws(root, 'check', 'brief');
  const j = sws(root, 'check', 'json');
  if (wellFormed(b, 'failing project')) {
    const d = b.doc;
    check(same(d.score, j.doc.score) && same(d.counts, j.doc.counts) && same(d.blocking, j.doc.blocking) && d.recipe === j.doc.recipe,
      'score, counts, blocking and recipe are the JSON format\'s, to the byte');
    check(d.failing.count === j.doc.counts.fail && d.failing.count > 5, `every failure is counted (${d.failing.count})`);
    check(d.failing.top.length > 0 && d.failing.top.length <= 3 && d.dropped.failing === d.failing.count - d.failing.top.length,
      `${d.failing.top.length} are shown, and dropped.failing says how many are not (${d.dropped.failing})`);
    const weights = d.failing.top.map((t) => t.weight);
    check(same(weights, [...weights].sort((x, y) => y - x)), `the heaviest failures come first (${weights.join(', ')})`);
    const full = new Map(j.doc.findings.map((f) => [f.id, f]));
    check(d.failing.top.every((t) => full.get(t.id)?.state === 'fail' && t.title && typeof t.weight === 'number'),
      'each one is a real failing finding, with a title and its weight');
    check(d.failing.top.some((t) => t.fix), 'the fix hint comes along when the finding has one');
    check(d.failing.top.every((t) => !t.fix || full.get(t.id).fix), 'and is never invented when it does not');
    const reads = d.failing.top.filter((t) => t.read);
    check(reads.length > 0 && reads.every((t) => opens(root, t.read)), `every standards path to read exists (${reads.map((t) => t.read.split('/').slice(-2).join('/')).join(', ')})`);
    check(d.unknown.count === j.doc.counts.unknown, 'unknown is the JSON format\'s count');
    check(d.unknown.reasons.some((r) => r.reason === 'not-run'), 'the browser checks are unknown because they were not run, and it says so');
    check(!d.unknown.reasons.some((r) => r.reason === 'no-build'), 'not because there is no build: there is one');
    const kinds = d.next.map((n) => n.kind);
    check(!kinds.includes('build'), 'so next[] does not ask for a build');
    check(kinds.includes('run-a11y') && kinds.includes('run-perf'), 'it asks for the browser runs');
    check(kinds.includes('fix') && kinds.indexOf('run-a11y') < kinds.indexOf('fix'), 'then names failures to fix');
    check(kinds.at(-1) === 'verify' && /--no-history/.test(d.next.at(-1).command), 'and ends by running the check again, without recording history');
    const swsCommands = d.next.filter((n) => /(^| )sws /.test(n.command ?? ''));
    check(swsCommands.length >= 3 && swsCommands.every((n) => n.command.startsWith('npx --no-install sws ')),
      'every sws command uses --no-install, so it can never fetch the unrelated `sws` package');
    check(kinds.includes('add-dependency') && kinds.indexOf('add-dependency') < kinds.indexOf('run-a11y'),
      'and since this project has no local CLI, adding it comes before the first command that needs it');
  }
}

scenario('no build: the reason is the build, and the build comes first');
{
  const withScript = project({ 'package.json': JSON.stringify({ scripts: { build: 'astro build' } }), '.sws/manifest.yml': MANIFEST });
  const a = sws(withScript, 'doctor', 'brief');
  if (wellFormed(a, 'no build')) {
    const top = a.doc.unknown.reasons[0];
    check(top?.reason === 'no-build' && top.count > 10, `most unknowns are "no-build" (${top?.count})`);
    const build = a.doc.next.find((n) => n.kind === 'build');
    check(build?.command === 'npm run build', 'next[] names the project\'s own build script');
    const kinds = a.doc.next.map((n) => n.kind);
    check(kinds.indexOf('build') < kinds.indexOf('run-a11y'), 'before the browser runs that need its output');
  }

  const yarn = project({ 'package.json': JSON.stringify({ scripts: { build: 'astro build' } }), 'yarn.lock': '', '.sws/manifest.yml': MANIFEST });
  check(sws(yarn, 'doctor', 'brief').doc?.next.find((n) => n.kind === 'build')?.command === 'yarn build',
    'a yarn project is told `yarn build`: never convert a project');

  const bare = project({ '.sws/manifest.yml': MANIFEST });
  const build = sws(bare, 'doctor', 'brief').doc?.next.find((n) => n.kind === 'build');
  check(build && !build.command && /recipes\/astro-static\/RECIPE\.md$/.test(build.path) && opens(bare, build.path),
    'with no build script there is no command to run, so it points at the recipe instead');
}

scenario('no manifest: said once, and nothing is listed as a placeholder');
{
  const r = sws(project({ 'README.md': 'x\n' }), 'doctor', 'brief');
  if (wellFormed(r, 'no manifest')) {
    check(r.doc.manifest.present === false && r.doc.manifest.incomplete.length === 0, 'manifest.present is false and incomplete is empty');
    check(r.doc.next.some((n) => n.kind === 'create-manifest'), 'next[] says to create it');
    check(!r.doc.next.some((n) => n.kind === 'fix' && n.id === 'manifest.present'), 'and does not also list it as a fix');
    check(r.doc.unknown.reasons.some((x) => x.reason === 'no-manifest'), 'the checks that read it are unknown for that reason');
  }
}

// --- placeholders and overdue acknowledgements -------------------------------

scenario('placeholder owners: the same fields the installer reports as incomplete');
{
  const install = (answers) => {
    const root = mkdtempSync(join(tmpdir(), 'sws-brief-'));
    scratch.push(root);
    const out = execFileSync('node', [WIZARD, 'add', root, '--json', '--editors', 'claude-code',
      '--answers', JSON.stringify(answers)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { root, result: JSON.parse(out) };
  };

  const { root, result } = install({});
  const r = sws(root, 'doctor', 'brief', { standards: false });
  if (wellFormed(r, 'unattended install')) {
    check(result.incomplete.length === 6, `the installer reports ${result.incomplete.length} placeholder fields`);
    check(same(r.doc.manifest.incomplete, result.incomplete),
      `the brief lists the same ones, in the same order (${r.doc.manifest.incomplete.join(', ')})`);
    const step = r.doc.next.find((n) => n.kind === 'complete-manifest');
    check(step?.path === '.sws/manifest.yml' && same(step.fields, result.incomplete), 'next[] carries them, with the file to edit');
    check(/never invent/i.test(step?.why ?? ''), 'and says to ask rather than invent');
    check(!r.doc.next.some((n) => n.kind === 'fix' && n.id === 'minweb.ownership'), 'the ownership failure is not listed a second time as a fix');
    check(r.doc.standards === '.sws/standards', 'the standards are the project\'s own vendored copy');
    const reads = r.doc.failing.top.filter((t) => t.read);
    check(reads.length > 0 && reads.every((t) => t.read.startsWith('.sws/standards/') && opens(root, t.read)),
      'so the paths to read are relative to the project, and exist there');
    check(r.doc.versions.tool === result.version && r.doc.versions.project === result.version, 'tool and project versions agree after a fresh install');
    check(!r.doc.next.some((n) => n.kind === 'update-standards'), 'so there is no update step');
  }

  const filled = install({
    siteName: 'Scratch Unit', unit: 'Scratch', url: 'https://scratch.stanford.edu',
    businessOwnerName: 'Pat Example', businessOwnerEmail: 'pat@stanford.edu',
    techAdminName: 'Sam Example', techAdminEmail: 'sam@stanford.edu',
  });
  const f = sws(filled.root, 'doctor', 'brief', { standards: false });
  check(filled.result.incomplete.length === 0 && same(f.doc?.manifest.incomplete, []), 'with every answer given, both lists are empty');
  check(!f.doc?.next.some((n) => n.kind === 'complete-manifest'), 'and the step is gone');

  // One field at a time, so a field cannot be reported under another's name.
  for (const [field, patch] of [
    ['owners.technical.email', { owners: { ...OWNERS, technical: { name: 'Sam Example', email: null } } }],
    ['owners.business.name', { owners: { ...OWNERS, business: { name: '', email: 'pat@stanford.edu' } } }],
    ['site.name', { site: { name: 'Example Unit', url: 'https://scratch.stanford.edu' } }],
    ['site.url', { site: { name: 'Scratch' } }],
  ]) {
    check(same(manifestIncomplete({ ...MANIFEST, ...patch }), [field]), `a manifest missing only ${field} reports only ${field}`);
  }

  // A project on older standards than the tool.
  const record = join(root, '.sws', 'installed.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), version: '0.0.1' }));
  const old = sws(root, 'doctor', 'brief', { standards: false });
  check(old.doc?.versions.project === '0.0.1' && old.doc.next.some((n) => n.kind === 'update-standards'),
    'a project installed from an older version says so as data, with the update as a step');
}

scenario('an acknowledgement past its review date is listed, whether or not its check still fails');
{
  const entry = (extra) => ({ reason: 'test', accepted_by: 'test@stanford.edu', date: '2020-01-01', ...extra });
  const root = project({
    'package.json': '{}',
    '.sws/manifest.yml': MANIFEST,
    '.sws/acknowledged.yml': [
      entry({ check: 'minweb.siteimprove', review_by: '2021-06-01' }),
      entry({ check: 'manifest.present', review_by: '2020-03-01' }),
      entry({ check: 'workflow.push-to-main-deploys', review_by: '2999-01-01' }),
    ],
  });
  const b = sws(root, 'doctor', 'brief');
  const j = sws(root, 'doctor', 'json');
  if (wellFormed(b, 'overdue')) {
    const d = b.doc;
    check(d.acknowledgements.entries === 3, 'all three entries are counted');
    check(same(d.acknowledgements.overdue.map((o) => o.check), ['manifest.present', 'minweb.siteimprove']),
      'the two past their date are listed, oldest first; the one due in 2999 is not');
    check(d.acknowledgements.overdue[0].review_by === '2020-03-01', 'each with its review date');
    check(j.doc.findings.find((f) => f.id === 'manifest.present').state === 'pass',
      'one of them covers a check that passes today, which the findings alone would never surface');
    check(/review overdue since 2021-06-01/.test(j.doc.findings.find((f) => f.id === 'minweb.siteimprove').detail),
      'and the other agrees with the note the full report already prints');
    const step = d.next.find((n) => n.kind === 'review-acknowledgement');
    check(step?.path === '.sws/acknowledged.yml' && /2 accepted risk/.test(step.why), 'next[] points at the file, as a question for a person');
    check(d.counts.acknowledged === j.doc.counts.acknowledged && d.counts.acknowledged >= 1, 'accepted risks still count as accepted');
  }
}

// --- the size ceiling --------------------------------------------------------

scenario('the size ceiling holds on a project built to break it');
{
  const long = (n) => 'x'.repeat(n);
  const findings = [];
  for (let i = 0; i < 80; i++) {
    findings.push({
      id: `made.up.finding-with-a-very-long-identifier-${long(40)}-${i}`, state: 'fail',
      detail: `page ${i}: ${'a long explanation of what is wrong. '.repeat(60)}`,
      fix: 'a long explanation of how to fix it. '.repeat(60),
      weight: i % 7, severity: 'warn', blocking: false, policy: 'brand',
    });
  }
  const reasons = ['no built HTML found', 'axe has not been run. Run `sws a11y`', 'no manifest to read', 'something nobody classified',
    'results predate the current build', 'tailwindcss not installed', 'not a git repository'];
  for (let i = 0; i < 200; i++) {
    findings.push({ id: `a11y.unknown-${long(30)}-${i}`, state: 'unknown', detail: `${reasons[i % reasons.length]} ${long(300)}`,
      weight: 1, severity: 'warn', blocking: false, policy: null });
  }
  findings.push(...criteria.filter((c) => c.manual).map((c) => finding(c, 'unknown')));
  findings.push({ id: 'minweb.no-secrets', state: 'fail', detail: 'src/a.js:1 looks like a token', fix: long(900),
    weight: 10, severity: 'block', blocking: true, policy: 'minweb',
    locations: Array.from({ length: 50 }, (_, i) => ({ path: `src/${long(80)}/${i}.js`, line: i + 1, label: 'token' })) });
  const deep = `/${Array.from({ length: 12 }, () => long(20)).join('/')}/standards`;
  const text = renderBrief(payload(findings, {
    standards: deep, standardPath: (f) => `${deep}/${f}`, projectVersion: '0.0.1',
    manifest: {}, localCli: false, declaresPackage: false, buildScript: false,
    ackEntries: Array.from({ length: 60 }, (_, i) => ({ check: `made.up.${long(40)}.${i}`, review_by: '2020-01-01', path: `vendor/${long(60)}` })),
  }));
  let doc = null;
  try { doc = JSON.parse(text); } catch { /* checked below */ }
  check(doc !== null, 'still valid JSON');
  check(bytes(text) <= BRIEF_CEILING, `${bytes(text)} bytes, within the ${BRIEF_CEILING} byte ceiling`);
  if (doc) {
    check(same(Object.keys(doc), KEYS), 'still every stable key');
    check(doc.failing.count === 81 && doc.failing.top.length < 81, `failing.count is the true count (${doc.failing.count}), not the number shown (${doc.failing.top.length})`);
    check(doc.dropped.failing === doc.failing.count - doc.failing.top.length && doc.dropped.failing > 0, `dropped.failing accounts for the rest (${doc.dropped.failing})`);
    check(doc.dropped.overdue === 60 - doc.acknowledgements.overdue.length && doc.dropped.overdue > 0, 'dropped.overdue too');
    check(doc.dropped.manual === doc.manual.count - doc.manual.ids.length, 'and dropped.manual');
    check(doc.unknown.count === 200 + doc.manual.count && doc.unknown.reasons.reduce((n, r) => n + r.count, 0) === 200, 'every unknown is still counted under a reason');
    check(doc.blocking[0] === 'minweb.no-secrets' && doc.next[0]?.kind === 'rotate-credential',
      'the blocking finding survives every cut, and is still the first thing to do');
    check(doc.dropped.next > 0 && doc.next.at(-1).kind === 'verify', 'next[] is cut from the middle: the closing verify step stays last');
  }
}

// --- exit codes --------------------------------------------------------------

scenario('exit codes match --format json, case by case');
{
  const plain = project({ 'package.json': '{}', '.sws/manifest.yml': MANIFEST, 'dist/index.html': BAD_PAGE });
  const leak = project({ 'package.json': '{}', '.sws/manifest.yml': MANIFEST, 'src/config.js': `const secret = '${KEY}';\n` });
  const cases = [
    ['doctor on a failing project', plain, 'doctor', [], 0],
    ['check on a failing project', plain, 'check', [], 0],
    ['check --strict on a failing project', plain, 'check', ['--strict'], 1],
    ['doctor --strict on a failing project', plain, 'doctor', ['--strict'], 0],
    ['doctor with a committed credential', leak, 'doctor', [], 0],
    ['check with a committed credential', leak, 'check', [], 1],
    ['check with a recipe that does not exist', plain, 'check', ['--recipe', 'no-such-recipe'], 2],
  ];
  for (const [name, root, cmd, args, want] of cases) {
    const b = sws(root, cmd, 'brief', { args });
    const j = sws(root, cmd, 'json', { args });
    check(b.exit === j.exit && b.exit === want, `${name}: brief exits ${b.exit}, json exits ${j.exit}, expected ${want}`);
  }

  const b = sws(leak, 'check', 'brief');
  if (wellFormed(b, 'committed credential')) {
    const top = b.doc.failing.top[0];
    check(same(b.doc.blocking, ['minweb.no-secrets']), 'blocking names the one check that fails CI');
    check(top?.id === 'minweb.no-secrets' && top.blocking === true && same(top.locations, ['src/config.js:1']),
      'it is the first failure listed, marked blocking, with where it is');
    check(b.doc.next[0].kind === 'rotate-credential' && b.doc.next[0].path === 'src/config.js:1', 'and the first step is to rotate it');
    check(!b.stdout.includes(KEY) && !/sha256/.test(b.stdout), 'neither the value nor its hash is in the brief');
  }
}

// --- --no-history -------------------------------------------------------------

scenario('--no-history writes nothing; a normal run still records');
{
  const root = project({ 'README.md': 'x\n' });
  for (const [cmd, format] of [['doctor', 'brief'], ['check', 'brief'], ['doctor', 'json'], ['check', 'terminal'], ['doctor', 'markdown']]) {
    sws(root, cmd, format);
    check(!existsSync(join(root, '.sws')), `${cmd} --format ${format} --no-history leaves no .sws/ behind in a project that had none`);
  }

  const before = sws(root, 'doctor', 'json');
  const normal = sws(root, 'doctor', 'json', { history: true });
  check(existsSync(join(root, HISTORY)) && entriesIn(root) === 1, 'a normal run writes .sws/score-history.json, with one entry');
  check(before.stdout === normal.stdout, 'and the report itself is identical with and without the flag');

  const recorded = readFileSync(join(root, HISTORY), 'utf8');
  const quiet = sws(root, 'doctor', 'brief');
  check(readFileSync(join(root, HISTORY), 'utf8') === recorded, '--no-history after that leaves the file byte for byte as it was');
  check(/since your last local run/.test(quiet.stderr), 'while still reading it: the trend is reported');
  check(quiet.doc !== null && quiet.stdout === `${JSON.stringify(quiet.doc)}\n`, 'on stderr, so stdout stays one JSON document');

  sws(root, 'check', 'brief', { history: true });
  check(entriesIn(root) === 2, 'a normal run in the brief format records, like any other format');
}

// --- the JSON format is untouched --------------------------------------------

scenario('the JSON format is what it was');
{
  const root = project({ 'package.json': '{}', '.sws/manifest.yml': MANIFEST, 'dist/index.html': BAD_PAGE });
  const j = sws(root, 'doctor', 'json');
  check(same(Object.keys(j.doc), ['recipe', 'score', 'blocking', 'counts', 'findings']), 'the same five top-level keys, in the same order');
  check(j.stdout === `${JSON.stringify(j.doc, null, 2)}\n`, 'two-space indented, one trailing newline');
  const allowed = new Set(['id', 'state', 'detail', 'fix', 'weight', 'severity', 'blocking', 'policy', 'locations']);
  check(j.doc.findings.every((f) => Object.keys(f).every((k) => allowed.has(k))), 'findings carry no new keys');
  const findings = j.doc.findings;
  check(renderJson({ findings, sc: score(findings), recipe: j.doc.recipe, blocking: [] }) === j.stdout.trimEnd(),
    'and renderJson reproduces the CLI\'s output from its own findings');
}

// --- the two derivations -----------------------------------------------------

scenario('why a finding is unknown, from the text the checks actually write');
{
  const cases = [
    ['no built HTML found; run the build first', 'no-build'],
    ['no build output at /tmp/x/dist; run the build first', 'no-build'],
    ['axe has not been run. Run `sws a11y` (needs @playwright/test and @axe-core/playwright in this project)', 'not-run'],
    ['hover and focus states have not been measured. Run `sws a11y` (needs @playwright/test in this project)', 'not-run'],
    ['performance budget has not been measured. Run `sws perf` (needs @playwright/test in this project)', 'not-run'],
    ['axe results predate the current build (build is 40s newer); re-run `sws a11y`', 'stale'],
    ['axe covered 2 of 6 built page(s); re-run `sws a11y`', 'incomplete'],
    ['axe did not complete (deps-missing): @axe-core/playwright is not installed', 'deps-missing'],
    ['the state audit did not complete (browser-unavailable): Chromium is not downloaded', 'browser-missing'],
    ['measurement did not complete (partial): 1 route errored', 'incomplete'],
    ['no manifest to read', 'no-manifest'],
    ['declared as "^8.0.0" but not installed; run install first', 'not-installed'],
    ['not a git repository, or git unavailable; cannot enumerate tracked files', 'no-git'],
    ['no check implemented yet, so its 3 point(s) are withheld. Planned.', 'unimplemented'],
    ['no footer to inspect', 'other'],
  ];
  for (const [detail, want] of cases) {
    const got = unknownReason({ id: 'x.y', detail }, {});
    check(got === want, `"${detail.slice(0, 48)}" is ${want}${got === want ? '' : ` (got ${got})`}`);
  }
  // The checks' own source, so a reworded message is caught here and not by a
  // reader who suddenly sees "other".
  const src = readFileSync(resolve('packages/cli/src/checks.mjs'), 'utf8');
  for (const phrase of ['no built HTML found', 'has not been run', 'have not been measured', 'has not been measured',
    'predate the current build', 'did not complete (${r.status})', 'no manifest to read', 'not a git repository']) {
    check(src.includes(phrase), `checks.mjs still writes "${phrase}"`);
  }
  check(unknownReason({ id: 'footer.internal-error', detail: 'check crashed: boom' }, {}) === 'crashed', 'a crashed check is "crashed"');
  check(unknownReason({ id: 'x.y', detail: 'anything at all' }, { manual: true }) === 'manual', 'a manual criterion is "manual", whatever its detail says');
  const guess = { id: 'x.y', detail: 'no check produced a result. Usually means a prerequisite is missing: no build output, so run the build first' };
  check(unknownReason(guess, {}, { built: false }) === 'no-build' && unknownReason(guess, {}, { built: true }) === 'no-result',
    'a criterion with no finding is "no-build" only when there really is no build');
}

scenario('the standards file to read, for every criterion in every recipe');
{
  check(standardFor({ contract: 'standards/fragments/global-footer.yml', check: 'footer', policy: 'brand' }) === 'fragments/global-footer.yml',
    'a contract the criterion names wins');
  check(standardFor({ check: 'decanter', policy: 'patterns' }) === 'patterns/decanter.md', 'then the file its check is written against');
  check(standardFor({ check: 'a11y', policy: 'accessibility' }) === 'policy/accessibility.md', 'then its policy chapter');
  check(standardFor({ check: 'build', policy: null }) === null, 'and nothing at all when nothing can be derived');

  let derived = 0;
  const missing = [];
  for (const recipe of readdirSync(join(STANDARDS, 'recipes'))) {
    const p = join(STANDARDS, 'recipes', recipe, 'acceptance.yml');
    if (!existsSync(p)) continue;
    const doc = YAML.parse(readFileSync(p, 'utf8')) || {};
    for (const c of [...(doc.criteria ?? []), ...(doc.overrides ?? [])]) {
      const rel = standardFor(c);
      if (!rel) continue;
      derived++;
      if (!existsSync(join(STANDARDS, rel))) missing.push(`${recipe}:${c.id} -> ${rel}`);
    }
  }
  check(derived > 40 && missing.length === 0, `${derived} criteria derive a path, and every one exists${missing.length ? `; missing: ${missing.join(', ')}` : ''}`);
}

scenario('the help text names what was added');
{
  const help = spawnSync('node', [CLI, '--help'], { encoding: 'utf8' }).stdout;
  check(/terminal \| json \| markdown \| brief/.test(help), '--format lists brief');
  check(/--no-history/.test(help), '--no-history is documented');
}

// A vendored copy of the standards inside the project is found without a flag.
scenario('a project that vendors its standards is read from them');
{
  const root = project({ 'package.json': '{}', '.sws/manifest.yml': MANIFEST, 'dist/index.html': BAD_PAGE });
  cpSync(STANDARDS, join(root, '.sws', 'standards'), { recursive: true });
  const r = sws(root, 'doctor', 'brief', { standards: false });
  check(r.doc?.standards === '.sws/standards', 'standards is the relative path');
  check(r.doc?.failing.top.filter((t) => t.read).every((t) => t.read.startsWith('.sws/standards/') && opens(root, t.read)),
    'and so is every path to read');
}

for (const root of scratch) rmSync(root, { recursive: true, force: true });

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
