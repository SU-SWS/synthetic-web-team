#!/usr/bin/env node
// The project install, run for real against scratch directories.
//
// validate-emit.mjs checks what plan() says it will write. This checks what
// write() actually does to a repository that already has things in it, which
// is where every data-loss bug in the install so far has lived:
//
//   - a project's own AGENTS.md, with a Next.js block and its own rules, was
//     replaced and reported as `updated`
//   - its CLAUDE.md, exactly `@AGENTS.md` as Next.js writes it, was rewritten
//     for no difference in behaviour
//   - 45 files went into a `standards/` folder at the root, and re-running the
//     install after moving them by hand would have written them there again
//
// Every scenario runs twice where it matters, because "a second run reports
// unchanged" is the property that makes re-running the install safe.

import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync,
  symlinkSync, lstatSync, rmSync, readlinkSync, chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative, delimiter } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { plan, write, contract, STANDARDS_DIR, IMPORT, CONTRACT_BEGIN, CONTRACT_END, INSTALLED_PATH } from '../packages/wizard/src/emit.mjs';
import { EDITORS, detectClaudePlugin, CLAUDE_PLUGIN } from '../packages/wizard/src/detect.mjs';
import { findStandards } from '../packages/cli/src/standards.mjs';
import { scaffold } from '../packages/mcp/src/scaffold.mjs';
import { parseManifest, MANIFEST_FIELDS, field } from '../packages/wizard/src/manifest.mjs';
import YAML from 'yaml';

const SOURCE = resolve('.');
const WIZARD = resolve('packages/wizard/bin/wizard.mjs');
const BLOCK = contract(SOURCE);
const CLAUDE_CODE = EDITORS.filter((e) => e.id === 'claude-code');

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) passes++;
  else { console.log(`::error::${msg}`); console.log(`FAIL  ${msg}`); failures++; }
};
const scenario = (name) => console.log(`\n${name}`);

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const scratch = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'sws-install-')); scratch.push(d); return d; };
const put = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const get = (root, rel) => readFileSync(join(root, rel), 'utf8');
const count = (hay, needle) => hay.split(needle).length - 1;
const status = (r, path) => r.results.find((x) => x.path === path)?.status;

const answers = { recipe: 'astro-static', siteName: 'validate-install', unit: 'SWS' };
const tier = { tier: 'low', because: 'test', adds: [] };
const files = plan({ root: '.', source: SOURCE, editors: CLAUDE_CODE, answers, tier });
const allFiles = plan({ root: '.', source: SOURCE, editors: EDITORS, answers, tier });
const standards = files.filter((f) => f.path.startsWith(`${STANDARDS_DIR}/`));
const run = (root, opts) => write(root, files, { version: 'test', ...opts });
const runAll = (root, opts) => write(root, allFiles, { version: 'test', ...opts });
const json = (root, rel) => JSON.parse(get(root, rel));
const SWS = { command: 'npx', args: ['-y', '@su-sws/synthetic-web-team-mcp'] };
const record = (root, files) => put(root, INSTALLED_PATH, JSON.stringify({ scope: 'project', version: '0.1.2', files }));

function wizard(root, extra = []) {
  const out = execFileSync('node', [WIZARD, 'add', root, '--json', '--editors', 'claude-code',
    '--answers', JSON.stringify(answers), ...extra], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out);
}

const NEXT_AGENTS = `<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

Read the guide in node_modules/next/dist/docs/.

<!-- END:nextjs-agent-rules -->

# Our site

Our own rules. \`npm run lint\` before pushing.
`;

// The contract as 0.1.x wrote it: the whole file, no markers.
const OLD_CONTRACT = `${BLOCK.slice(CONTRACT_BEGIN.length + 1, BLOCK.lastIndexOf('\n'))}\n`;
const OLD_POINTER = `<!--
  Stanford Web Services agent team.

  This file is a POINTER, not content. The behavioral contract is AGENTS.md,
  and the team is in .agents/skills/ and .claude/skills/.

  Editing this file will not change how the agent behaves. Edit AGENTS.md.
-->

@AGENTS.md
`;

// Lay a project out the way 0.1.x left it: standards/ at the root, the whole-
// file contract, the commented pointer, and an install record for all of it.
function oldLayout(root, { agents = OLD_CONTRACT } = {}) {
  const rec = {};
  for (const f of standards) {
    const rel = f.path.slice('.sws/'.length);
    put(root, rel, f.contents);
    rec[rel] = hash(f.contents);
  }
  put(root, 'AGENTS.md', agents);
  rec['AGENTS.md'] = hash(OLD_CONTRACT);
  put(root, 'CLAUDE.md', OLD_POINTER);
  rec['CLAUDE.md'] = hash(OLD_POINTER);
  put(root, INSTALLED_PATH, JSON.stringify({ scope: 'project', version: '0.1.2', files: rec }));
}

// ---------------------------------------------------------------------------
scenario('fresh project, through the wizard binary');
{
  const root = fresh();
  const first = wizard(root);
  const top = readdirSync(root).sort();
  check(JSON.stringify(top) === JSON.stringify(['.mcp.json', '.sws', 'AGENTS.md', 'CLAUDE.md']),
    `root holds only AGENTS.md, CLAUDE.md, .mcp.json and .sws, got ${top.join(', ')}`);
  check(get(root, 'CLAUDE.md') === IMPORT, 'CLAUDE.md is exactly @AGENTS.md');
  check(get(root, 'AGENTS.md') === `${BLOCK}\n`, 'AGENTS.md is the contract block');
  check(existsSync(join(root, STANDARDS_DIR, 'fragments', 'global-footer.yml')), 'standards are under .sws/standards');
  check(first.counts.created === files.length, `first run creates every file (${first.counts.created}/${files.length})`);

  const second = wizard(root);
  const c = second.counts;
  check(c.created === 0 && c.updated === 0 && c.merged === 0 && c.moved === 0 && c.conflicts === 0,
    `second run changes nothing: ${JSON.stringify(c)}`);
  check(second.files.every((f) => f.status === 'unchanged' || f.status === 'preserved'), 'second run is all unchanged or preserved');
}

scenario('a re-run reports the manifest it keeps, not the interview defaults');
{
  // The manifest is preserved on every re-run, so once it exists it is the only
  // true account of the project. Issue #40: a re-run with no answers reported
  // tier `low`, the default recipe and six placeholder fields for a moderate
  // site whose owners were all recorded.
  const MODERATE = {
    recipe: 'next-ssr', siteName: 'Scratch Association', unit: 'Scratch', authenticates: true,
    url: 'https://scratch.stanford.edu',
    businessOwnerName: 'Pat Example', businessOwnerEmail: 'pat@stanford.edu',
    techAdminName: 'Sam Example', techAdminEmail: 'sam@stanford.edu',
  };
  const run = (root, job, given, extra = [], input) => {
    const r = spawnSync(process.execPath, [WIZARD, job, root, '--editors', 'claude-code', '--source', SOURCE,
      ...(given ? ['--answers', JSON.stringify(given)] : []), ...extra],
    { encoding: 'utf8', input: input ?? '' });
    let doc = null;
    try { doc = JSON.parse(r.stdout); } catch { /* prose run, or a crash reported below */ }
    return { doc, prose: doc ? r.stderr : r.stdout, exit: r.status };
  };
  const steps = (r) => r.doc?.next.map((n) => n.kind) ?? [];

  const root = fresh();
  const first = run(root, 'add', MODERATE, ['--json']);
  check(first.doc?.manifest?.existing === false && first.doc.tier.tier === 'moderate',
    'first run: a new manifest, and the tier from the answers given');
  const before = get(root, '.sws/manifest.yml');

  const second = run(root, 'add', null, ['--json']);
  const d = second.doc;
  check(d?.manifest?.existing === true, 'second run: the result says the manifest already existed');
  check(d?.tier.tier === 'moderate' && d.tier.because === 'the site authenticates users' && d.tier.adds.length > 0,
    `second run reports the recorded tier, with its reason and obligations (got ${d?.tier.tier})`);
  check(d?.answers.recipe === 'next-ssr' && d.answers.siteName === 'Scratch Association',
    `and the recorded recipe and site name (got ${d?.answers.recipe}, ${d?.answers.siteName})`);
  check(!('authenticates' in (d?.answers ?? {})), 'and leaves out tier answers the manifest does not record, rather than defaults');
  check(JSON.stringify(d?.incomplete) === '[]', `incomplete[] is empty (got ${JSON.stringify(d?.incomplete)})`);
  check(!steps(second).includes('complete-manifest'), 'there is no complete-manifest step');
  check(!/Compliance tier: LOW/.test(second.prose) && /Compliance tier: MODERATE/.test(second.prose),
    'the prose does not print Compliance tier: LOW');
  const blanks = second.prose.match(/Fill in the blanks in [^:]+: (.*)\./)?.[1];
  check(blanks === 'Siteimprove, ODA review', `the closing line lists only what is blank (got ${blanks})`);
  check(get(root, '.sws/manifest.yml') === before, 'and the manifest is untouched');

  // Answers given to a re-run that the kept file disagrees with: said, not chosen.
  const third = run(root, 'add', { siteName: 'Scratch Association', businessOwnerEmail: 'new@stanford.edu', authenticates: false }, ['--json']);
  const ignored = third.doc?.manifest?.ignored ?? [];
  check(third.doc?.tier.tier === 'moderate', 'given answers do not change the reported tier: the file did not change');
  check(ignored.length === 2 && ignored.some((x) => x.field === 'tier' && x.given === 'low' && x.recorded === 'moderate')
    && ignored.some((x) => x.field === 'owners.business.email' && x.recorded === 'pat@stanford.edu'),
  `each disagreement is listed with both values, and an agreeing answer is not (got ${JSON.stringify(ignored)})`);
  const review = third.doc?.next.find((n) => n.kind === 'review-manifest');
  check(review?.path === '.sws/manifest.yml' && JSON.stringify(review.fields) === '["owners.business.email","tier"]'
    && /Ask the user/.test(review.why), 'a review-manifest step names the fields and says to ask');
  check(/Not recorded/.test(third.prose) && get(root, '.sws/manifest.yml') === before, 'the prose says so, and the file is still untouched');

  // init on a project that already has a manifest follows the recorded recipe.
  const init = run(root, 'init', null, ['--json']);
  check(init.doc?.next.find((n) => n.kind === 'follow-recipe')?.path.endsWith('/recipes/next-ssr/RECIPE.md'),
    'init follows the recorded recipe, not the default one');

  // A hand edit this installer cannot read is unknown, never blank.
  const flow = before.replace(/^owners:\n[\s\S]*?\n\n/m,
    'owners: {business: {name: Pat, email: pat@stanford.edu}, technical: {name: Sam, email: sam@stanford.edu}}\n\n');
  check(flow !== before, 'the hand-edited fixture differs from the original');
  put(root, '.sws/manifest.yml', flow);
  const edited = run(root, 'add', null, ['--json']);
  check(JSON.stringify(edited.doc?.incomplete) === '[]' && edited.doc?.manifest?.unreadable.length === 4,
    `owners written as a flow mapping are unreadable, not incomplete (got ${JSON.stringify(edited.doc?.manifest?.unreadable)})`);
  check(edited.doc?.warnings?.some((w) => /owners\.business\.email/.test(w) && /sws doctor/.test(w)),
    'and a warning names them and the command that reads the file fully');
  put(root, '.sws/manifest.yml', before);

  // Interactive: the questions would be thrown away, so they are not asked.
  const asked = run(root, 'add', null, ['--interactive'], '\n');
  check(asked.exit === 0 && /project update/.test(asked.prose) && !/Business owner name/.test(asked.prose),
    'an interactive re-run skips the interview and says the manifest is used');
  check(/Compliance tier: MODERATE/.test(asked.prose), 'and reports the recorded tier');
}

