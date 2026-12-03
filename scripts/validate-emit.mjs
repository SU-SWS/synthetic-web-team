#!/usr/bin/env node
// Every skill in skills/ must reach BOTH consumer paths, byte-identical.
//
// This is the CI half of the skill-path invariant, and it replaces a stale
// check that could not work here. `sync-skills.mjs --check` compares the two
// LOCAL copies, which are gitignored in this repo and therefore absent in every
// CI checkout -- so as a CI gate it was red unconditionally and told us nothing.
//
// The failure that actually happened is a different one: the six shared sws-*
// skills sat missing from both emitted paths for three weeks. That is an
// EMITTER bug, not a local-copy bug, and it travels to consumer projects, where
// `.agents/skills/` and `.claude/skills/` are committed with no skills/ source
// to regenerate from. So drive the real emitter and assert coverage.
//
// This can go red: hardcode a skill list in plan(), drop a target path, filter
// by prefix, or mangle contents on the way out, and this fails.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  plan, skillTargets, STANDARDS_DIR, IMPORT, CONTRACT_BEGIN, CONTRACT_END,
  SKILL_TARGETS, PLUGIN_DELIVERY, SERVER_NAME, SERVER,
} from '../packages/wizard/src/emit.mjs';
import { EDITORS, CLAUDE_PLUGIN } from '../packages/wizard/src/detect.mjs';

const SOURCE = 'skills';
const TARGETS = ['.agents/skills', '.claude/skills'];

let failures = 0;
const fail = (msg) => { console.log(`::error::${msg}`); console.log(`FAIL  ${msg}`); failures++; };

const source = {};
for (const name of readdirSync(SOURCE)) {
  const f = join(SOURCE, name, 'SKILL.md');
  if (existsSync(f)) source[name] = readFileSync(f, 'utf8');
}
const names = Object.keys(source).sort();
if (!names.length) fail(`no skills found in ${SOURCE}/`);

// Minimal but real arguments. No editors: pointer files are not under test
// here, and an empty list keeps this pinned to the universal core, which is
// where the skills live.
const args = {
  root: '.',
  source: '.',
  editors: [],
  answers: { recipe: 'astro-static', siteName: 'validate-emit', unit: 'SWS' },
  tier: { id: 'low', label: 'Low' },
};

// Skills are USER scope: installed once into the person's tool rather than
// copied into every repository. The emitted paths are unchanged -- only the root
// they are written under differs -- so the target directories below still apply.
const userFiles = plan({ ...args, scope: 'user' });
const projectFiles = plan({ ...args, scope: 'project' });

const emitted = new Map(userFiles.map((f) => [f.path, f.contents]));

for (const target of TARGETS) {
  const got = [...emitted.keys()]
    .filter((p) => p.startsWith(`${target}/`))
    .map((p) => p.slice(target.length + 1).replace(/\/SKILL\.md$/, ''))
    .sort();

  const missing = names.filter((n) => !got.includes(n));
  const extra = got.filter((n) => !names.includes(n));
  if (missing.length) fail(`${target} is missing ${missing.length} skill(s): ${missing.join(', ')}`);
  if (extra.length) fail(`${target} emits ${extra.length} skill(s) not in ${SOURCE}/: ${extra.join(', ')}`);

  const differ = names.filter(
    (n) => emitted.has(`${target}/${n}/SKILL.md`) && emitted.get(`${target}/${n}/SKILL.md`) !== source[n]
  );
  if (differ.length) fail(`${target} contents differ from ${SOURCE}/: ${differ.join(', ')}`);

  if (!missing.length && !extra.length && !differ.length) {
    console.log(`OK     ${target}  ${got.length} skills, byte-identical to ${SOURCE}/`);
  }
}

// The invariant from docs/skill-paths.md, which now lives in the home directory
// rather than in each project: the two directories must be identical to each
// other, because if they diverge then Cursor and Claude Code follow different
// instructions with no obvious cause.
const [a, b] = TARGETS;
const divergent = names.filter(
  (n) => emitted.get(`${a}/${n}/SKILL.md`) !== emitted.get(`${b}/${n}/SKILL.md`)
);
if (divergent.length) fail(`${a} and ${b} disagree on: ${divergent.join(', ')}`);
else console.log(`OK     ${a} and ${b} are identical`);

