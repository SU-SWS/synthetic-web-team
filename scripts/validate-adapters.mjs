#!/usr/bin/env node
// The Codex, Cursor, Antigravity and GitHub Copilot adapters: wiring over the
// portable core and over the Claude Code adapter's steps, and nothing more.
//
// The five jobs and the five reviewers are written once, in Claude Code's
// terms, in adapters/claude/. Each other adapter has a thin native file per
// job (and, where its tool can ship one, per reviewer) that points at those
// steps, and a vocabulary.md that says what each Claude Code term means in
// that tool. The hooks are the Claude adapter's own scripts, run with
// `--dialect=<tool>`. See docs/adapters.md.
//
// None of the four tools has a validator that runs here without the tool
// installed, and a pointer file passes any validator anyway. The ways this
// can actually go wrong are all silent:
//
//   - a manifest version a release did not move keeps every user on the old
//     copy
//   - a step in adapters/claude/ that starts using a Claude Code term no
//     vocabulary covers leaves four tools guessing what it means
//   - a wrapper whose description drifted from the step it points at is
//     offered for the wrong request
//   - a hook wired to an event that can block, or printing a shape its runner
//     does not read, changes what the model sees or stops the run
//   - a reviewer that can write, or a job only the person may start that the
//     model can start
//   - policy restated in an adapter file is a second copy that drifts
//
// So each of those is asserted here, and the hook scripts are run in every
// dialect in scratch projects. Needs no network and none of the four tools.