scenario('the manifest reader agrees with the yaml package');
{
  const root = fresh();
  wizard(root, ['--answers', JSON.stringify({ ...answers, url: 'https://scratch.stanford.edu',
    businessOwnerName: 'Pat Example', businessOwnerEmail: 'pat@stanford.edu',
    techAdminName: 'Sam Example', techAdminEmail: 'sam@stanford.edu' })]);
  const base = get(root, '.sws/manifest.yml');
  const variants = {
    'as written': base,
    'CRLF line endings': base.replace(/\n/g, '\r\n'),
    'single quotes, with an escaped quote': base.replace('name: "Pat Example"', "name: 'Pat O''Example'"),
    'a plain value and a comment': base.replace('email: "sam@stanford.edu"', 'email: sam@stanford.edu   # admin'),
    'a tilde for null': base.replace('url: "https://scratch.stanford.edu"', 'url: ~'),
    'a quoted key': base.replace('tier_because:', '"tier_because":'),
    'four-space indentation': base.replace(/^owners:\n([\s\S]*?)\n\n/m, (m, body) => `owners:\n${body.replace(/^ {2}/gm, '    ')}\n\n`),
    'a flow mapping': base.replace(/^owners:\n[\s\S]*?\n\n/m, 'owners: {business: {name: Pat}}\n\n'),
    'a value wrapped onto a second line': base.replace(/purpose: .*/, 'purpose: A long purpose\n    that wraps'),
  };
  for (const [name, text] of Object.entries(variants)) {
    const ref = YAML.parse(text);
    const { manifest, unreadable } = parseManifest(text);
    const differ = MANIFEST_FIELDS.filter((f) => !unreadable.includes(f)
      && JSON.stringify(field(ref, f) ?? null) !== JSON.stringify(field(manifest, f) ?? null));
    check(differ.length === 0, `${name}: every field it reads matches${differ.length ? `, except ${differ.join(', ')}` : ''}`);
  }
  check(parseManifest(variants['a flow mapping']).unreadable.includes('owners.business.name'), 'a flow mapping is reported as unreadable');
  check(JSON.stringify(parseManifest(variants['a value wrapped onto a second line']).unreadable) === '["site.purpose"]',
    'a wrapped value is reported as unreadable');
  check(parseManifest(base).unreadable.length === 0, 'the manifest as the installer writes it reads in full');
}

scenario('existing AGENTS.md and CLAUDE.md, as Next.js writes them');
{
  const root = fresh();
  put(root, 'AGENTS.md', NEXT_AGENTS);
  put(root, 'CLAUDE.md', IMPORT);
  const r = wizard(root);
  const agents = get(root, 'AGENTS.md');
  check(agents.startsWith(NEXT_AGENTS), 'their AGENTS.md content is kept, byte for byte, ahead of ours');
  check(count(agents, CONTRACT_BEGIN) === 1 && agents.endsWith(`${BLOCK}\n`), 'the contract is added once, between markers');
  check(r.files.find((f) => f.path === 'AGENTS.md')?.status === 'merged', 'AGENTS.md reports merged, not updated');
  check(get(root, 'CLAUDE.md') === IMPORT, 'CLAUDE.md is left as @AGENTS.md');
  check(r.files.find((f) => f.path === 'CLAUDE.md')?.status === 'unchanged', 'CLAUDE.md reports unchanged');
  const again = wizard(root);
  check(again.counts.merged === 0 && again.counts.updated === 0 && get(root, 'AGENTS.md') === agents,
    'a second run leaves AGENTS.md alone');
}

scenario('AGENTS.md prose that quotes the markers');
{
  const root = fresh();
  const prose = '# Our rules\n\nThe SWS contract lives between `<!-- BEGIN:sws-agent-contract -->` and `<!-- END:sws-agent-contract -->`.\n';
  put(root, 'AGENTS.md', prose);
  const r = run(root);
  const text = get(root, 'AGENTS.md');
  check(status(r, 'AGENTS.md') === 'merged' && text.startsWith(prose) && text.endsWith(`${BLOCK}\n`),
    'a marker quoted inline is not the block: the prose is untouched and the contract appended');
  check(status(run(root), 'AGENTS.md') === 'unchanged', 'and a second run finds the real block');
}

scenario('their own CLAUDE.md, with no import');
{
  const root = fresh();
  const own = '# Claude notes\n\nUse the staging API.\n';
  put(root, 'CLAUDE.md', own);
  const r = run(root);
  const text = get(root, 'CLAUDE.md');
  check(status(r, 'CLAUDE.md') === 'merged' && text.startsWith(own) && /^@AGENTS\.md$/m.test(text),
    'the import is added and their content kept');
  check(status(run(root), 'CLAUDE.md') === 'unchanged', 'a second run leaves it alone');
}

scenario('an earlier version\'s layout: standards/ at the root, one of them edited');
{
  const root = fresh();
  oldLayout(root);
  const edited = standards[3].path.slice('.sws/'.length);
  put(root, edited, `${get(root, edited)}\nour local note\n`);
  put(root, 'standards/team-notes.md', 'ours, not theirs\n');

  const r = run(root);
  check(r.moved.length === standards.length, `every recorded standard moves (${r.moved.length}/${standards.length})`);
  check(readdirSync(join(root, 'standards')).join() === 'team-notes.md', 'only the team\'s own file is left in standards/');
  const at = `.sws/${edited}`;
  check(get(root, at).endsWith('our local note\n'), 'the edit came along with the move');
  check(status(r, at) === 'conflict', 'and is still reported as a conflict at its new path');
  check(get(root, 'AGENTS.md') === `${BLOCK}\n` && status(r, 'AGENTS.md') === 'updated',
    'an unedited whole-file contract becomes the marked block');
  check(get(root, 'CLAUDE.md') === IMPORT, 'the old pointer comment, which named .claude/skills/, is gone');

  const again = run(root);
  check(again.moved.length === 0 && again.created === 0 && again.updated === 0 && again.merged === 0,
    'a second run moves and changes nothing');
  check(again.conflicts.length === 1 && again.conflicts[0] === at, 'the edited file is still the one conflict');
}