// ---- the two-part install: scopes must not overlap, and must cover ---------
//
// These three gates are what stop the split from silently collapsing back into
// one install. The first regression to expect is a skill leaking into project
// scope, which would put a frozen copy in every repository again.
const userPaths = new Set(userFiles.map((f) => f.path));
const projectPaths = new Set(projectFiles.map((f) => f.path));

const overlap = [...userPaths].filter((x) => projectPaths.has(x));
if (overlap.length) fail(`user and project scope both emit: ${overlap.join(', ')}`);
else console.log(`OK     scopes are disjoint  ${userPaths.size} user, ${projectPaths.size} project`);

const leaked = [...projectPaths].filter((x) => /skills\/.+\/SKILL\.md$/.test(x));
if (leaked.length) fail(`project scope emits ${leaked.length} skill file(s), e.g. ${leaked.slice(0, 3).join(', ')}`);
else console.log('OK     project scope emits no skills');

for (const required of ['AGENTS.md', '.sws/manifest.yml', '.sws/acknowledged.yml']) {
  if (!projectPaths.has(required)) fail(`project scope is missing ${required}`);
}
const stdCount = [...projectPaths].filter((x) => x.startsWith(`${STANDARDS_DIR}/`)).length;
if (!stdCount) fail(`project scope emits no ${STANDARDS_DIR}/ files`);
else console.log(`OK     project scope  AGENTS.md, .sws state, ${stdCount} standards files`);

// ---- what a project gets, with every editor selected -----------------------
//
// Three invariants, each the fix for a problem a real project hit:
//   - nothing at the root but AGENTS.md and the pointer files an editor needs,
//     because a `standards/` folder next to the team's source is clutter
//   - no committed file names a .claude/ path, because many teams git-ignore it
//   - CLAUDE.md and GEMINI.md are exactly `@AGENTS.md`, as Next.js writes them,
//     and AGENTS.md is the contract between markers, citing .sws/standards/
const everyEditor = plan({ ...args, editors: EDITORS, scope: 'project' });
const pointers = new Set(EDITORS.flatMap((e) => e.emits));

const stray = everyEditor.map((f) => f.path)
  .filter((x) => x !== 'AGENTS.md' && !x.startsWith('.sws/') && !pointers.has(x));
if (stray.length) fail(`project scope writes outside .sws/: ${stray.join(', ')}`);
else console.log(`OK     project scope  everything but AGENTS.md and ${pointers.size} editor pointers is under .sws/`);

// A path INSIDE a project's .claude/. Naming the directory to say why nothing
// goes there is the contract doing its job, and `~/.claude/skills` is the
// person's home directory, which is where skills do go.
const PROJECT_CLAUDE_PATH = /(^|[^~\w/])\.claude\/[\w-]/m;
// A file outside .sws/ may already exist for the project's own reasons, so it
// is added to, never written over. The one exception is a file under our own
// name (`sws.mdc`, `sws.md`), which nobody else would have.
const overwrites = everyEditor
  .filter((f) => !f.path.startsWith('.sws/') && !f.merge && !/(^|\/)sws\.[a-z]+$/.test(f.path))
  .map((f) => f.path);
if (overwrites.length) fail(`would overwrite a file the project may own: ${overwrites.join(', ')}`);
else console.log('OK     every shared file is merged into, never overwritten');

const claudePaths = everyEditor.filter((f) => !f.path.startsWith(`${STANDARDS_DIR}/`) && PROJECT_CLAUDE_PATH.test(f.contents));
if (claudePaths.length) fail(`committed file names a .claude/ path: ${claudePaths.map((f) => f.path).join(', ')}`);
else console.log('OK     no emitted contract, pointer or state file names a .claude/ path');

for (const name of ['CLAUDE.md', 'GEMINI.md']) {
  const f = everyEditor.find((x) => x.path === name);
  if (!f) fail(`${name} is not emitted for any editor`);
  else if (f.contents !== IMPORT || f.merge !== 'import') fail(`${name} is not exactly ${JSON.stringify(IMPORT)}`);
}
console.log('OK     CLAUDE.md and GEMINI.md are exactly @AGENTS.md');

