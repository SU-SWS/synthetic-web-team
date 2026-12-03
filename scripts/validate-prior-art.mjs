#!/usr/bin/env node
// `sws prior-art find`, against the shipped catalog and against scratch ones.
//
// The contract tells every agent to run this before building, so three things
// have to hold or the advice does harm:
//
//   - A CAUTIONARY ENTRY IS FOUND, AND SAYS SO. Those entries exist so people
//     stop copying a repo. A search that hid them would leave the repo findable
//     everywhere except the one place that carries the warning.
//   - NOTHING FOUND IS REPORTED AS NOTHING. A weak match presented as a result
//     sends the reader down the wrong path. Half the query's words must match.
//   - THE CATALOG IS FOUND WHERE THE STANDARDS ARE. In the project first
//     (.sws/standards, then a legacy root standards/), then beside the CLI.
//
// Everything runs through the real CLI.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { loadCatalog } from '../packages/cli/src/prior-art.mjs';

const CLI = resolve('packages/cli/bin/sws.mjs');
const STANDARDS = resolve('standards');

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) { passes++; console.log(`OK     ${msg}`); }
  else { console.log(`::error::${msg}`); console.log(`FAIL   ${msg}`); failures++; }
};
const scenario = (name) => console.log(`\n${name}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const scratch = [];
function dir(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sws-prior-'));
  scratch.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), typeof text === 'string' ? text : YAML.stringify(text));
  }
  return root;
}

function find(cwd, query, args = []) {
  const r = spawnSync('node', [CLI, 'prior-art', 'find', ...(query == null ? [] : [query]), ...args], { cwd, encoding: 'utf8' });
  let doc = null;
  try { doc = JSON.parse(r.stdout); } catch { /* text output, or nothing */ }
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr, doc };
}
const names = (r) => (r.doc?.results ?? []).map((x) => x.name);

// A small catalog whose ranking can be reasoned about by hand.
const entry = (name, extra) => ({ name, era: 'decanter-7', rating: 'sound', use_for: [], do_not_use_for: ['implementation'], ...extra });
const FIXTURE = {
  repos: [
    entry('event-listing', { rating: 'sound', use_for: ['A reference nobody else has'] }),
    entry('alpha', { rating: 'cautionary', use_for: ['Event listing with filters'] }),
    entry('bravo', { rating: 'exemplary', use_for: ['Event listing with filters'] }),
    entry('charlie', { what: 'Mentions an event in passing, in its description only.' }),
    entry('delta', { use_for: ['Giving forms and transactional flows'] }),
    entry('echo', { use_for: ['A format for bulletins'] }),
    entry('foxtrot', { use_for: ['Site search'], do_not_use_for: ['Faceted navigation: it predates the search rebuild'] }),
  ],
};
const catalogAt = (prefix, doc = FIXTURE) => ({ [`${prefix}/prior-art/catalog.yml`]: doc });

// --- the shipped catalog -----------------------------------------------------

scenario('the shipped catalog is structured enough to search honestly');
{
  const { entries, sources } = loadCatalog(join(STANDARDS, 'prior-art'));
  check(same(sources, ['patterns/INDEX.md', 'repos.yml', 'catalog.yml']), 'all three sources are read, in lookup order');
  check(entries.length >= 30, `${entries.length} entries`);
  const ratings = new Set(['exemplary', 'sound', 'dated', 'cautionary']);
  const noEra = entries.filter((e) => !e.era || e.era === 'unrecorded').map((e) => e.name);
  const noRating = entries.filter((e) => !ratings.has(e.rating)).map((e) => e.name);
  const noUse = entries.filter((e) => !e.use_for.length).map((e) => e.name);
  check(noEra.length === 0, `every entry carries an era${noEra.length ? `; missing: ${noEra.join(', ')}` : ''}`);
  check(noRating.length === 0, `every entry carries a rating the catalog defines${noRating.length ? `; not: ${noRating.join(', ')}` : ''}`);
  check(noUse.length === 0, `every entry says what to use it for${noUse.length ? `; missing: ${noUse.join(', ')}` : ''}`);
  check(entries.some((e) => e.rating === 'cautionary'), 'and some are cautionary, so the warning path is exercised below');
  check(!entries.some((e) => e.source === 'patterns/INDEX.md'),
    'patterns/INDEX.md contributes none yet: its example entry is inside a code fence, and an example is not prior art');
  check(!entries.some((e) => e.source.endsWith('#sources')), 'the catalog\'s own list of upstream sources is not an entry');
}

scenario('find, in a directory with no standards at all, searches the copy that ships with the CLI');
{
  const cwd = dir();
  const r = find(cwd, 'campaign microsite', ['--json']);
  check(r.exit === 0 && r.doc !== null, 'exit 0, and --json is one JSON document');
  check(r.doc?.catalog.dir === join(STANDARDS, 'prior-art'), 'the bundled catalog was used, and the result says where it is');
  check(names(r).includes('Stanford Engineering Centennial') && names(r).includes('ood-giving-campaign'),
    `the two entries whose use_for says "campaign microsite" are found (${names(r).join(', ')})`);
  check(r.doc?.results.every((x) => x.era && x.rating && Array.isArray(x.use_for) && Array.isArray(x.do_not_use_for)),
    'every result carries era, rating, use_for and do_not_use_for');
  check(r.doc?.results.every((x) => typeof x.cautionary === 'boolean' && x.matched && Array.isArray(x.terms_missing)),
    'and says how it matched, and what did not');
  check(!r.stdout.includes('_fields'), 'the search index does not leak into the output');
  check(same(r.doc?.catalog.not_searched.length, 2), 'it names what was not searched: the local scan and the live org');
  check(same(find(cwd, 'campaign microsite', ['--format', 'json']).doc, r.doc), '--format json is the same document');
}

scenario('a cautionary entry is listed, and flagged');
{
  const cwd = dir();
  const j = find(cwd, 'drupal theme', ['--json']);
  const basic = j.doc?.results.find((x) => x.name === 'stanford_basic');
  check(basic?.rating === 'cautionary' && basic.cautionary === true, 'stanford_basic is found, rating cautionary');
  check(basic?.do_not_use_for.some((x) => /Any new work/.test(x)), 'with the reason not to use it');
  const t = find(cwd, 'drupal theme');
  check(/stanford_basic .*rated CAUTIONARY/.test(t.stdout), 'the terminal output shouts the rating');
  check(/Recorded so people stop copying it/.test(t.stdout), 'and says why the entry exists');
  check(/Use it for:/.test(t.stdout) && /Do not use it for:/.test(t.stdout), 'both halves of the split are printed');
  check(/era decanter-6/.test(t.stdout), 'with the era');
  check(/Standards say what to\s+build it with/.test(t.stdout), 'and the precedence rule closes the output');
}

scenario('nothing found is an answer, not an error and not a stretch');
{
  const cwd = dir();
  const j = find(cwd, 'kubernetes operator', ['--json']);
  check(j.exit === 0 && j.doc?.count === 0 && j.doc.results.length === 0, 'exit 0, count 0, no results');
  check(/No prior art found/.test(j.doc?.note ?? ''), 'the note says so');
  const t = find(cwd, 'kubernetes operator');
  check(t.exit === 0 && /No prior art found for "kubernetes operator"/.test(t.stdout), 'so does the terminal output');
  check(/legitimate answer/.test(t.stdout), 'and that it is a legitimate one');

  const weak = find(cwd, 'event kubernetes operator helm', ['--json']);
  check(weak.doc?.count === 0, 'one matching word in four is not a result');
  const half = find(cwd, 'event listing', ['--json']);
  check(names(half).includes('Stanford Events Calendar') && same(half.doc.results[0].terms_missing, ['listing']),
    'one in two is, and the result names the word that did not match');
}

// --- ranking, on a catalog small enough to check by hand ----------------------

scenario('ranking: the name and use_for outrank a mention; better-rated first on a tie');
{
  const cwd = dir(catalogAt('.sws/standards'));
  const r = find(cwd, 'event listing', ['--json', '--limit', '10']);
  check(same(names(r), ['event-listing', 'bravo', 'alpha', 'charlie']), `order is name, then use_for, then a description (${names(r).join(', ')})`);
  const [, bravo, alpha, charlie] = r.doc.results;
  check(bravo.score === alpha.score && bravo.rating === 'exemplary' && alpha.cautionary,
    'two entries with the same score: the exemplary one is first, and the cautionary one is still there');
  check(same(charlie.matched, { event: ['description'] }) && same(charlie.terms_missing, ['listing']), 'a passing mention ranks last and says how little matched');

  check(same(names(find(cwd, 'forms', ['--json'])), ['delta']), 'a plural finds the plural: "forms" finds "Giving forms"');
  check(same(names(find(cwd, 'form', ['--json'])), ['delta']), 'and the singular finds it too, without matching "format"');
  const dnu = find(cwd, 'faceted', ['--json']).doc?.results[0];
  check(dnu?.name === 'foxtrot' && same(dnu.matched, { faceted: ['do_not_use_for'] }),
    'a match only in do_not_use_for is listed, and labelled as that: "we have this, and it is the wrong reference" is worth knowing');

  const one = find(cwd, 'event listing', ['--json', '--limit', '1']);
  check(one.doc?.results.length === 1 && one.doc.count === 4 && one.doc.dropped === 3, '--limit 1 shows one, and count and dropped account for the rest');
  check(/3 more matched/.test(find(cwd, 'event listing', ['--limit', '1']).stdout), 'the terminal output says more matched');
}

// --- where the catalog is found ----------------------------------------------

scenario('the catalog is found where the standards are');
{
  const unique = (name) => ({ repos: [entry(name, { use_for: ['Zebra crossing patterns'] })] });

  const vendored = dir(catalogAt('.sws/standards', unique('in-dot-sws')));
  const a = find(vendored, 'zebra', ['--json']);
  check(same(names(a), ['in-dot-sws']) && a.doc.catalog.dir === '.sws/standards/prior-art', 'in .sws/standards/prior-art, shown relative to the project');

  const legacy = dir(catalogAt('standards', unique('in-root-standards')));
  const b = find(legacy, 'zebra', ['--json']);
  check(same(names(b), ['in-root-standards']) && b.doc.catalog.dir === 'standards/prior-art', 'in a legacy root standards/prior-art');

  const both = dir({ ...catalogAt('.sws/standards', unique('in-dot-sws')), ...catalogAt('standards', unique('in-root-standards')) });
  check(same(names(find(both, 'zebra', ['--json'])), ['in-dot-sws']), '.sws/standards wins when both exist');

  const noCatalog = dir({ '.sws/standards/fragments/global-footer.yml': 'links: []\n' });
  const c = find(noCatalog, 'campaign microsite', ['--json']);
  check(c.doc?.catalog.dir === join(STANDARDS, 'prior-art') && c.doc.count > 0,
    'a project whose standards carry no prior-art directory falls through to the bundled catalog');

  const elsewhere = dir(catalogAt('custom', unique('explicit')));
  const d = find(dir(), 'zebra', ['--json', '--standards', join(elsewhere, 'custom')]);
  check(same(names(d), ['explicit']), '--standards <dir> is used as given');
  const missing = find(dir(), 'zebra', ['--standards', join(elsewhere, 'nowhere')]);
  check(missing.exit === 2 && /Could not find the prior-art catalog/.test(missing.stderr), 'and a --standards with no catalog under it exits 2, saying so');
}

scenario('a harvested pattern in patterns/INDEX.md is an entry; the example in a code fence is not');
{
  const index = [
    '# Harvested patterns', '',
    '## Entry shape', '', '```markdown', '### <what problem this solves>', '', '- **era**: decanter-8', '- **use_for**: zebra example', '```', '',
    '### Staff directory with photo fallback', '',
    '- **era**: decanter-8', '- **from**: some-unit-site', '- **confirmed**: 2026-11-01, by a person',
    '- **use_for**: zebra listing of people; initials when there is no photo', '- **do_not_use_for**: profile data plumbing', '',
    'Initials in a circle, sized by the same token as the photo.', '',
  ].join('\n');
  const cwd = dir({ '.sws/standards/prior-art/patterns/INDEX.md': index, ...catalogAt('.sws/standards') });
  const r = find(cwd, 'zebra', ['--json']);
  check(same(names(r), ['Staff directory with photo fallback']), 'the real entry is found, and only it');
  const e = r.doc?.results[0];
  check(e?.kind === 'harvested pattern' && e.era === 'decanter-8' && e.source === 'patterns/INDEX.md', 'as a harvested pattern, with its era');
  check(same(e?.do_not_use_for, ['profile data plumbing']) && e.use_for.length === 2, 'and its use_for and do_not_use_for');
}