scenario('an earlier layout whose own code reads the standards at standards/');
{
  // The way this package's own site reads the footer, and the way the recipe
  // tells a site to: moving the file out from under it fails the next build.
  const READER = "const REL = join('standards', 'fragments', 'global-footer.yml');\n";
  const root = fresh();
  oldLayout(root);
  put(root, 'src/lib/footer.ts', READER);
  put(root, '.github/workflows/ci.yml', 'jobs:\n  c:\n    steps:\n      - run: npx sws check --standards standards\n');
  put(root, 'astro.config.mjs', "import f from './standards/fragments/global-footer.yml';\n");
  put(root, 'README.md', 'See standards/policy/brand.md.\n');

  const out = wizard(root);
  const d = out.deferred;
  const files = (d?.references ?? []).map((x) => x.file).sort().join(', ');
  check(out.counts.moved === 0 && existsSync(join(root, 'standards/fragments/global-footer.yml')),
    'the move waits, and the footer stays where the code reads it');
  check(files === '.github/workflows/ci.yml, astro.config.mjs, src/lib/footer.ts',
    `every reference is reported, prose is not: got ${files}`);
  check(out.next.some((n) => n.kind === 'update-references' && n.references.length === 3),
    'next[] says what to change, as data');
  check(!existsSync(join(root, STANDARDS_DIR)), 'nothing is written to .sws/standards/ meanwhile');
  check(out.files.filter((f) => f.path.startsWith('standards/')).every((f) => f.status === 'unchanged'),
    'and the standards are kept current where they are');

  put(root, 'src/lib/footer.ts', READER.replace("join('standards'", "join('.sws', 'standards'"));
  put(root, '.github/workflows/ci.yml', 'jobs:\n  c:\n    steps:\n      - run: npx sws check --standards .sws/standards\n');
  put(root, 'astro.config.mjs', "import f from './.sws/standards/fragments/global-footer.yml';\n");
  const after = wizard(root);
  check(after.counts.moved === standards.length && !after.deferred, 'once the references point at .sws/standards/, the files move');

  const forced = fresh();
  oldLayout(forced);
  put(forced, 'src/lib/footer.ts', READER);
  check(run(forced, { force: true }).moved.length === standards.length, '--force moves them regardless');

  // The routes the Jekyll and Quarto stubs describe: no JavaScript at all.
  const other = fresh();
  oldLayout(other);
  put(other, 'scripts/footer.py', "data = open('standards/fragments/global-footer.yml').read()\n");
  put(other, 'Makefile', 'footer:\n\tcp standards/fragments/global-footer.yml _data/\n');
  mkdirSync(join(other, '_data'), { recursive: true });
  symlinkSync('../standards/fragments/global-footer.yml', join(other, '_data/global-footer.yml'));
  const o = run(other);
  const seen = (o.deferred?.references ?? []).map((x) => x.file).sort().join(', ');
  check(o.moved.length === 0 && seen === 'Makefile, _data/global-footer.yml, scripts/footer.py',
    `a Python step, a Makefile and a link into standards/ hold the move too: got ${seen}`);
  check(existsSync(join(other, '_data/global-footer.yml')), 'and the link is not left dangling');

  // A link to the folder itself, not a file in it.
  const folder = fresh();
  oldLayout(folder);
  mkdirSync(join(folder, '_data'), { recursive: true });
  symlinkSync('../standards', join(folder, '_data/sws'));
  const fl = run(folder);
  check(fl.moved.length === 0 && fl.deferred?.references.some((x) => x.file === '_data/sws')
    && existsSync(join(folder, '_data/sws/fragments/global-footer.yml')), 'a link to standards/ itself holds the move too');

  // Our own 0.1.2 pointer, orphaned because its editor is no longer selected,
  // still says standards/. It is ours, so it does not hold the move.
  const stale = fresh();
  oldLayout(stale);
  const cursor = '---\nalwaysApply: true\n---\n\nNon-negotiables: (`standards/fragments/global-footer.yml`).\n';
  put(stale, '.cursor/rules/sws.mdc', cursor);
  const rec = JSON.parse(get(stale, INSTALLED_PATH));
  rec.files['.cursor/rules/sws.mdc'] = hash(cursor);
  put(stale, INSTALLED_PATH, JSON.stringify(rec));
  check(run(stale).moved.length === standards.length, 'a file the install record lists is ours, and does not hold the move');

  // Formatting alone must not get past the scan.
  const multi = fresh();
  oldLayout(multi);
  put(multi, 'src/lib/footer.ts', "const p = join(\n  'standards',\n  'fragments',\n  'global-footer.yml',\n);\n");
  const ml = run(multi);
  check(ml.moved.length === 0 && ml.deferred?.references.some((x) => x.file === 'src/lib/footer.ts' && x.line === 2),
    'a join() split across lines holds the move, reported at the line it starts on');

  // The MCP path renders the references, not only the instruction to fix them.
  const mcp = fresh();
  oldLayout(mcp);
  put(mcp, 'src/lib/footer.ts', READER);
  const text = scaffold(mcp, { mode: 'add', editors: ['claude-code'], answers }).content[0].text;
  check(text.includes('update-references') && text.includes('src/lib/footer.ts:1'),
    'sws_scaffold lists each reference with its file and line');
}

scenario('a directory that links out of the project');
{
  // standards/ itself replaced by a link to a shared folder.
  const shared = fresh();
  const root = fresh();
  oldLayout(root);
  for (const f of standards) {
    const rel = f.path.slice('.sws/standards/'.length);
    put(shared, rel, get(root, `standards/${rel}`));
  }
  rmSync(join(root, 'standards'), { recursive: true });
  symlinkSync(shared, join(root, 'standards'));
  const r = run(root);
  check(r.moved.length === 0 && existsSync(join(shared, 'fragments/global-footer.yml')),
    'nothing is renamed out of the shared folder');
  check(r.orphans.length === standards.length, 'the old paths report as orphans instead, and stay');

  // .github/ linked out: the Copilot pointer is not written into it.
  const elsewhere = fresh();
  const out = fresh();
  symlinkSync(elsewhere, join(out, '.github'));
  const o = runAll(out);
  check(status(o, '.github/copilot-instructions.md') === 'conflict'
    && o.results.find((x) => x.path === '.github/copilot-instructions.md').reason === 'outside'
    && readdirSync(elsewhere).length === 0, 'a file under a directory that links out is not written');

  // But the per-machine install follows the person's own links: a ~/.claude
  // kept in a dotfiles repository is theirs to point wherever they like.
  const home = fresh();
  const dotfiles = fresh();
  symlinkSync(dotfiles, join(home, '.claude'));
  const userFiles = plan({ root: home, source: SOURCE, editors: [], answers: {}, tier: {}, scope: 'user' });
  const u = write(home, userFiles, { version: 'test', scope: 'user' });
  check(u.conflicts.length === 0 && existsSync(join(dotfiles, 'skills/sws-code-review/SKILL.md')),
    `user scope: a linked ~/.claude gets its skills (${u.conflicts.length} conflicts)`);
}

scenario('moved by hand, with the contract pasted under the project\'s own rules');
{
  const root = fresh();
  oldLayout(root, { agents: `${NEXT_AGENTS}\n---\n\n${OLD_CONTRACT.replace('`standards/scope.md`', '`.sws/standards/scope.md`')}` });
  for (const f of standards) {
    const rel = f.path.slice('.sws/'.length);
    put(root, f.path, get(root, rel));
    rmSync(join(root, rel));
  }
  const before = get(root, 'AGENTS.md');

  const r = run(root);
  check(r.moved.length === 0, 'nothing left to move');
  check(standards.every((f) => status(r, f.path) === 'unchanged'), 'the hand-moved standards are recognised as ours');
  check(status(r, 'AGENTS.md') === 'conflict' && r.results.find((x) => x.path === 'AGENTS.md').reason === 'legacy-contract',
    'the unmarked contract copy is a conflict, with the reason');
  check(get(root, 'AGENTS.md') === before, 'and the file is not touched');

  run(root, { force: true });
  const after = get(root, 'AGENTS.md');
  check(after.startsWith(`${NEXT_AGENTS}\n---\n\n`), '--force keeps everything ahead of the old contract');
  check(count(after, '# Stanford Web Services: agent contract') === 1 && after.endsWith(`${BLOCK}\n`),
    '--force leaves exactly one contract, the marked one');
  check(status(run(root), 'AGENTS.md') === 'unchanged', 'and a run after that is unchanged');
}

scenario('CLAUDE.md is a symbolic link to AGENTS.md');
{
  const root = fresh();
  put(root, 'AGENTS.md', NEXT_AGENTS);
  symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
  const r = run(root);
  check(lstatSync(join(root, 'CLAUDE.md')).isSymbolicLink(), 'the link is still a link');
  check(status(r, 'CLAUDE.md') === 'unchanged', 'and reports unchanged, since it already reads AGENTS.md');
  const agents = get(root, 'AGENTS.md');
  check(agents.startsWith(NEXT_AGENTS) && count(agents, CONTRACT_BEGIN) === 1 && !/^@AGENTS\.md$/m.test(agents),
    'AGENTS.md gets the contract and nothing written through the link');
}