const agents = everyEditor.find((x) => x.path === 'AGENTS.md');
const body = agents?.contents ?? '';
if (!body.startsWith(CONTRACT_BEGIN) || !body.endsWith(CONTRACT_END)) {
  fail('the shipped contract is not wrapped in its markers');
}
// A bare `standards/x` in the shipped contract points at a folder a project no
// longer has. `standards/<path>` is the one deliberate mention: the sentence
// that says skills cite that form.
const bare = [...body.matchAll(/`(standards\/[^`]*)`/g)].map((m) => m[1]).filter((x) => x !== 'standards/<path>');
if (bare.length) fail(`shipped contract cites standards/ without .sws/: ${bare.join(', ')}`);
const cited = [...body.matchAll(/`\.sws\/(standards\/[^`<]+?)\/?`/g)].map((m) => m[1]);
const missing = cited.filter((x) => !existsSync(x));
if (missing.length) fail(`shipped contract cites paths that do not exist: ${missing.join(', ')}`);
if (!bare.length && !missing.length) console.log(`OK     shipped contract  between markers, ${cited.length} .sws/standards/ paths, all resolve`);

// ---- the Claude Code plugin as the delivery path for Claude Code -----------
//
// The same skills ship as a Claude Code plugin. Someone who chose it passes
// `install --claude-plugin`, and the user-scope plan then leaves .claude/skills
// out so Claude Code does not list every skill twice. Three things must hold,
// and each is the first way this would go wrong:
//   - the default plan is the one above, untouched: the choice is opt-in
//   - .agents/skills is planned exactly as before, because every other tool
//     still reads it
//   - nothing about a project changes: a project holds no skills either way
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Key order aside: a manifest entry someone reordered is still the same entry.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v));

if (!same(skillTargets(), TARGETS) || !same(skillTargets(null), TARGETS) || !same(SKILL_TARGETS, TARGETS)) {
  fail(`with no delivery choice the skill targets are not ${TARGETS.join(' and ')}: ${skillTargets().join(', ')}`);
}
// A delivery value this version does not know is not a choice anybody made.
for (const odd of [{}, { 'claude-code': 'skills' }, { 'claude-code': true }, { cursor: 'plugin' }, 'plugin', []]) {
  if (!same(skillTargets(odd), TARGETS)) fail(`delivery ${JSON.stringify(odd)} dropped a target: ${skillTargets(odd).join(', ')}`);
}
if (!same(skillTargets(PLUGIN_DELIVERY), ['.agents/skills'])) {
  fail(`with Claude Code on the plugin the targets should be .agents/skills alone: ${skillTargets(PLUGIN_DELIVERY).join(', ')}`);
}

const pluginFiles = plan({ ...args, scope: 'user', delivery: PLUGIN_DELIVERY });
const viaPlugin = new Map(pluginFiles.map((f) => [f.path, f.contents]));
const inClaude = [...viaPlugin.keys()].filter((x) => x.startsWith('.claude/'));
if (inClaude.length) fail(`with Claude Code on the plugin, the plan still writes ${inClaude.length} file(s) under .claude/, e.g. ${inClaude[0]}`);
const expectedAgents = names.map((n) => `.agents/skills/${n}/SKILL.md`);
if (!same([...viaPlugin.keys()].sort(), expectedAgents)) {
  fail(`with Claude Code on the plugin, the plan is not exactly the ${names.length} skills under .agents/skills (${viaPlugin.size} files)`);
}
const changed = expectedAgents.filter((x) => viaPlugin.get(x) !== emitted.get(x));
if (changed.length) fail(`with Claude Code on the plugin, .agents/skills content changed: ${changed.join(', ')}`);
if (!inClaude.length && !changed.length && viaPlugin.size === names.length) {
  console.log(`OK     with Claude Code on the plugin  ${viaPlugin.size} skills under .agents/skills, none under .claude/`);
}

if (!same(plan({ ...args, scope: 'user' }).map((f) => [f.path, f.contents]), userFiles.map((f) => [f.path, f.contents]))
  || userFiles.length !== names.length * TARGETS.length) {
  fail('the default user-scope plan is no longer every skill at both targets');
} else console.log(`OK     the default user-scope plan is unchanged  ${userFiles.length} files`);