import { existsSync, readFileSync, readdirSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import YAML from 'yaml';

const ROOT = process.cwd();
const CLAUDE = 'adapters/claude';
const JOBS = ['new-site', 'retrofit', 'review', 'fix', 'ship'];
const USER_ONLY = new Set(['ship']);
const DIMENSIONS = ['accessibility', 'brand', 'compliance', 'discoverability', 'security'];
const HOOK_SCRIPTS = ['session-start.mjs', 'post-build.mjs', 'post-edit.mjs'];

// What differs between the four, and nothing else.
const TOOLS = {
  codex: {
    label: 'Codex',
    manifest: '.codex-plugin/plugin.json',
    marketplace: '.agents/plugins/marketplace.json',
    entry: (j) => j,
    shown: (j) => `$sws:${j}`,
    manifestKeys: ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills', 'hooks', 'interface'],
    paths: { skills: './adapters/codex/skills', hooks: './adapters/codex/hooks/hooks.json' },
    hooks: 'adapters/codex/hooks/hooks.json',
    reviewers: null,
  },
  cursor: {
    label: 'Cursor',
    manifest: '.cursor-plugin/plugin.json',
    marketplace: '.cursor-plugin/marketplace.json',
    entry: (j) => `sws-${j}`,
    shown: (j) => `/sws-${j}`,
    manifestKeys: ['name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills', 'agents', 'hooks'],
    paths: { skills: './adapters/cursor/skills', agents: './adapters/cursor/agents', hooks: './adapters/cursor/hooks/hooks.json' },
    hooks: 'adapters/cursor/hooks/hooks.json',
    reviewers: { dir: 'adapters/cursor/agents', file: (d) => `sws-${d}-reviewer.md`, readOnly: (fm) => fm.readonly === true, says: 'readonly: true' },
  },
  antigravity: {
    label: 'Antigravity',
    manifest: '.antigravity-plugin/plugin.json',
    marketplace: null,
    entry: (j) => j,
    shown: (j) => `/sws:${j}`,
    // The schema is closed (additionalProperties: false).
    manifestKeys: ['$schema', 'name', 'displayName', 'version', 'description', 'skills', 'author', 'homepage', 'repository', 'license', 'keywords', 'suggestedPrompts'],
    paths: { skills: ['./adapters/antigravity/skills'] },
    hooks: 'hooks.json',
    reviewers: null,
  },
  copilot: {
    label: 'GitHub Copilot',
    manifest: '.plugin/plugin.json',
    marketplace: null,
    entry: (j) => `sws-${j}`,
    shown: (j) => `/sws-${j}`,
    manifestKeys: ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills', 'agents', 'hooks'],
    paths: { skills: ['./adapters/copilot/skills'], agents: ['./adapters/copilot/agents'], hooks: './adapters/copilot/hooks/hooks.json' },
    hooks: 'adapters/copilot/hooks/hooks.json',
    reviewers: {
      dir: 'adapters/copilot/agents',
      file: (d) => `sws-${d}-reviewer.agent.md`,
      readOnly: (fm) => Array.isArray(fm.tools) && [...fm.tools].sort().join(',') === 'read,search',
      says: 'tools: [read, search]',
    },
  },
};

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) { passes++; console.log(`OK     ${msg}`); }
  else { console.log(`::error::${msg}`); console.log(`FAIL   ${msg}`); failures++; }
  return Boolean(cond);
};
const scenario = (name) => console.log(`\n${name}`);
const at = (rel) => join(ROOT, rel);
const isDir = (rel) => { try { return statSync(at(rel)).isDirectory(); } catch { return false; } };
const isFile = (rel) => { try { return statSync(at(rel)).isFile(); } catch { return false; } };
const text = (rel) => { try { return readFileSync(at(rel), 'utf8'); } catch { return null; } };
const list = (xs) => (xs.length ? xs.join(', ') : 'none');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function json(rel) {
  const t = text(rel);
  if (t === null) return { error: 'missing' };
  try { return { value: JSON.parse(t) }; } catch (e) { return { error: e.message }; }
}
function frontmatter(rel) {
  const t = text(rel);
  if (t === null) return { error: 'missing' };
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { error: 'no YAML frontmatter' };
  try { return { fm: YAML.parse(m[1]) ?? {}, body: m[2] }; } catch (e) { return { error: e.message.split('\n')[0] }; }
}
function walkFiles(rel, out = []) {
  if (!isDir(rel)) return out;
  for (const e of readdirSync(at(rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walkFiles(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}
const dirsIn = (rel) => (isDir(rel) ? readdirSync(at(rel)).filter((d) => isDir(`${rel}/${d}`)).sort() : []);

const pkg = json('package.json').value ?? {};
const claudeJob = (j) => frontmatter(`${CLAUDE}/skills/${j}/SKILL.md`).fm ?? {};
const claudeReviewer = (d) => frontmatter(`${CLAUDE}/agents/${d}-reviewer.md`).fm ?? {};

// ---------------------------------------------------------------- manifests

scenario('manifests');

for (const [tool, T] of Object.entries(TOOLS)) {
  const m = json(T.manifest);
  if (!check(m.value, `${T.manifest} exists and parses${m.error ? ` (${m.error})` : ''}`)) continue;
  const v = m.value;
  check(v.name === 'sws', `${T.manifest}: name is "sws", the namespace its skills are listed under (got ${JSON.stringify(v.name)})`);
  check(v.version === pkg.version,
    `${T.manifest}: version equals package.json (${v.version} vs ${pkg.version}); scripts/set-version.mjs moves it, and a version that does not move keeps users on the old copy`);
  const extra = Object.keys(v).filter((k) => !T.manifestKeys.includes(k));
  check(!extra.length, `${T.manifest}: keys come from [${T.manifestKeys.join(', ')}] (unknown: ${list(extra)})`);
  for (const [key, want] of Object.entries(T.paths)) {
    check(same(v[key], want), `${T.manifest}: ${key} is ${JSON.stringify(want)}, the adapter's own directory (got ${JSON.stringify(v[key])})`);
    for (const p of [want].flat()) check(p.startsWith('./') && !p.split('/').includes('..') && existsSync(at(p)), `${T.manifest}: ${key} path ${p} is inside the root and exists`);
  }
  // The MCP server comes from `add .`, which writes it into the project for
  // each of these tools. A second copy from a plugin is a second server under
  // a second name.
  check(!('mcpServers' in v), `${T.manifest}: no mcpServers; the project's own MCP config, written by \`add .\`, carries the one server`);
}

{
  const sv = text('scripts/set-version.mjs') ?? '';
  const release = text('.github/workflows/release.yml') ?? '';
  const add = release.split('\n').find((l) => /^\s*git add\s/.test(l)) ?? '';
  for (const T of Object.values(TOOLS)) {
    check(sv.includes(`'${T.manifest}'`), `scripts/set-version.mjs lists ${T.manifest}, so a release moves its version`);
    check(add.split(/\s+/).includes(T.manifest), `release.yml stages ${T.manifest} in the version commit`);
  }
}

scenario('marketplaces');

for (const [tool, T] of Object.entries(TOOLS)) {
  if (!T.marketplace) continue;
  const m = json(T.marketplace);
  if (!check(m.value, `${T.marketplace} exists and parses${m.error ? ` (${m.error})` : ''}`)) continue;
  const plugins = Array.isArray(m.value.plugins) ? m.value.plugins : [];
  check(m.value.name === 'su-sws', `${T.marketplace}: name is "su-sws", as for Claude Code, so the plugin is sws@su-sws everywhere (got ${JSON.stringify(m.value.name)})`);
  const entry = plugins.find((p) => p?.name === 'sws');
  check(plugins.length === 1 && entry, `${T.marketplace}: lists exactly one plugin, "sws" (got ${plugins.length})`);
  const src = typeof entry?.source === 'string' ? entry.source : entry?.source?.path;
  check(src === './', `${T.marketplace}: the plugin's source is the repository root, "./" (got ${JSON.stringify(entry?.source)})`);
  check(entry && !('version' in entry), `${T.marketplace}: the entry sets no version; the manifest carries it`);
}
check(!isFile('.github/plugin/marketplace.json') && !isFile('marketplace.json') && !isFile('.plugin/marketplace.json'),
  'Copilot reads .claude-plugin/marketplace.json, so there is no second marketplace file to disagree with it');

// ---------------------------------------------------------------- entry points

scenario('entry points');

for (const [tool, T] of Object.entries(TOOLS)) {
  const dir = `adapters/${tool}/skills`;
  const want = JOBS.map(T.entry).sort();
  check(same(dirsIn(dir), want), `${dir}/ holds exactly ${list(want)} (got ${list(dirsIn(dir))})`);
  for (const job of JOBS) {
    const name = T.entry(job);
    const rel = `${dir}/${name}/SKILL.md`;
    const { fm, body, error } = frontmatter(rel);
    if (!check(fm, `${rel} has frontmatter${error ? ` (${error})` : ''}`)) continue;
    const allowed = tool === 'codex' ? ['name', 'description'] : ['name', 'description', 'disable-model-invocation'];
    const extra = Object.keys(fm).filter((k) => !allowed.includes(k));
    check(!extra.length, `${rel}: frontmatter keys from [${allowed.join(', ')}] (unknown: ${list(extra)})`);
    check(fm.name === name, `${rel}: name matches its folder, ${name} (got ${JSON.stringify(fm.name)})`);

    // The description is the Claude Code step's own, with only the names of
    // the other jobs changed to this tool's.
    const back = String(fm.description ?? '').replace(/\b(use|when) sws-(new-site|retrofit|review|fix)\b/g, '$1 $2');
    check(back === claudeJob(job).description,
      `${rel}: description is ${CLAUDE}/skills/${job}/SKILL.md's, with the job names in this tool's form`);

    const userOnly = tool === 'codex'
      ? YAML.parse(text(`${dir}/${name}/agents/openai.yaml`) ?? '{}')?.policy?.allow_implicit_invocation === false
      : fm['disable-model-invocation'] === true;
    check(userOnly === USER_ONLY.has(job),
      `${rel}: ${USER_ONLY.has(job) ? 'only the person can start it' : 'the model may start it from a request in plain words'}, as in Claude Code (${tool === 'codex' ? 'agents/openai.yaml policy.allow_implicit_invocation' : 'disable-model-invocation'})`);

    for (const target of [`adapters/claude/skills/${job}/SKILL.md`, `adapters/${tool}/vocabulary.md`, T.manifest]) {
      check((body ?? '').includes(target) && isFile(target), `${rel}: points at ${target}, which exists`);
    }
    check((body ?? '').length <= 1200, `${rel}: a pointer, ${(body ?? '').length} characters of body, within 1200`);
  }
}

// ---------------------------------------------------------------- reviewers

scenario('reviewers');

for (const [tool, T] of Object.entries(TOOLS)) {
  const R = T.reviewers;
  if (!R) {
    const v = text(`adapters/${tool}/vocabulary.md`) ?? '';
    check(/```text\n[\s\S]*adapters\/claude\/agents\/<dimension>-reviewer\.md[\s\S]*Plugin root:[\s\S]*Project root:[\s\S]*Report:[\s\S]*Build:[\s\S]*```/.test(v)
      && /Change no file and run no command/.test(v),
      `adapters/${tool}/vocabulary.md: ${T.label} ships no reviewer files, so it carries the brief each reviewer is started with: read-only, the reviewer's step file, and the four inputs`);
    continue;
  }
  const want = DIMENSIONS.map(R.file).sort();
  const have = (isDir(R.dir) ? readdirSync(at(R.dir)) : []).sort();
  check(same(have, want), `${R.dir}/ holds exactly the five reviewers (got ${list(have)})`);
  for (const d of DIMENSIONS) {
    const rel = `${R.dir}/${R.file(d)}`;
    const { fm, body, error } = frontmatter(rel);
    if (!check(fm, `${rel} has frontmatter${error ? ` (${error})` : ''}`)) continue;
    check(fm.name === `sws-${d}-reviewer`, `${rel}: name is sws-${d}-reviewer (got ${JSON.stringify(fm.name)})`);
    check(R.readOnly(fm), `${rel}: read-only, ${R.says}`);
    const back = String(fm.description ?? '').replace('with the plugin root, the project root,', 'with the project root,');
    check(back === claudeReviewer(d).description, `${rel}: description is ${CLAUDE}/agents/${d}-reviewer.md's, plus the plugin root it is handed`);
    for (const target of [`adapters/claude/agents/${d}-reviewer.md`, `adapters/${tool}/vocabulary.md`]) {
      check((body ?? '').includes(target) && isFile(target), `${rel}: points at ${target}, which exists`);
    }
  }
}

// ---------------------------------------------------------------- vocabulary

scenario('vocabulary: every Claude Code term in the shared steps is translated');

// Each Claude Code term the steps in adapters/claude/ use, and the words a
// vocabulary file must carry for it. A term listed here that the steps no
// longer use is reported, so the list stays true.
const TERMS = [
  { name: 'the plugin root variable', find: /\$\{CLAUDE_PLUGIN_ROOT\}/, says: '${CLAUDE_PLUGIN_ROOT}' },
  { name: 'portable skills by qualified name', find: /\bsws:(?:sws|role)-[a-z-]+/, says: 'sws:<skill>' },
  { name: 'entry points', find: /\/sws:(?:new-site|retrofit|review|fix|ship)\b/, says: '/sws:<job>' },
  { name: 'reviewers by name', find: /\bsws:[a-z]+-reviewer\b/, says: 'sws:<dimension>-reviewer' },
  { name: 'asking the person', find: /\bAskUserQuestion\b/, says: 'AskUserQuestion' },
  { name: 'no person to ask', find: /\bheadless\b/, says: 'headless' },
  { name: 'pre-approved commands', find: /allowed-tools|approved in advance|pre-approved/, says: 'allowed-tools' },
  { name: 'user-only jobs', find: /disable-model-invocation/, says: 'disable-model-invocation' },
  { name: 'dispatching subagents', find: /Agent calls?|run_in_background|completion notification/, says: 'run_in_background' },
  { name: 'a reviewer\'s tools', find: /Read, Grep(?:,| and) Glob/, says: 'Read, Grep, Glob' },
  { name: 'preloaded skills', find: /\bpreloaded\b/, says: 'preloaded' },
  { name: 'the standards the plugin ships', find: /the copy this plugin ships/, says: 'The copy this plugin ships' },
];
// Claude Code's own tool names. One of these in a shared step is a term no
// vocabulary has heard of: add it to TERMS and to all four files.
const CLAUDE_TOOLS = /\b(?:SendMessage|TaskOutput|TaskStop|ToolSearch|TodoWrite|EnterPlanMode|ExitPlanMode|NotebookEdit|WebFetch|WebSearch|CronCreate|ScheduleWakeup|Monitor|subagent_type|\$ARGUMENTS|CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_DATA)\b/g;

const shared = [...walkFiles(`${CLAUDE}/skills`), ...walkFiles(`${CLAUDE}/agents`)].filter((f) => f.endsWith('.md'));
const sharedText = shared.map((f) => text(f) ?? '').join('\n');
for (const t of TERMS) check(t.find.test(sharedText), `${t.name}: still used in ${CLAUDE}/skills or agents (else drop it from TERMS)`);
{
  const stray = [...new Set([...sharedText.matchAll(CLAUDE_TOOLS)].map((m) => m[0]))];
  check(!stray.length, `the shared steps use no Claude Code term outside TERMS (found ${list(stray)}); a new one needs a line in every vocabulary.md`);
}
for (const tool of Object.keys(TOOLS)) {
  const rel = `adapters/${tool}/vocabulary.md`;
  const v = text(rel);
  if (!check(v !== null, `${rel} exists`)) continue;
  const missing = TERMS.filter((t) => !v.toLowerCase().includes(t.says.toLowerCase())).map((t) => t.says);
  check(!missing.length, `${rel}: says what each Claude Code term means in ${TOOLS[tool].label} (missing: ${list(missing)})`);
  check(v.includes(TOOLS[tool].manifest), `${rel}: defines the plugin root by ${TOOLS[tool].manifest}`);
  check(/^## As a reviewer$/m.test(v), `${rel}: has the "As a reviewer" section the reviewers are sent to`);
}

// ---------------------------------------------------------------- hooks

scenario('hooks: configuration');

const SCRIPT_IN = (dialect) => new RegExp(`^node (?:\\./|"\\$\\{PLUGIN_ROOT\\}/|"\\$env:PLUGIN_ROOT/)adapters/claude/hooks/(${HOOK_SCRIPTS.map((s) => s.replace('.', '\\.')).join('|')})"? --dialect=${dialect}$`);
const MAX_TIMEOUT = 30;
const hookRuns = []; // [tool, script, event]

{
  // Cursor: version 1, camelCase events, one command per entry.
  const rel = TOOLS.cursor.hooks;
  const h = json(rel).value;
  if (check(h, `${rel} parses`)) {
    check(h.version === 1 && same(Object.keys(h).sort(), ['hooks', 'version']), `${rel}: version 1 and hooks, nothing else`);
    const events = Object.keys(h.hooks ?? {});
    check(events.every((e) => ['sessionStart', 'postToolUse'].includes(e)), `${rel}: events limited to sessionStart and postToolUse, which cannot block (got ${list(events)})`);
    for (const e of events) for (const [i, x] of (h.hooks[e] ?? []).entries()) {
      const where = `${rel} ${e}[${i}]`;
      const m = SCRIPT_IN('cursor').exec(String(x.command ?? ''));
      check(m, `${where}: runs a shared hook script with --dialect=cursor, from the plugin root (got ${JSON.stringify(x.command)})`);
      check(!('failClosed' in x) && !('type' in x && x.type !== 'command'), `${where}: a command hook, never failClosed`);
      check(Number.isFinite(x.timeout) && x.timeout > 0 && x.timeout <= MAX_TIMEOUT, `${where}: an explicit timeout of at most ${MAX_TIMEOUT} seconds`);
      if (m) hookRuns.push(['cursor', m[1], e]);
    }
  }
}
{
  // Codex: Claude-shaped, command strings, the plugin root from $PLUGIN_ROOT.
  const rel = TOOLS.codex.hooks;
  const h = json(rel).value;
  if (check(h, `${rel} parses`)) {
    const events = Object.keys(h.hooks ?? {});
    check(events.every((e) => ['SessionStart', 'PostToolUse'].includes(e)), `${rel}: events limited to SessionStart and PostToolUse, which cannot block (got ${list(events)})`);
    for (const e of events) for (const [gi, g] of (h.hooks[e] ?? []).entries()) for (const [hi, x] of (g.hooks ?? []).entries()) {
      const where = `${rel} ${e}[${gi}].hooks[${hi}]`;
      const m = SCRIPT_IN('codex').exec(String(x.command ?? ''));
      check(x.type === 'command' && m, `${where}: a command running a shared hook script with --dialect=codex (got ${JSON.stringify(x.command)})`);
      check(!x.async, `${where}: synchronous, so its note arrives with the tool call it is about`);
      check(Number.isFinite(x.timeout) && x.timeout > 0 && x.timeout <= MAX_TIMEOUT, `${where}: an explicit timeout of at most ${MAX_TIMEOUT} seconds; the default is 600`);
      if (m) hookRuns.push(['codex', m[1], e]);
    }
  }
}
{
  // Antigravity: named groups at the plugin root. PostToolUse there cannot
  // add context, so the session note is the only hook.
  const rel = TOOLS.antigravity.hooks;
  const h = json(rel).value;
  if (check(h, `${rel} parses`)) {
    const groups = Object.entries(h);
    check(same(groups.map(([k]) => k), ['sws-session-note']), `${rel}: one named group, sws-session-note (got ${list(groups.map(([k]) => k))})`);
    for (const [g, body] of groups) {
      const events = Object.keys(body ?? {}).filter((k) => k !== 'enabled');
      check(same(events, ['SessionStart']), `${rel} ${g}: SessionStart only; Antigravity's PostToolUse cannot add context and its PreToolUse and Stop can block (got ${list(events)})`);
      for (const [i, x] of (body.SessionStart ?? []).entries()) {
        const m = SCRIPT_IN('antigravity').exec(String(x.command ?? ''));
        check(x.type === 'command' && m, `${rel} ${g}.SessionStart[${i}]: runs a shared hook script with --dialect=antigravity, from the plugin root`);
        check(Number.isFinite(x.timeout) && x.timeout <= MAX_TIMEOUT, `${rel} ${g}.SessionStart[${i}]: an explicit timeout of at most ${MAX_TIMEOUT} seconds`);
        if (m) hookRuns.push(['antigravity', m[1], 'SessionStart']);
      }
    }
  }
}
{
  // Copilot: version 1, camelCase events, bash and powershell forms.
  const rel = TOOLS.copilot.hooks;
  const h = json(rel).value;
  if (check(h, `${rel} parses`)) {
    check(h.version === 1, `${rel}: version 1`);
    const events = Object.keys(h.hooks ?? {});
    check(events.every((e) => ['sessionStart', 'postToolUse'].includes(e)), `${rel}: events limited to sessionStart and postToolUse, which cannot block (got ${list(events)})`);
    for (const e of events) for (const [i, x] of (h.hooks[e] ?? []).entries()) {
      const where = `${rel} ${e}[${i}]`;
      const mb = SCRIPT_IN('copilot').exec(String(x.bash ?? ''));
      const mp = SCRIPT_IN('copilot').exec(String(x.powershell ?? ''));
      check(x.type === 'command' && mb && mp && mb[1] === mp[1], `${where}: bash and powershell forms run the same shared hook script with --dialect=copilot`);
      check(Number.isFinite(x.timeoutSec) && x.timeoutSec > 0 && x.timeoutSec <= MAX_TIMEOUT, `${where}: an explicit timeoutSec of at most ${MAX_TIMEOUT}`);
      if (mb) hookRuns.push(['copilot', mb[1], e]);
    }
  }
}
{
  const lib = text(`${CLAUDE}/hooks/lib.mjs`) ?? '';
  const declared = /export const DIALECTS = \[([^\]]*)\]/.exec(lib)?.[1] ?? '';
  for (const tool of Object.keys(TOOLS)) check(declared.includes(`'${tool}'`), `${CLAUDE}/hooks/lib.mjs knows the ${tool} dialect`);
  const ss = text(`${CLAUDE}/hooks/session-start.mjs`) ?? '';
  for (const [tool, T] of Object.entries(TOOLS)) {
    const line = new RegExp(`^\\s*${tool}: \\(j\\) => \`([^\`]*)\``, 'm').exec(ss)?.[1];
    const shown = line ? line.replace('${j}', 'review') : null;
    check(shown === T.shown('review'), `session-start.mjs names ${T.label}'s entry points the way ${T.label} shows them, ${T.shown('<job>')} (got ${JSON.stringify(line ?? null)})`);
  }
}

// ---------------------------------------------------------------- hooks, run

scenario('hooks: run in every dialect');

const scratch = [];
const tmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); scratch.push(d); return d; };
function layout(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}
const hookTmp = tmp('sws-adapters-tmp-');
const emptyPlugin = tmp('sws-adapters-root-');
const baseEnv = Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => !/^(CLAUDE|MCP_|CURSOR_|CODEX_|COPILOT_|PLUGIN_)/.test(k) && k !== 'SWS_HARNESS_HOOKS'));
Object.assign(baseEnv, { CLAUDE_PLUGIN_ROOT: emptyPlugin, TMPDIR: hookTmp, TMP: hookTmp, TEMP: hookTmp });
const footer = text('standards/fragments/global-footer.yml') ?? 'version: 1\n';
const proj = layout(tmp('sws-adapters-proj-'), {
  'package.json': '{"name":"scratch","private":true}\n',
  '.sws/manifest.yml': 'recipe: astro-static\nsite:\n  name: Scratch\n',
  '.sws/standards/fragments/global-footer.yml': footer,
  'AGENTS.md': '<!-- BEGIN:sws-agent-contract -->\nContract.\n<!-- END:sws-agent-contract -->\n',
  'src/components/GlobalFooter.astro': '<footer></footer>\n',
});
const plain = layout(tmp('sws-adapters-plain-'), { 'package.json': '{}\n', 'src/components/GlobalFooter.astro': '<footer></footer>\n' });