scenario('AGENTS.md is a symbolic link to CLAUDE.md');
{
  const root = fresh();
  const own = '# Team rules\n\nUse the staging API.\n';
  put(root, 'CLAUDE.md', own);
  symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
  const r = run(root);
  const text = get(root, 'CLAUDE.md');
  check(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink(), 'the link is still a link');
  check(text.startsWith(own) && count(text, CONTRACT_BEGIN) === 1, 'the contract lands in the file both names share');
  check(!/^@AGENTS\.md$/m.test(text) && status(r, 'CLAUDE.md') === 'unchanged', 'and no import that would import itself');
  check(status(run(root), 'AGENTS.md') === 'unchanged', 'a second run is unchanged');

  const copilot = fresh();
  put(copilot, 'AGENTS.md', own);
  mkdirSync(join(copilot, '.github'), { recursive: true });
  symlinkSync('../AGENTS.md', join(copilot, '.github/copilot-instructions.md'));
  const c = runAll(copilot);
  const agentsText = get(copilot, 'AGENTS.md');
  check(status(c, '.github/copilot-instructions.md') === 'unchanged' && !agentsText.includes('BEGIN:sws-pointer')
    && count(agentsText, CONTRACT_BEGIN) === 1,
    'copilot-instructions.md -> AGENTS.md: no pointer to AGENTS.md lands inside AGENTS.md');

  const toClaude = fresh();
  put(toClaude, 'CLAUDE.md', IMPORT);
  mkdirSync(join(toClaude, '.github'), { recursive: true });
  symlinkSync('../CLAUDE.md', join(toClaude, '.github/copilot-instructions.md'));
  check(status(runAll(toClaude), '.github/copilot-instructions.md') === 'conflict' && get(toClaude, 'CLAUDE.md') === IMPORT,
    'a pointer linked anywhere else is not written through: CLAUDE.md stays @AGENTS.md');

  const outside = fresh();
  const elsewhere = fresh();
  put(elsewhere, 'AGENTS.md', '# shared\n');
  symlinkSync(join(elsewhere, 'AGENTS.md'), join(outside, 'AGENTS.md'));
  const o = run(outside);
  check(status(o, 'AGENTS.md') === 'conflict' && get(elsewhere, 'AGENTS.md') === '# shared\n',
    'a link that leaves the project is not written through');
}

scenario('markers inside a fenced example in AGENTS.md');
{
  for (const fence of ['```', '~~~']) {
    const root = fresh();
    const example = `# Our rules\n\nThe install adds a block like this:\n\n${fence}markdown\n${CONTRACT_BEGIN}\n(the contract)\n${CONTRACT_END}\n${fence}\n`;
    put(root, 'AGENTS.md', example);
    const r = run(root);
    const text = get(root, 'AGENTS.md');
    check(status(r, 'AGENTS.md') === 'merged' && text.startsWith(example) && text.endsWith(`${BLOCK}\n`),
      `${fence} fence: the example is left alone and the contract appended after it`);
    check(status(run(root), 'AGENTS.md') === 'unchanged' && get(root, 'AGENTS.md') === text,
      `${fence} fence: a second run finds the real block, not the example`);
  }

  // A code sample missing its closing fence, at the end of the file.
  const open = fresh();
  put(open, 'AGENTS.md', '# Rules\n\n```bash\nnpm run lint\n');
  const runs = [run(open), run(open), run(open)].map((r) => status(r, 'AGENTS.md'));
  check(runs.join() === 'merged,unchanged,unchanged' && count(get(open, 'AGENTS.md'), CONTRACT_BEGIN) === 1,
    `an unclosed fence does not hide our own block: ${runs.join(', ')}`);
}

scenario('the CLI finds the standards');
{
  const bundled = resolve('standards');
  const ours = (root, rel) => put(root, `${rel}/fragments/global-footer.yml`, 'x\n');
  const a = fresh(); ours(a, '.sws/standards');
  check(findStandards(a, { bundled }) === join(a, '.sws/standards'), 'a project with .sws/standards/ uses it');
  const b = fresh(); ours(b, 'standards');
  check(findStandards(b, { bundled }) === join(b, 'standards'), 'an older project with standards/ at the root uses that');
  const c = fresh(); ours(c, '.sws/standards'); put(c, 'standards/README.md', 'the team\'s own\n');
  check(findStandards(c, { bundled }) === join(c, '.sws/standards'), 'a team\'s own standards/ is passed over for ours');
  const e = fresh(); put(e, 'standards/README.md', 'the team\'s own\n');
  check(findStandards(e, { bundled }) === bundled, 'with neither, the copy beside the CLI');
}

scenario('a standards/ folder of the team\'s own, with no install record');
{
  const root = fresh();
  put(root, 'standards/fragments/global-footer.yml', 'not ours\n');
  const r = run(root);
  check(r.moved.length === 0 && get(root, 'standards/fragments/global-footer.yml') === 'not ours\n',
    'nothing without a record behind it is moved');
}

scenario('CRLF line endings');
{
  const root = fresh();
  const crlf = NEXT_AGENTS.replace(/\n/g, '\r\n');
  put(root, 'AGENTS.md', crlf);
  run(root);
  const text = get(root, 'AGENTS.md');
  check(text.startsWith(crlf) && !/[^\r]\n/.test(text), 'the merged file keeps CRLF throughout');
  check(status(run(root), 'AGENTS.md') === 'unchanged', 'and a second run is unchanged');
}

scenario('an edit inside the markers');
{
  const root = fresh();
  run(root);
  const edited = get(root, 'AGENTS.md').replace('Read it once, follow it throughout.', 'Read it twice.');
  put(root, 'AGENTS.md', edited);
  const r = run(root);
  check(status(r, 'AGENTS.md') === 'conflict' && get(root, 'AGENTS.md') === edited, 'is a conflict, and left alone');
  run(root, { force: true });
  check(get(root, 'AGENTS.md') === `${BLOCK}\n`, '--force puts the contract back');
}

scenario('every editor at once, twice');
{
  const root = fresh();
  const first = runAll(root);
  check(first.created === allFiles.length, `every file is created (${first.created}/${allFiles.length})`);
  check(JSON.stringify(json(root, '.vscode/mcp.json')) === JSON.stringify({ servers: { sws: { type: 'stdio', ...SWS } } }),
    'VS Code gets `servers`, the key it actually reads');
  const again = runAll(root);
  check(again.created + again.updated + again.merged === 0 && again.conflicts.length === 0, 'a second run changes nothing');
}

// The pilot's real .mcp.json, as 0.1.2 left it once the team added their own.
const PILOT_MCP = `{
  "mcpServers": {
    "sws": {
      "command": "npx",
      "args": [
        "-y",
        "@su-sws/synthetic-web-team-mcp"
      ]
    },
    "storyblok": {
      "type": "http",
      "url": "https://mcp.storyblok.com/mcp",
      "headersHelper": "node scripts/storyblok-mcp-headers.mjs"
    }
  }
}
`;

scenario('.mcp.json with the project\'s own servers');
{
  const root = fresh();
  record(root, { '.mcp.json': hash(`${JSON.stringify({ mcpServers: { sws: SWS } }, null, 2)}\n`) });
  put(root, '.mcp.json', PILOT_MCP);
  const r = run(root);
  check(status(r, '.mcp.json') === 'unchanged' && get(root, '.mcp.json') === PILOT_MCP,
    'our entry already there, theirs beside it: unchanged and not rewritten (was a conflict on every run)');

  const own = fresh();
  const theirs = '{\n    "mcpServers": {\n        "storyblok": { "type": "http", "url": "https://mcp.storyblok.com/mcp" }\n    }\n}\n';
  put(own, '.mcp.json', theirs);
  const m = run(own);
  const after = json(own, '.mcp.json');
  check(status(m, '.mcp.json') === 'merged' && after.mcpServers.storyblok.url === 'https://mcp.storyblok.com/mcp'
    && JSON.stringify(after.mcpServers.sws) === JSON.stringify(SWS), 'ours is added next to theirs');
  check(/\n {8}"sws"/.test(get(own, '.mcp.json')), 'their four-space indentation is kept');
  check(status(run(own), '.mcp.json') === 'unchanged', 'a second run leaves it alone');

  const { sws: _removed, ...rest } = after.mcpServers;
  put(own, '.mcp.json', `${JSON.stringify({ mcpServers: rest }, null, 4)}\n`);
  const kept = get(own, '.mcp.json');
  const r2 = run(own);
  check(status(r2, '.mcp.json') === 'unchanged' && get(own, '.mcp.json') === kept,
    'an entry they removed is not put back on the next update');
  run(own, { force: true });
  check(json(own, '.mcp.json').mcpServers.sws !== undefined, '--force puts it back');

  rmSync(join(own, '.mcp.json'));
  const r3 = run(own);
  check(status(r3, '.mcp.json') === 'unchanged' && !existsSync(join(own, '.mcp.json')),
    'a .mcp.json they deleted is not made again');
  run(own, { force: true });
  check(existsSync(join(own, '.mcp.json')), '--force makes it again');
}