// The manifest stamps today's date, so two plans made either side of midnight
// differ by that line and nothing else.
const strip = (list) => list.map((f) => [f.path, f.contents.replace(/^created: .*$/m, 'created:')]);
if (!same(strip(plan({ ...args, editors: EDITORS, scope: 'project', delivery: PLUGIN_DELIVERY })), strip(everyEditor))) {
  fail('a project plan changes with the delivery choice, and a project holds no skills to choose between');
} else console.log('OK     a project plan is the same whichever way Claude Code gets its skills');

// ---- the MCP server: one definition, wherever it is written ----------------
//
// The plugin declares the sws MCP server too. Claude Code connects ONE server
// when a project's .mcp.json and the plugin name the same command, and two,
// under two sets of tool names, when they differ. So the exported constants,
// what the wizard writes, and the plugin manifest must all be the same entry.
const mcp = everyEditor.find((f) => f.path === '.mcp.json');
let written = null;
try { written = JSON.parse(mcp.contents).mcpServers; } catch { /* reported below */ }
if (!written || !same(Object.keys(written), [SERVER_NAME]) || canon(written[SERVER_NAME]) !== canon(SERVER)) {
  fail(`.mcp.json does not carry exactly the exported server entry: ${mcp?.contents}`);
} else console.log(`OK     .mcp.json carries the exported server entry  ${SERVER_NAME}: ${SERVER.command} ${SERVER.args.join(' ')}`);

const MANIFEST = join('.claude-plugin', 'plugin.json');
const MARKETPLACE = join('.claude-plugin', 'marketplace.json');
if (existsSync(MANIFEST) && existsSync(MARKETPLACE)) {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const marketplace = JSON.parse(readFileSync(MARKETPLACE, 'utf8'));
  if (canon(manifest.mcpServers?.[SERVER_NAME]) !== canon(SERVER)) {
    fail(`${MANIFEST} mcpServers.${SERVER_NAME} is not the entry the wizard writes: ${JSON.stringify(manifest.mcpServers?.[SERVER_NAME])} vs ${JSON.stringify(SERVER)}`);
  } else console.log(`OK     ${MANIFEST} declares the same server entry the wizard writes`);

  // The id the detector looks for and the commands next[] recommends, against
  // the manifests that decide what those really are.
  const id = `${manifest.name}@${marketplace.name}`;
  const problems = [];
  if (manifest.name !== CLAUDE_PLUGIN.name) problems.push(`plugin name ${manifest.name} vs ${CLAUDE_PLUGIN.name}`);
  if (marketplace.name !== CLAUDE_PLUGIN.marketplace) problems.push(`marketplace ${marketplace.name} vs ${CLAUDE_PLUGIN.marketplace}`);
  if (id !== CLAUDE_PLUGIN.id) problems.push(`id ${id} vs ${CLAUDE_PLUGIN.id}`);
  if (!marketplace.plugins?.some((x) => x.name === CLAUDE_PLUGIN.name)) problems.push(`marketplace does not list ${CLAUDE_PLUGIN.name}`);
  if (!same(CLAUDE_PLUGIN.install, [
    `claude plugin marketplace add ${CLAUDE_PLUGIN.repository}`,
    `claude plugin install ${id}`,
  ])) problems.push(`install commands do not name ${CLAUDE_PLUGIN.repository} and ${id}`);
  if (!String(manifest.repository ?? '').endsWith(`/${CLAUDE_PLUGIN.repository}`)) {
    problems.push(`manifest repository ${manifest.repository} is not ${CLAUDE_PLUGIN.repository}`);
  }
  if (problems.length) fail(`the wizard's idea of the Claude Code plugin disagrees with its manifests: ${problems.join('; ')}`);
  else console.log(`OK     the wizard looks for ${id} and recommends installing it from ${CLAUDE_PLUGIN.repository}, as the manifests say`);
} else {
  // The npm package does not ship the plugin manifests, so there is nothing
  // to compare against there. In this repository they are always present.
  console.log(`SKIP   no ${MANIFEST} here, so the plugin's server entry and id were not compared`);
}

const emittedSkillFiles = [...emitted.keys()].filter((p) => /^\.(agents|claude)\/skills\/.+\/SKILL\.md$/.test(p)).length;
console.log(`\n${names.length} skills in ${SOURCE}/, ${emittedSkillFiles} files emitted across ${TARGETS.length} paths at USER scope`);
console.log(failures ? `\n${failures} failure(s)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