// --- bad input, help, and the stub that stays a stub -------------------------

scenario('bad input exits 2; the unbuilt scan still says it is unbuilt');
{
  const cwd = dir();
  check(find(cwd, null).exit === 2, 'no query: exit 2');
  const common = find(cwd, 'the site');
  check(common.exit === 2 && /too common/.test(common.stderr), 'a query of only common words: exit 2, with examples of a better one');
  check(find(cwd, 'event', ['--limit', '0']).exit === 2, '--limit 0: exit 2');

  const run = (...args) => spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });
  const scan = run('prior-art', 'scan');
  check(scan.status === 0 && /not implemented yet/.test(scan.stdout) && /prior-art find/.test(scan.stdout),
    '`prior-art scan` exits 0, says it is not built, and points at find');
  check(run('prior-art', 'bogus').status === 2, 'an unknown subcommand: exit 2');
  check(run('prior-art').status === 0, '`prior-art` alone prints its usage and exits 0');
  check(/prior-art find <query>/.test(run('--help').stdout), 'the help text documents find');
}

scenario('the command the contract tells agents to run, runs');
{
  const contract = readFileSync(resolve('AGENTS.md'), 'utf8');
  check(/sws prior-art find "<what you are building>"/.test(contract), 'AGENTS.md still names `sws prior-art find "<what you are building>"`');
  const r = find(dir(), 'what you are building');
  check(r.exit === 2 || r.exit === 0, 'the placeholder itself is handled without a crash');
  check(find(dir(), 'astro decanter 8 tailwind', ['--json']).doc?.results[0]?.name === 'sws-astro',
    'and a real question gets the reference implementation first');
}

for (const d of scratch) rmSync(d, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