scenario('.mcp.json that is not plain JSON, or that customises our entry');
{
  const root = fresh();
  const jsonc = '{\n  // our servers\n  "mcpServers": {}\n}\n';
  put(root, '.mcp.json', jsonc);
  const r = run(root);
  check(status(r, '.mcp.json') === 'conflict' && r.results.find((x) => x.path === '.mcp.json').reason === 'unparseable'
    && get(root, '.mcp.json') === jsonc, 'comments: reported, and the file is not touched');
  put(root, '.mcp.json', '{\n  "mcpServers": {}\n}\n');
  check(status(run(root), '.mcp.json') === 'merged' && json(root, '.mcp.json').mcpServers.sws !== undefined,
    'once the comments are gone, the next run adds the server (a failed merge recorded nothing)');

  const pinned = fresh();
  const text = `${JSON.stringify({ mcpServers: { sws: { command: 'npx', args: ['-y', '@su-sws/synthetic-web-team-mcp@0.1.0'] } } }, null, 2)}\n`;
  put(pinned, '.mcp.json', text);
  check(status(run(pinned), '.mcp.json') === 'conflict' && get(pinned, '.mcp.json') === text,
    'a pinned sws entry of their own is kept, with no record to say otherwise');
}

scenario('.vscode/mcp.json as earlier versions wrote it, under the key VS Code ignores');
{
  const old = `${JSON.stringify({ mcpServers: { sws: SWS } }, null, 2)}\n`;
  const root = fresh();
  record(root, { '.vscode/mcp.json': hash(old) });
  put(root, '.vscode/mcp.json', old);
  runAll(root);
  check(JSON.stringify(json(root, '.vscode/mcp.json')) === JSON.stringify({ servers: { sws: { type: 'stdio', ...SWS } } }),
    'an unedited old file takes the new shape');

  const grown = fresh();
  put(grown, '.vscode/mcp.json', `${JSON.stringify({ servers: { github: { url: 'https://api.githubcopilot.com/mcp/' } }, mcpServers: { sws: SWS } }, null, 2)}\n`);
  runAll(grown);
  const v = json(grown, '.vscode/mcp.json');
  check(v.mcpServers === undefined && v.servers.github && v.servers.sws?.type === 'stdio',
    'our old entry moves across to `servers`, and theirs stays');
}

scenario('copilot-instructions.md and codex config.toml the project already has');
{
  const root = fresh();
  const copilot = '# Review rules\n\nPrefer small pull requests.\n';
  const codex = 'model = "o4"\napproval_policy = "on-request"\n';
  put(root, '.github/copilot-instructions.md', copilot);
  put(root, '.codex/config.toml', codex);
  const r = runAll(root);
  for (const [rel, own] of [['.github/copilot-instructions.md', copilot], ['.codex/config.toml', codex]]) {
    const text = get(root, rel);
    check(status(r, rel) === 'merged' && text.startsWith(own) && count(text, 'BEGIN:sws-pointer') === 1,
      `${rel}: their content kept, our pointer added once between markers`);
  }
  check(status(runAll(root), '.codex/config.toml') === 'unchanged', 'a second run leaves them alone');

  // The whole file 0.1.x wrote, with the team's own rules added under it.
  const OLD_COPILOT = `<!-- Pointer. The contract is AGENTS.md; skills are in .claude/skills/. -->

Follow the Stanford Web Services agent contract in \`AGENTS.md\` at the repository
root, and the standards in \`standards/\`.

Non-negotiables: WCAG 2.1 AA, the Global Footer is immutable
(\`standards/fragments/global-footer.yml\`), never commit credentials.
`;
  const grown = fresh();
  const ours = '\n## Our review rules\n\nPrefer small pull requests.\n';
  put(grown, '.github/copilot-instructions.md', OLD_COPILOT + ours);
  const g = runAll(grown);
  const text = get(grown, '.github/copilot-instructions.md');
  check(status(g, '.github/copilot-instructions.md') === 'updated' && text.endsWith(ours)
    && !text.includes('.claude/skills') && count(text, 'BEGIN:sws-pointer') === 1,
    'the old pointer is replaced in place, and the rules added under it stay');
}

// ===========================================================================
// The per-machine install and the Claude Code plugin.
//
// The same 31 skills ship as a Claude Code plugin. With the plugin enabled and
// the copies `install` writes into ~/.claude/skills, Claude Code lists every
// skill twice. `install --claude-plugin` is how someone who chose the plugin
// says so, and everything below is about two promises: nothing changes for
// anyone who does not pass it, and passing it removes only what this tool
// wrote and the person has not edited.
//
// EVERY HOME HERE IS FAKE. Each run gets HOME pointed at a directory under the
// OS temp dir and the Claude config variables cleared, so neither the real
// ~/.claude nor the real ~/.sws is read, let alone written. A stand-in `claude`
// sits first on PATH and logs any call, because the wizard reports the plugin
// commands and must never run one.
// ===========================================================================

const TMP = tmpdir();
const NAMES = readdirSync(join(SOURCE, 'skills')).filter((d) => existsSync(join(SOURCE, 'skills', d, 'SKILL.md'))).sort();
const SKILL = (name) => readFileSync(join(SOURCE, 'skills', name, 'SKILL.md'), 'utf8');
const FOREIGN = '---\nname: their-skill\ndescription: Somebody else\'s skill, in the same directory.\n---\n\nNot ours.\n';
const PLUGIN_KINDS = ['optional-plugin', 'install-plugin', 'enable-plugin', 'retire-duplicate-skills', 'check-plugin'];
const INSTALL_COMMANDS = 'claude plugin marketplace add SU-SWS/synthetic-web-team && claude plugin install sws@su-sws';

const shim = fresh();
const shimLog = join(shim, 'claude-was-run.log');
put(shim, 'claude', `#!/bin/sh\necho "$@" >> "${shimLog}"\n`);
chmodSync(join(shim, 'claude'), 0o755);