// What each runner puts on stdin, from its own documentation.
function stdin(tool, script, cwd, { failed = false } = {}) {
  const id = randomUUID();
  const footerFile = join(cwd, 'src/components/GlobalFooter.astro');
  const build = 'npm run build';
  if (tool === 'cursor') {
    const common = { conversation_id: id, hook_event_name: script === 'session-start.mjs' ? 'sessionStart' : 'postToolUse', workspace_roots: [cwd] };
    if (script === 'session-start.mjs') return { ...common, session_id: id, is_background_agent: false, composer_mode: 'agent' };
    if (script === 'post-build.mjs') return { ...common, cwd, tool_name: 'Shell', tool_input: { command: build }, tool_output: JSON.stringify({ exitCode: failed ? 1 : 0, stdout: 'built' }) };
    return { ...common, cwd, tool_name: 'Write', tool_input: { file_path: footerFile, contents: '<footer></footer>' }, tool_output: '{}' };
  }
  if (tool === 'codex') {
    const common = { session_id: id, cwd, transcript_path: join(cwd, 't.jsonl'), model: 'm' };
    if (script === 'session-start.mjs') return { ...common, hook_event_name: 'SessionStart', source: 'startup' };
    if (script === 'post-build.mjs') return { ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: id, tool_input: { command: ['bash', '-lc', build] }, tool_response: `Exit code: ${failed ? 1 : 0}\nOutput:\nbuilt` };
    return { ...common, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_use_id: id, tool_input: { command: '*** Begin Patch\n*** Update File: src/components/GlobalFooter.astro\n@@\n-<footer>\n+<footer >\n*** End Patch' } };
  }
  if (tool === 'antigravity') {
    return { conversationId: id, workspacePaths: [cwd], hookEventName: 'SessionStart', cwd, modelName: 'm' };
  }
  // copilot, camelCase events
  const common = { sessionId: id, timestamp: Date.now(), cwd };
  if (script === 'session-start.mjs') return { ...common, source: 'new', initialPrompt: '' };
  if (script === 'post-build.mjs') return { ...common, toolName: 'bash', toolArgs: { command: build }, toolResult: { resultType: failed ? 'failure' : 'success', textResultForLlm: 'built' } };
  return { ...common, toolName: 'edit', toolArgs: { path: footerFile, old_str: '<footer>', new_str: '<footer >' }, toolResult: { resultType: 'success', textResultForLlm: 'ok' } };
}