// The environment a fake home runs under. HOME and USERPROFILE both, since
// os.homedir() reads one or the other by platform. The two Claude variables
// are dropped unless a scenario sets them: the shell running this may export
// its own, and a test that inherited one would read a real config directory.
function envFor(home, extra = {}) {
  if (!home.startsWith(TMP)) throw new Error(`refusing to use a home outside the temp dir: ${home}`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${shim}${delimiter}${process.env.PATH}` };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  return { ...env, ...extra };
}

// `install`, through the real binary, into a fake home.
function install(home, args = [], extra = {}) {
  const r = spawnSync(process.execPath, [WIZARD, 'install', '--json', '--source', SOURCE, ...args],
    { encoding: 'utf8', env: envFor(home, extra) });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* reported by the caller */ }
  return { exit: r.status, json: out, prose: r.stderr };
}

// A home directory with somebody else's skill in both skills directories, and,
// unless told otherwise, the sign of Claude Code that detect() looks for.
function fakeHome({ claude = true } = {}) {
  const home = fresh();
  put(home, '.agents/skills/their-skill/SKILL.md', FOREIGN);
  if (claude) {
    put(home, '.claude/settings.json', '{}\n');
    put(home, '.claude/skills/their-skill/SKILL.md', FOREIGN);
  }
  return home;
}

// Claude Code's plugin registry, in the shape 2.1.x writes it.
const entry = (scope = 'user') => ({
  scope, installPath: '/nowhere/plugins/cache/su-sws/sws/9.9.9', version: '9.9.9',
  installedAt: '2026-01-01T00:00:00.000Z', lastUpdated: '2026-01-01T00:00:00.000Z',
});
function registry(configDir, plugins, { enabled } = {}) {
  put(configDir, 'plugins/installed_plugins.json', `${JSON.stringify({ version: 2, plugins }, null, 2)}\n`);
  if (enabled !== undefined) {
    put(configDir, 'settings.json', `${JSON.stringify({ enabledPlugins: { [CLAUDE_PLUGIN.id]: enabled } }, null, 2)}\n`);
  }
}
const withPlugin = (home) => registry(join(home, '.claude'), { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: true });

// Every file, link and directory under a root, with a hash of each file, so
// "wrote nothing" is a comparison rather than an impression.
function snapshot(root) {
  const out = {};
  (function walk(d) {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const rel = relative(root, p);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[rel] = `-> ${readlinkSync(p)}`;
      else if (st.isDirectory()) { out[`${rel}/`] = 'dir'; walk(p); }
      else out[rel] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  })(root);
  return JSON.stringify(out);
}

const has = (home, rel) => existsSync(join(home, rel));
// A file's text, or null once it is gone, so a deletion fails a check instead
// of throwing out of it.
const text = (home, rel) => (has(home, rel) ? get(home, rel) : null);
const claudeCopy = (name) => `.claude/skills/${name}/SKILL.md`;
const agentsCopy = (name) => `.agents/skills/${name}/SKILL.md`;
const copies = (home, at) => NAMES.filter((n) => has(home, at(n))).length;
const identical = (home, at) => NAMES.every((n) => text(home, at(n)) === SKILL(n));
const kinds = (r) => r.json.next.map((n) => n.kind);
const pluginSteps = (r) => r.json.next.filter((n) => PLUGIN_KINDS.includes(n.kind));
const recordOf = (home) => JSON.parse(get(home, INSTALLED_PATH));
const foreignIntact = (home) => text(home, '.agents/skills/their-skill/SKILL.md') === FOREIGN
  && text(home, '.claude/skills/their-skill/SKILL.md') === FOREIGN;

scenario('the detector: true, false, and unknown rather than a guess');
{
  const at = (home, env = {}) => detectClaudePlugin({ home, env });

  const none = fresh();
  check(at(none).detected === false && at(none).reason === 'no-registry', 'no Claude config directory at all: false');

  const empty = fresh();
  registry(join(empty, '.claude'), { 'other@somewhere': [entry()] });
  check(at(empty).detected === false && at(empty).reason === 'not-listed', 'a registry that does not list it: false');

  const yes = fresh();
  registry(join(yes, '.claude'), { 'other@somewhere': [entry()], [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: true });
  const y = at(yes);
  check(y.detected === true && y.version === '9.9.9' && y.scope === 'user' && y.enabled === true,
    `listed at user scope: true, with its version and scope (${JSON.stringify(y)})`);
  check(y.id === 'sws@su-sws' && y.registry === join(yes, '.claude', 'plugins', 'installed_plugins.json'),
    'it says which plugin it looked for and which file it read');

  const off = fresh();
  registry(join(off, '.claude'), { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: false });
  check(at(off).detected === true && at(off).enabled === false, 'installed and switched off: true, enabled false');

  const noSettings = fresh();
  registry(join(noSettings, '.claude'), { [CLAUDE_PLUGIN.id]: [entry()] });
  check(at(noSettings).detected === true && at(noSettings).enabled === 'unknown', 'no settings file: enabled is unknown, not assumed');

  const project = fresh();
  registry(join(project, '.claude'), { [CLAUDE_PLUGIN.id]: [entry('project'), entry('local')] });
  check(at(project).detected === false && at(project).reason === 'project-scope',
    'installed for one project only: false, because the other projects still need the home copies');

  const both = fresh();
  registry(join(both, '.claude'), { [CLAUDE_PLUGIN.id]: [entry('local'), entry('user')] });
  check(at(both).detected === true && at(both).scope === 'user', 'a project entry beside a user one: true');

  const single = fresh();
  registry(join(single, '.claude'), { [CLAUDE_PLUGIN.id]: entry() });
  check(at(single).detected === true, 'one entry as an object rather than a list is still read');

  // Everything the file can be instead of what is expected.
  const shapes = {
    'not JSON': ['{ "version": 2, "plugins": ', 'unparseable'],
    'an empty file': ['', 'unparseable'],
    'a JSON array': ['[]', 'unexpected-shape'],
    'null': ['null', 'unexpected-shape'],
    'no plugins key': ['{"version":3,"installed":{}}', 'unexpected-shape'],
    'plugins as a list': ['{"version":2,"plugins":[]}', 'unexpected-shape'],
    'an entry with no scope': [`{"plugins":{"${CLAUDE_PLUGIN.id}":[{"version":"1.0.0"}]}}`, 'unexpected-shape'],
    'an entry that is a string': [`{"plugins":{"${CLAUDE_PLUGIN.id}":"0.2.7"}}`, 'unexpected-shape'],
    'a scope nobody has seen': [`{"plugins":{"${CLAUDE_PLUGIN.id}":[{"scope":"galaxy"}]}}`, 'unexpected-shape'],
    'sws from another marketplace': ['{"plugins":{"sws@elsewhere":[{"scope":"user"}]}}', 'other-marketplace'],
  };
  for (const [name, [text, reason]] of Object.entries(shapes)) {
    const h = fresh();
    put(h, '.claude/plugins/installed_plugins.json', text);
    let r;
    try { r = at(h); } catch (err) { r = { detected: `threw ${err.message}` }; }
    check(r.detected === 'unknown' && r.reason === reason, `${name}: unknown (${r.detected}, ${r.reason})`);
  }
  const listedEmpty = fresh();
  put(listedEmpty, '.claude/plugins/installed_plugins.json', `{"plugins":{"${CLAUDE_PLUGIN.id}":[]}}`);
  check(at(listedEmpty).detected === false, 'listed with no installs: false');

  const dir = fresh();
  mkdirSync(join(dir, '.claude/plugins/installed_plugins.json'), { recursive: true });
  check(at(dir).detected === 'unknown' && at(dir).reason === 'unreadable', 'a directory where the file should be: unknown');

  // The config directory can be somewhere else entirely.
  const moved = fresh();
  registry(moved, { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: true });
  check(at(none, { CLAUDE_CONFIG_DIR: moved }).detected === true, 'CLAUDE_CONFIG_DIR is honoured: found there, with no ~/.claude');
  check(at(yes, { CLAUDE_CONFIG_DIR: none }).detected === false, 'and ~/.claude is not read when it points elsewhere');
  const cache = fresh();
  put(cache, 'installed_plugins.json', JSON.stringify({ version: 2, plugins: { [CLAUDE_PLUGIN.id]: [entry()] } }));
  check(at(none, { CLAUDE_CODE_PLUGIN_CACHE_DIR: cache }).detected === true, 'CLAUDE_CODE_PLUGIN_CACHE_DIR is honoured too');

  // Read only: looking changes nothing.
  const before = snapshot(yes);
  at(yes); at(yes, { CLAUDE_CONFIG_DIR: moved });
  check(snapshot(yes) === before, 'detecting writes nothing');
}

scenario('install with no flag and no plugin: what it has always done');
{
  const home = fakeHome();
  const first = install(home);
  check(first.exit === 0 && first.json?.counts.created === NAMES.length * 2,
    `every skill is written to both directories (${first.json?.counts.created}/${NAMES.length * 2})`);
  check(identical(home, claudeCopy) && identical(home, agentsCopy), 'both copies are byte-identical to skills/');
  check(foreignIntact(home), 'somebody else\'s skill in each directory is untouched');
  check(JSON.stringify(Object.keys(first.json)) === JSON.stringify(['ok', 'schema', 'scope', 'mode', 'tool', 'version',
    'warnings', 'root', 'source', 'written', 'editors', 'plugin', 'counts', 'files', 'conflicts', 'orphans', 'next', 'notes']),
    'the result has the fields it had, plus `plugin`');
  const p = first.json.plugin;
  check(p.detected === false && p.delivery === 'skills' && p.deliveryFrom === 'default' && p.retired.length === 0 && p.kept.length === 0,
    `plugin: not detected, delivery skills, nothing retired (${JSON.stringify(p)})`);
  check(first.json.warnings.length === 0 && first.json.notes.length === 2 && first.json.conflicts.length === 0,
    'no new warnings, notes or conflicts');
  check(!('delivery' in recordOf(home)) && Object.keys(recordOf(home).files).length === NAMES.length * 2,
    'the install record is the one it always wrote: no delivery key');
  check(JSON.stringify(kinds(first)) === JSON.stringify(['init-project', 'optional-mcp', 'optional-plugin']),
    `next[]: the two steps it had, then the plugin as an option (${kinds(first).join(', ')})`);
  const opt = first.json.next.at(-1);
  check(opt.command === INSTALL_COMMANDS && /Optional, never required/.test(opt.why),
    'the plugin step is the install commands, as data, and says it is optional');
  check(first.json.next[1].command.startsWith('claude mcp add --scope user sws'), 'the MCP step is unchanged');
  check(/Optional Claude Code plugin/.test(first.prose) && first.prose.includes('claude plugin install sws@su-sws'),
    'and the prose says the same thing');

  const second = install(home);
  check(second.json.counts.created === 0 && second.json.counts.updated === 0 && second.json.counts.unchanged === NAMES.length * 2,
    'a second run changes nothing');

  // A machine with no Claude Code: nothing about the plugin beyond the field.
  const plain = fakeHome({ claude: false });
  const dry = install(plain, ['--dry-run']);
  check(!dry.json.editors.some((e) => e.id === 'claude-code') && pluginSteps(dry).length === 0
    && JSON.stringify(kinds(dry)) === JSON.stringify(['init-project', 'optional-mcp']),
    'without Claude Code, next[] is exactly what it was');
  check(!/plugin/i.test(dry.prose), 'and the prose does not mention a plugin');
  check(dry.json.plugin.detected === false && dry.json.counts.files === NAMES.length * 2, 'the field is still there, and both directories are still planned');
}

scenario('the plugin is installed, and no flag was passed: recommend, change nothing');
{
  const home = fakeHome();
  withPlugin(home);
  const r = install(home);
  check(r.json.plugin.detected === true && r.json.plugin.version === '9.9.9' && r.json.plugin.delivery === 'skills',
    'plugin: detected, and delivery is still skills because nobody chose otherwise');
  check(r.json.counts.created === NAMES.length * 2 && copies(home, claudeCopy) === NAMES.length,
    'detection alone never changes what is written: both directories, as always');
  check(!('delivery' in recordOf(home)), 'and nothing is remembered');
  const steps = pluginSteps(r);
  check(steps.length === 1 && steps[0].kind === 'retire-duplicate-skills'
    && steps[0].command === 'npx @su-sws/synthetic-web-team install --claude-plugin',
    `next[] recommends install --claude-plugin, once (${steps.map((s) => s.kind).join(', ')})`);
  check(!r.json.next.some((n) => (n.command ?? '').startsWith('claude mcp add')),
    'and no longer suggests registering an MCP server the plugin already carries');
  check(/lists every skill twice/.test(r.prose), 'the prose says why');

  const off = fakeHome();
  registry(join(off, '.claude'), { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: false });
  const o = install(off, ['--dry-run']);
  check(o.json.plugin.detected === true && o.json.plugin.enabled === false && pluginSteps(o).length === 0,
    'a plugin that is installed and switched off is not a second copy: nothing recommended');

  const moved = fakeHome();
  const config = fresh();
  registry(config, { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: true });
  const m = install(moved, ['--dry-run'], { CLAUDE_CONFIG_DIR: config });
  check(m.json.plugin.detected === true && m.json.plugin.registry.startsWith(config), 'CLAUDE_CONFIG_DIR is honoured by the install too');
}

scenario('the registry cannot be read: say so, and offer the command that settles it');
{
  const home = fakeHome();
  put(home, '.claude/plugins/installed_plugins.json', '{ not json');
  const r = install(home);
  check(r.json.plugin.detected === 'unknown' && r.json.plugin.reason === 'unparseable', 'plugin.detected is the string "unknown"');
  const steps = pluginSteps(r);
  check(steps.length === 1 && steps[0].kind === 'check-plugin' && steps[0].command === 'claude plugin list',
    `next[] offers a read-only check, not an install and not a removal (${steps.map((s) => s.kind).join(', ')})`);
  check(r.json.counts.created === NAMES.length * 2 && r.json.plugin.delivery === 'skills', 'and both directories are written as always');
  check(/Could not tell whether the sws Claude Code plugin is installed/.test(r.prose), 'the prose says it could not tell');
}

scenario('install --claude-plugin: skip .claude/skills, and take back what this tool wrote there');
{
  const home = fakeHome();
  install(home);
  withPlugin(home);
  const edited = claudeCopy(NAMES[2]);
  const mine = `${SKILL(NAMES[2])}\nA note of my own.\n`;
  put(home, edited, mine);

  // The dry run reports all of it and writes nothing.
  const before = snapshot(home);
  const dry = install(home, ['--claude-plugin', '--dry-run']);
  check(snapshot(home) === before, 'dry run: not one byte under the home directory changes');
  check(dry.json.written === false && dry.json.plugin.delivery === 'plugin' && dry.json.plugin.deliveryFrom === 'flag',
    'dry run: delivery is plugin, from the flag');
  check(dry.json.counts.files === NAMES.length && dry.json.files.every((f) => f.path.startsWith('.agents/skills/')),
    `dry run: only .agents/skills is planned (${dry.json.counts.files} files)`);
  check(dry.json.plugin.retired.length === NAMES.length - 1 && dry.json.plugin.retired.every((x) => x.startsWith('.claude/skills/')),
    `dry run: lists the ${NAMES.length - 1} copies it would remove`);
  check(JSON.stringify(dry.json.plugin.kept) === JSON.stringify([{ path: edited, reason: 'edited' }])
    && JSON.stringify(dry.json.conflicts) === JSON.stringify([edited]), 'dry run: the edited copy is a conflict, and kept');
  check(/Files to remove/.test(dry.prose) && /Kept in \.claude\/skills\//.test(dry.prose) && dry.prose.includes(edited)
    && /Dry run\. Nothing written\./.test(dry.prose), 'dry run: the prose shows what would go and what would stay');

  const r = install(home, ['--claude-plugin']);
  check(r.exit === 0 && r.json.plugin.retired.length === NAMES.length - 1, `${r.json.plugin.retired.length} copies retired`);
  check(NAMES.every((n) => n === NAMES[2] || !has(home, `.claude/skills/${n}`)), 'each retired skill folder is gone');
  check(text(home, edited) === mine, 'the edited copy is left exactly as it was');
  check(JSON.stringify(r.json.conflicts) === JSON.stringify([edited]) && r.json.counts.conflicts === 1
    && r.json.plugin.kept[0]?.reason === 'edited', 'and reported as a conflict');
  check(foreignIntact(home), 'somebody else\'s skill in each directory is untouched');
  check((text(home, '.claude/settings.json') ?? '').includes('enabledPlugins') && has(home, '.claude/plugins/installed_plugins.json'),
    'nothing else under ~/.claude is touched');
  check(identical(home, agentsCopy) && r.json.files.every((f) => f.status === 'unchanged'),
    '.agents/skills is exactly as it was: every file unchanged');
  const rec = recordOf(home);
  check(JSON.stringify(rec.delivery) === JSON.stringify({ 'claude-code': 'plugin' }), 'the choice is in the install record');
  check(Object.keys(rec.files).length === NAMES.length + 1 && rec.files[edited] !== undefined,
    'which lists .agents/skills and the one copy that was kept');
  check(pluginSteps(r).length === 0 && r.json.warnings.length === 0, 'with the plugin in place there is nothing left to recommend');
  check(r.json.notes.length === 3 && /--no-claude-plugin/.test(r.json.notes[2]), 'a note says what changed and how to switch back');
  check(/Removed \d+ skill\(s\) from \.claude\/skills/.test(r.prose) && /Kept in \.claude\/skills\/ because you edited them/.test(r.prose),
    'the prose reports both');

  // Remembered: a plain install keeps the choice.
  const again = install(home);
  check(again.json.plugin.delivery === 'plugin' && again.json.plugin.deliveryFrom === 'record', 'a plain install afterwards remembers it');
  check(copies(home, claudeCopy) === 1 && again.json.counts.created === 0 && again.json.plugin.retired.length === 0,
    'and does not write .claude/skills back');
  check(JSON.stringify(again.json.conflicts) === JSON.stringify([edited]) && text(home, edited) === mine,
    'the edited copy is reported again, and still there');
  check(/Remembered from an earlier run/.test(again.prose), 'the prose says the choice was remembered');

  // --force is how an edited copy goes, the same as for --remove.
  const forced = install(home, ['--force']);
  check(!has(home, `.claude/skills/${NAMES[2]}`) && forced.json.plugin.kept.length === 0 && forced.json.conflicts.length === 0,
    '--force removes the edited copy too');
  check(foreignIntact(home) && Object.keys(recordOf(home).files).length === NAMES.length, 'and still nothing that was not ours');
}

scenario('--claude-plugin never touches a file the record does not prove is ours');
{
  // No record at all: copies somebody put there by hand are not ours to remove.
  const hand = fakeHome();
  withPlugin(hand);
  put(hand, claudeCopy(NAMES[0]), SKILL(NAMES[0]));
  const h = install(hand, ['--claude-plugin']);
  check(text(hand, claudeCopy(NAMES[0])) === SKILL(NAMES[0]) && h.json.plugin.retired.length === 0,
    'with no install record, an identical copy in .claude/skills stays');
  check(copies(hand, agentsCopy) === NAMES.length && copies(hand, claudeCopy) === 1, '.agents/skills is written, .claude/skills is not');

  // A record that lists paths outside the one shape this tool writes there.
  const odd = fakeHome();
  install(odd);
  withPlugin(odd);
  const precious = 'not a skill\n';
  put(odd, '.claude/precious.txt', precious);
  put(odd, '.claude/skills/their-skill/notes/SKILL.md', precious);
  put(odd, '.claude/skills/SKILL.md', precious);
  const rec = recordOf(odd);
  for (const rel of ['.claude/skills/../precious.txt', '.claude/skills/their-skill/notes/SKILL.md', '.claude/skills/SKILL.md',
    '.claude/settings.json', '.claude/skills/their-skill/SKILL.md/../SKILL.md']) {
    rec.files[rel] = hash(precious);
  }
  rec.files['.claude/settings.json'] = hash(get(odd, '.claude/settings.json'));
  put(odd, INSTALLED_PATH, JSON.stringify(rec));
  const o = install(odd, ['--claude-plugin']);
  check(text(odd, '.claude/precious.txt') === precious && text(odd, '.claude/skills/their-skill/notes/SKILL.md') === precious
    && text(odd, '.claude/skills/SKILL.md') === precious && has(odd, '.claude/settings.json') && foreignIntact(odd),
    'a record entry that is not <dir>/<name>/SKILL.md is never deleted, whatever its hash');
  check(o.json.plugin.retired.length === NAMES.length && o.json.plugin.retired.every((x) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(x)),
    'only the skill files themselves are retired');

  // A copy replaced by a link is left, with or without --force.
  const linked = fakeHome();
  install(linked);
  withPlugin(linked);
  const target = join(linked, 'my-own-skill.md');
  writeFileSync(target, SKILL(NAMES[1]));
  rmSync(join(linked, claudeCopy(NAMES[1])));
  symlinkSync(target, join(linked, claudeCopy(NAMES[1])));
  const l = install(linked, ['--claude-plugin', '--force']);
  check(lstatSync(join(linked, claudeCopy(NAMES[1]))).isSymbolicLink() && existsSync(target)
    && l.json.plugin.kept.some((k) => k.path === claudeCopy(NAMES[1]) && k.reason === 'symlink'),
    'a copy that is now a symbolic link is kept and reported, even with --force');
}

scenario('--claude-plugin before the plugin is there: done, and said plainly');
{
  const home = fakeHome();
  install(home);
  const r = install(home, ['--claude-plugin']);
  check(r.exit === 0 && copies(home, claudeCopy) === 0 && r.json.plugin.delivery === 'plugin',
    'the choice is honoured: it is the person\'s to make');
  check(r.json.warnings.length === 1 && /no SWS skills/.test(r.json.warnings[0]), 'a warning says Claude Code has no skills from either source');
  const steps = pluginSteps(r);
  check(steps.length === 1 && steps[0].kind === 'install-plugin' && steps[0].command === INSTALL_COMMANDS,
    `next[] carries the install commands, no longer as an option (${steps.map((s) => s.kind).join(', ')})`);
  check(/Install the Claude Code plugin/.test(r.prose), 'and the prose leads with it');

  const off = fakeHome();
  registry(join(off, '.claude'), { [CLAUDE_PLUGIN.id]: [entry()] }, { enabled: false });
  const o = install(off, ['--claude-plugin', '--dry-run']);
  check(pluginSteps(o).map((s) => s.kind).join() === 'enable-plugin' && o.json.warnings.length === 1,
    'installed but disabled: next[] says to enable it');

  const unknown = fakeHome();
  put(unknown, '.claude/plugins/installed_plugins.json', '[]');
  const u = install(unknown, ['--claude-plugin', '--dry-run']);
  check(pluginSteps(u).map((s) => s.kind).join() === 'check-plugin' && u.json.warnings.length === 1,
    'could not tell: next[] offers the read-only check');
}

scenario('install --no-claude-plugin switches back');
{
  const home = fakeHome();
  install(home);
  withPlugin(home);
  const edited = claudeCopy(NAMES[4]);
  const mine = `${SKILL(NAMES[4])}\nMine.\n`;
  put(home, edited, mine);
  install(home, ['--claude-plugin']);
  check(copies(home, claudeCopy) === 1, 'starting from the plugin choice, with one edited copy kept');

  const back = install(home, ['--no-claude-plugin']);
  check(back.json.plugin.delivery === 'skills' && back.json.plugin.deliveryFrom === 'flag', 'delivery is skills again');
  check(back.json.counts.created === NAMES.length - 1 && copies(home, claudeCopy) === NAMES.length,
    `.claude/skills is restored (${back.json.counts.created} created)`);
  check(NAMES.every((n) => n === NAMES[4] || text(home, claudeCopy(n)) === SKILL(n)), 'byte-identical to skills/');
  check(text(home, edited) === mine && JSON.stringify(back.json.conflicts) === JSON.stringify([edited]),
    'the edited copy is still theirs, and still a conflict, as it would be on any install');
  check(!('delivery' in recordOf(home)) && Object.keys(recordOf(home).files).length === NAMES.length * 2,
    'the record drops the choice and lists both directories again');
  check(pluginSteps(back).map((s) => s.kind).join() === 'retire-duplicate-skills', 'and with the plugin still installed, the duplicate is recommended away again');
  const plainAgain = install(home);
  check(plainAgain.json.plugin.delivery === 'skills' && plainAgain.json.plugin.deliveryFrom === 'default' && copies(home, claudeCopy) === NAMES.length,
    'a plain install after that stays switched back');
}

scenario('install --remove still removes everything this tool owns');
{
  const home = fakeHome();
  install(home);
  withPlugin(home);
  const edited = claudeCopy(NAMES[5]);
  put(home, edited, `${SKILL(NAMES[5])}\nMine.\n`);
  install(home, ['--claude-plugin']);

  const r = install(home, ['--remove']);
  check(r.json.removed.length === NAMES.length && copies(home, agentsCopy) === 0, 'every .agents/skills copy is removed');
  check(JSON.stringify(r.json.kept) === JSON.stringify([edited]) && has(home, edited), 'the edited copy in .claude/skills is kept, as --remove always did');
  const rec = recordOf(home);
  check(JSON.stringify(Object.keys(rec.files)) === JSON.stringify([edited]) && rec.delivery?.['claude-code'] === 'plugin',
    'the record keeps that one file, and the choice it was kept under');
  check(install(home, ['--dry-run']).json.plugin.delivery === 'plugin', 'so a later install does not write .claude/skills back around it');

  const f = install(home, ['--remove', '--force']);
  check(f.json.removed.length === 1 && !has(home, edited) && !has(home, INSTALLED_PATH) && !has(home, '.sws'),
    '--remove --force takes the last file and the record with it');
  check(foreignIntact(home) && has(home, '.claude/plugins/installed_plugins.json'), 'and nothing that was not ours');
  const after = install(home, ['--dry-run']);
  check(after.json.plugin.delivery === 'skills' && after.json.counts.files === NAMES.length * 2,
    'with the record gone the choice is gone: an uninstall leaves no settings behind');

  // From the default state, as before.
  const plain = fakeHome();
  install(plain);
  const p = install(plain, ['--remove']);
  check(p.json.removed.length === NAMES.length * 2 && copies(plain, claudeCopy) === 0 && copies(plain, agentsCopy) === 0 && foreignIntact(plain),
    'a default install is removed whole, as it always was');

  const mixed = install(fakeHome(), ['--remove', '--claude-plugin']);
  check(mixed.exit === 2 && /install --claude-plugin/.test(mixed.json?.detail ?? ''), '--remove with --claude-plugin is bad input, and says what to run instead');
}

scenario('the flag is for install, and only one way at a time');
{
  const both = install(fakeHome(), ['--claude-plugin', '--no-claude-plugin']);
  check(both.exit === 2 && both.json?.ok === false, `both flags at once: exit 2 (got ${both.exit})`);
  for (const job of ['init', 'add']) {
    const root = fresh();
    const r = spawnSync(process.execPath, [WIZARD, job, root, '--json', '--source', SOURCE, '--claude-plugin'],
      { encoding: 'utf8', env: envFor(fakeHome()) });
    check(r.status === 2 && readdirSync(root).length === 0, `${job} --claude-plugin: exit 2, nothing written (got ${r.status})`);
  }
}

scenario('init and add, root layout: one optional pointer at the plugin, and nothing else changes');
{
  const project = (job, home, extra = [], env = {}) => {
    const root = fresh();
    const r = spawnSync(process.execPath, [WIZARD, job, root, '--json', '--source', SOURCE,
      '--answers', JSON.stringify(answers), ...extra], { encoding: 'utf8', env: envFor(home, env) });
    return { root, exit: r.status, json: JSON.parse(r.stdout), prose: r.stderr };
  };
  const expected = ['.mcp.json', '.sws', 'AGENTS.md', 'CLAUDE.md'];

  const home = fakeHome();
  const homeBefore = snapshot(home);
  for (const job of ['init', 'add']) {
    const r = project(job, home, ['--editors', 'claude-code']);
    const steps = pluginSteps(r);
    check(steps.length === 1 && steps[0].kind === 'optional-plugin' && steps[0].command === INSTALL_COMMANDS
      && /Optional, never required/.test(steps[0].why), `${job}: one optional-plugin step, with the install commands`);
    check(r.json.plugin.detected === false && r.json.plugin.delivery === 'skills' && !('retired' in r.json.plugin),
      `${job}: the result carries the plugin field`);
    check(JSON.stringify(readdirSync(r.root).sort()) === JSON.stringify(expected) && r.json.counts.created === files.length,
      `${job}: the files written are the ones it always wrote`);
    const without = kinds(r).filter((k) => k !== 'optional-plugin');
    check(without.at(-1) === 'verify' && without.includes('optional-mcp') && without[0] === 'read-contract',
      `${job}: the other steps are where they were`);
    check(/Optional, for Claude Code/.test(r.prose), `${job}: the prose mentions it once, as optional`);
  }
  check(snapshot(home) === homeBefore, 'a project install writes nothing in the home directory');

  const other = project('add', home, ['--editors', 'cursor']);
  check(pluginSteps(other).length === 0 && !/plugin/i.test(other.prose), 'not offered when Claude Code is not one of the project\'s tools');

  const installed = fakeHome();
  withPlugin(installed);
  const i = project('add', installed, ['--editors', 'claude-code']);
  check(i.json.plugin.detected === true && pluginSteps(i).length === 0, 'not offered when the plugin is already installed');

  const unknown = fakeHome();
  put(unknown, '.claude/plugins/installed_plugins.json', 'x');
  const u = project('add', unknown, ['--editors', 'claude-code']);
  check(u.json.plugin.detected === 'unknown' && pluginSteps(u).length === 0, 'and not when it could not tell: a project install does not guess');

  const oneProject = fakeHome();
  registry(join(oneProject, '.claude'), { [CLAUDE_PLUGIN.id]: [entry('project')] });
  const op = project('add', oneProject, ['--editors', 'claude-code']);
  check(op.json.plugin.detected === false && op.json.plugin.reason === 'project-scope' && pluginSteps(op).length === 0,
    'nor when it is installed for one project, which may be this one');

  const chose = fakeHome();
  install(chose);
  withPlugin(chose);
  install(chose, ['--claude-plugin']);
  check(project('add', chose, ['--editors', 'claude-code']).json.plugin.delivery === 'plugin',
    'the field reports the delivery choice the per-machine install recorded');
}

check(!existsSync(shimLog), `the wizard never ran a claude command${existsSync(shimLog) ? `: ${readFileSync(shimLog, 'utf8').trim()}` : ''}`);

for (const d of scratch) rmSync(d, { recursive: true, force: true });
console.log(`\n${passes} passed`);
console.log(failures ? `${failures} failure(s)` : 'All checks passed.');
process.exit(failures ? 1 : 0);