function runHook(script, dialect, cwd, input, env = {}) {
  return new Promise((done) => {
    const t0 = Date.now();
    let out = '';
    // Antigravity and Cursor run plugin hooks from the plugin root; the others
    // from the session's directory. An empty plugin root keeps the
    // development CLI out of reach, as in an installed copy.
    const child = spawn(process.execPath, [at(`${CLAUDE}/hooks/${script}`), `--dialect=${dialect}`],
      { cwd: ['cursor', 'antigravity'].includes(dialect) ? emptyPlugin : cwd, env: { ...baseEnv, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const killer = setTimeout(() => child.kill('SIGKILL'), 45000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => {});
    child.on('close', (code, signal) => { clearTimeout(killer); done({ code, signal, out, ms: Date.now() - t0 }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input === null ? '' : JSON.stringify(input));
  });
}

// The context a runner would read, or why the output is wrong for it.
function read(dialect, out) {
  const silent = dialect === 'antigravity' ? '{}' : '';
  if (out === silent) return { said: '' };
  let j;
  try { j = JSON.parse(out); } catch { return { wrong: `not one JSON object: ${JSON.stringify(out.slice(0, 60))}` }; }
  const keys = Object.keys(j ?? {});
  if (dialect === 'cursor') return same(keys, ['additional_context']) ? { said: j.additional_context } : { wrong: `keys ${keys}` };
  if (dialect === 'copilot') return same(keys, ['additionalContext']) ? { said: j.additionalContext } : { wrong: `keys ${keys}` };
  if (dialect === 'antigravity') {
    const steps = j.injectSteps;
    return same(keys, ['injectSteps']) && Array.isArray(steps) && steps.length === 1 && same(Object.keys(steps[0]), ['systemMessage'])
      ? { said: steps[0].systemMessage?.systemMessage } : { wrong: `shape ${out.slice(0, 80)}` };
  }
  const o = j.hookSpecificOutput;
  return same(keys, ['hookSpecificOutput']) && o && same(Object.keys(o).sort(), ['additionalContext', 'hookEventName'])
    ? { said: o.additionalContext } : { wrong: `keys ${keys}` };
}

const cases = [];
for (const [tool, script, event] of hookRuns) {
  const T = TOOLS[tool];
  const speak = { 'session-start.mjs': 'Stanford Web Services project', 'post-build.mjs': 'Build finished', 'post-edit.mjs': 'page furniture' }[script];
  cases.push([tool, script, `${event}: speaks in a project`, proj, stdin(tool, script, proj), {}, speak]);
  cases.push([tool, script, `${event}: silent outside a project`, plain, stdin(tool, script, plain), {}, '']);
  cases.push([tool, script, `${event}: silent on empty stdin`, plain, null, {}, '']);
  cases.push([tool, script, `${event}: silent with SWS_HARNESS_HOOKS=off`, proj, stdin(tool, script, proj), { SWS_HARNESS_HOOKS: 'off' }, '']);
  if (script === 'post-build.mjs') cases.push([tool, script, `${event}: silent after a failed build`, proj, stdin(tool, script, proj, { failed: true }), {}, '']);
  if (script === 'session-start.mjs') cases.push([tool, script, `${event}: names ${T.label}'s entry points`, proj, stdin(tool, script, proj), {}, T.shown('new-site')]);
}
cases.push(['codex', 'session-start.mjs', 'an unknown dialect prints nothing', proj, stdin('codex', 'session-start.mjs', proj), {}, '', 'nope']);

const results = await Promise.all(cases.map(([tool, script, , cwd, input, env, , dialect]) => runHook(script, dialect ?? tool, cwd, input, env)));
for (const [i, [tool, script, name, , , , want, dialect]] of cases.entries()) {
  const r = results[i];
  const d = dialect ?? tool;
  const got = r.code === 0 && !r.signal ? (d === 'nope' ? (r.out === '' ? { said: '' } : { wrong: 'printed' }) : read(d, r.out)) : { wrong: `exit ${r.code} ${r.signal ?? ''}` };
  const ok = !got.wrong && (want === '' ? got.said === '' : String(got.said).includes(want)) && r.ms < MAX_TIMEOUT * 1000;
  check(ok, `${tool} ${script}, ${name}: exit 0, ${want === '' ? 'nothing to read' : `the runner's shape, saying "${want}"`} (${got.wrong ?? (got.said ? `${String(got.said).slice(0, 50).replace(/\n/g, ' ')}...` : 'silent')}, ${r.ms} ms)`);
}

// ---------------------------------------------------------------- knowledge

scenario('the adapters hold no knowledge');

const adapterFiles = [...Object.keys(TOOLS).flatMap((t) => walkFiles(`adapters/${t}`)), ...Object.values(TOOLS).map((T) => T.manifest), 'hooks.json', '.cursor-plugin/marketplace.json', '.agents/plugins/marketplace.json'].filter(isFile).sort();
const BUDGETS = [
  [/vocabulary\.md$/, 6500, 'a vocabulary'],
  [/\/skills\/[^/]+\/SKILL\.md$/, 1500, 'an entry point'],
  [/\/skills\/[^/]+\/agents\/openai\.yaml$/, 400, 'a skill policy'],
  [/\/agents\/[^/]+\.md$/, 1600, 'a reviewer'],
  [/hooks\.json$/, 2000, 'a hook configuration'],
  [/(?:plugin|marketplace)\.json$/, 2000, 'a manifest'],
];
for (const rel of adapterFiles) {
  const size = statSync(at(rel)).size;
  const b = BUDGETS.find(([re]) => re.test(rel));
  check(b && size <= b[1], b ? `${rel}: ${size} bytes, within the ${b[1]} byte budget for ${b[2]}` : `${rel}: no budget covers this file; adapter directories hold wiring only`);
}
{
  const ADDRESS = /[\w.%+-]+@(?:[\w-]+\.)*stanford\.edu\b/gi;
  const URL = /(?:https?:\/\/|\bwww\.)(?:[\w-]+\.)*stanford\.edu[^\s)`'"<>]*|\b(?:[\w-]+\.)+stanford\.edu\/[^\s)`'"<>]*/gi;
  const found = adapterFiles.flatMap((rel) => [...(text(rel) ?? '').matchAll(ADDRESS), ...(text(rel) ?? '').matchAll(URL)].map((m) => `${rel}: ${m[0]}`));
  check(!found.length, `no stanford.edu address or URL in an adapter file; those live in standards/ (found: ${list(found)})`);
  let doc = null;
  try { doc = YAML.parse(footer); } catch { /* below */ }
  const links = [...(doc?.resource_links ?? []), ...(doc?.policy_links ?? [])];
  const labels = links.map((l) => String(l.label ?? '')).filter((l) => /[\s&-]/.test(l));
  const hits = adapterFiles.flatMap((rel) => labels.filter((l) => (text(rel) ?? '').toLowerCase().includes(l.toLowerCase())).map((l) => `${rel}: "${l}"`));
  check(links.length >= 10 && !hits.length, `no Global Footer label from standards/fragments/global-footer.yml in an adapter file (found: ${list(hits)})`);
}
{
  const r = (cmd) => text(cmd) ?? '';
  const validate = pkg.scripts?.validate ?? '';
  check(validate.includes('node scripts/validate-adapters.mjs') && /run:\s*node scripts\/validate-adapters\.mjs/.test(r('.github/workflows/advisory.yml')),
    'this gate runs in npm run validate and as its own step in advisory.yml');
  const files = pkg.files ?? [];
  const leaked = files.filter((f) => /^(?:adapters|\.(?:codex|cursor|antigravity)-plugin|\.plugin|\.agents|hooks\.json)/.test(f));
  check(!leaked.length, `no adapter file is in the npm tarball's files list (found ${list(leaked)})`);
}

scenario('README');
{
  const readme = text('README.md') ?? '';
  const lines = {
    codex: 'codex plugin add sws@su-sws',
    cursor: '/add-plugin',
    antigravity: 'agy plugin install https://github.com/SU-SWS/synthetic-web-team',
    copilot: 'copilot plugin install sws@su-sws',
  };
  for (const [tool, line] of Object.entries(lines)) check(readme.includes(line), `README.md carries the ${TOOLS[tool].label} install line, \`${line}\``);
}

for (const d of scratch) rmSync(d, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
