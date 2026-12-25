#!/usr/bin/env node
// The Claude Code plugin: wiring over the portable core, and nothing more.
//
// `claude plugin validate` reads the manifests and the component files, and it
// passes every one of the ways this adapter can actually go wrong:
//
//   - an agent file the manifest does not list silently does not load, and a
//     plugin agent's permissionMode, hooks, mcpServers and initialPrompt are
//     silently ignored
//   - a hook that exits 2, prints anything but one JSON object, or waits out
//     the 600 second default changes what the model reads, or holds the session,
//     and the repository's own `sws check` does not read plugin hook files
//   - a version in plugin.json that a release did not move keeps every user on
//     the old copy, however many releases follow
//   - a second MCP entry that differs from the wizard's by one argument starts
//     two servers under two sets of tool names
//   - policy restated in an adapter file is a second copy that drifts from the
//     standards it was copied from
//   - a directory named `evals` anywhere under the repository root is picked up
//     as eval cases, and an eval case that pins nothing runs three times on two
//     arms on the session's default model
//
// So each of those is asserted here, and the hook scripts are run the way
// Claude Code runs them, in scratch projects, where the cases that must stay
// silent matter as much as the ones that must speak.
//
// Needs no network and no claude binary. When one is on PATH, its own
// `plugin validate` runs too, and must say exactly what it says today.

import {
  existsSync, readFileSync, readdirSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { SERVER_NAME, SERVER } from '../packages/wizard/src/emit.mjs';

const ROOT = process.cwd();
const ADAPTER = 'adapters/claude';
const AGENTS_DIR = `${ADAPTER}/agents`;
const ENTRY_DIR = `${ADAPTER}/skills`;
const HOOKS_DIR = `${ADAPTER}/hooks`;
const EVALS_DIR = `${ADAPTER}/evals`;
const PORTABLE_DIR = 'skills';
const MANIFEST = '.claude-plugin/plugin.json';
const MARKETPLACE = '.claude-plugin/marketplace.json';
const PLUGIN_NAME = 'sws';

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) { passes++; console.log(`OK     ${msg}`); }
  else { console.log(`::error::${msg}`); console.log(`FAIL   ${msg}`); failures++; }
  return Boolean(cond);
};
const scenario = (name) => console.log(`\n${name}`);
const note = (msg) => console.log(`NOTE   ${msg}`);

const at = (rel) => join(ROOT, rel);
const slash = (p) => p.split(sep).join('/');
const isDir = (rel) => { try { return statSync(at(rel)).isDirectory(); } catch { return false; } };
const isFile = (rel) => { try { return statSync(at(rel)).isFile(); } catch { return false; } };
const text = (rel) => { try { return readFileSync(at(rel), 'utf8'); } catch { return null; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Key order aside: a manifest entry someone reordered is still the same entry.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v));
const list = (xs) => (xs.length ? xs.join(', ') : 'none');

function json(rel) {
  const t = text(rel);
  if (t === null) return { error: 'missing' };
  try { return { value: JSON.parse(t) }; } catch (e) { return { error: e.message }; }
}

// Frontmatter as Claude Code reads it: YAML between the first two --- lines.
function frontmatter(rel) {
  const t = text(rel);
  if (t === null) return { error: 'missing' };
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { error: 'no YAML frontmatter' };
  try {
    const fm = YAML.parse(m[1]);
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return { error: 'frontmatter is not a mapping' };
    return { fm, body: m[2] };
  } catch (e) {
    return { error: `frontmatter does not parse: ${e.message.split('\n')[0]}` };
  }
}

// `Read, Grep, Glob` or a YAML list: both spellings mean the same thing.
const names = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : [])
  .map((s) => s.trim()).filter(Boolean);

const filesIn = (rel, test = () => true) => (isDir(rel) ? readdirSync(at(rel)).filter((f) => isFile(`${rel}/${f}`) && test(f)).sort() : []);
const dirsIn = (rel) => (isDir(rel) ? readdirSync(at(rel)).filter((d) => isDir(`${rel}/${d}`)).sort() : []);

const pkg = json('package.json').value ?? {};
const portable = dirsIn(PORTABLE_DIR).filter((d) => isFile(`${PORTABLE_DIR}/${d}/SKILL.md`));
const entries = dirsIn(ENTRY_DIR);
const agentFiles = filesIn(AGENTS_DIR, (f) => f.endsWith('.md'));
const agentNames = agentFiles.map((f) => f.replace(/\.md$/, ''));

// ---------------------------------------------------------------- manifests

scenario('manifests');

const pm = json(MANIFEST);
const mk = json(MARKETPLACE);
check(pm.value, `${MANIFEST} exists and parses${pm.error ? ` (${pm.error})` : ''}`);
check(mk.value, `${MARKETPLACE} exists and parses${mk.error ? ` (${mk.error})` : ''}`);
const manifest = pm.value ?? {};
const market = mk.value ?? {};

check(manifest.name === PLUGIN_NAME,
  `plugin.json name is "${PLUGIN_NAME}", the prefix every adapter file writes as /${PLUGIN_NAME}:<name> (got ${JSON.stringify(manifest.name)})`);
check(typeof manifest.version === 'string' && manifest.version === pkg.version,
  `plugin.json version equals package.json version (${manifest.version} vs ${pkg.version}); scripts/set-version.mjs moves both, and a version that does not move keeps users on the old copy`);

const listed = Array.isArray(market.plugins) ? market.plugins : [];
const entry = listed.find((p) => p?.name === PLUGIN_NAME);
check(listed.length === 1 && entry,
  `marketplace.json lists exactly one plugin, "${PLUGIN_NAME}" (got ${list(listed.map((p) => JSON.stringify(p?.name)))})`);
check(entry?.source === './', `the marketplace entry's source is "./", the repository root (got ${JSON.stringify(entry?.source)})`);
check(entry && !('version' in entry),
  `the marketplace entry sets no version: plugin.json carries it, and a second copy can disagree (got ${JSON.stringify(entry?.version)})`);

check(canon(manifest.mcpServers?.[SERVER_NAME]) === canon(SERVER),
  `plugin.json mcpServers.${SERVER_NAME} is the entry the wizard writes, ${SERVER.command} ${SERVER.args.join(' ')}, so Claude Code connects one server, not two (got ${JSON.stringify(manifest.mcpServers?.[SERVER_NAME])})`);

// Component paths are relative to the plugin root and may not leave it.
const COMPONENT_KEYS = ['skills', 'agents', 'commands', 'hooks', 'outputStyles', 'mcpServers', 'lspServers', 'monitors'];
const componentPaths = COMPONENT_KEYS.flatMap((k) => [manifest[k]].flat().filter((v) => typeof v === 'string').map((v) => [k, v]));
const badPaths = componentPaths.filter(([, v]) => !v.startsWith('./') || v.split(/[\\/]/).includes('..') || !existsSync(at(v)));
check(componentPaths.length && !badPaths.length,
  `every component path in plugin.json starts with "./", has no "..", and exists (${badPaths.length ? `bad: ${badPaths.map(([k, v]) => `${k} ${v}`).join(', ')}` : `${componentPaths.length} paths`})`);
check(same(manifest.skills, [`./${ENTRY_DIR}`]),
  `plugin.json skills adds ./${ENTRY_DIR} to the default skills/ scan, and nothing else (got ${JSON.stringify(manifest.skills)})`);
check(manifest.hooks === `./${HOOKS_DIR}/hooks.json`,
  `plugin.json hooks is ./${HOOKS_DIR}/hooks.json, the file checked below (got ${JSON.stringify(manifest.hooks)})`);

const evalsKey = manifest.experimental?.evals;
check(typeof evalsKey === 'string' && evalsKey.replace(/^\.\//, '').replace(/\/$/, '') === EVALS_DIR && !evalsKey.split('/').includes('..'),
  `plugin.json experimental.evals is ${EVALS_DIR}, which confines eval discovery to it (got ${JSON.stringify(evalsKey)})`);

// Default locations load in addition to what the manifest names, and nothing
// here reads them.
const defaults = ['hooks/hooks.json', '.mcp.json', 'commands', 'agents', 'monitors/monitors.json'].filter((p) => existsSync(at(p)));
check(!defaults.length,
  `no component in a default location at the repository root, where it would load unchecked (found ${list(defaults)})`);

// The version lockstep, end to end: the script moves plugin.json, and the
// release commits it.
{
  const r = spawnSync(process.execPath, ['scripts/set-version.mjs', '--set', '99.0.0', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
  check(r.status === 0 && new RegExp(`${MANIFEST.replace(/[.]/g, '\\.')}: \\S+ → 99\\.0\\.0`).test(r.stdout),
    `scripts/set-version.mjs moves ${MANIFEST} with the packages (dry run exit ${r.status}${r.status === 0 ? '' : `: ${(r.stderr || '').trim()}`})`);
  const release = text('.github/workflows/release.yml') ?? '';
  const add = release.split('\n').find((l) => /^\s*git add\s/.test(l)) ?? '';
  check(add.split(/\s+/).includes(MANIFEST),
    `release.yml stages ${MANIFEST} in the version commit, or the tag points at the old version (git add line: ${add.trim() || 'none'})`);
}

// ---------------------------------------------------------------- agents

scenario('agents');

const AGENT_KEYS = ['name', 'description', 'tools', 'skills', 'model', 'effort', 'maxTurns', 'color'];
const IGNORED_IN_PLUGINS = ['permissionMode', 'hooks', 'mcpServers', 'initialPrompt'];
const READ_ONLY = ['Read', 'Grep', 'Glob'];

const manifestAgents = (Array.isArray(manifest.agents) ? manifest.agents : []).map((p) => String(p).replace(/^\.\//, '')).sort();
const expectAgents = agentFiles.map((f) => `${AGENTS_DIR}/${f}`);
check(agentFiles.length && same(manifestAgents, expectAgents),
  `plugin.json agents lists exactly the ${agentFiles.length} files in ${AGENTS_DIR}, since an unlisted file does not load (not listed: ${list(expectAgents.filter((p) => !manifestAgents.includes(p)))}; listed, no file: ${list(manifestAgents.filter((p) => !expectAgents.includes(p)))})`);

// A preloaded skill resolves to a portable skill or an entry skill. The
// qualified form is required: the bare one resolves to a person's own copy in
// ~/.claude/skills when one exists.
const skillDir = (n) => [`${PORTABLE_DIR}/${n}`, `${ENTRY_DIR}/${n}`].find((d) => isFile(`${d}/SKILL.md`));
const userOnly = new Set(entries.filter((d) => frontmatter(`${ENTRY_DIR}/${d}/SKILL.md`).fm?.['disable-model-invocation'] === true));

const agentFm = new Map();
for (const f of agentFiles) {
  const rel = `${AGENTS_DIR}/${f}`;
  const want = f.replace(/\.md$/, '');
  const { fm, error } = frontmatter(rel);
  if (!check(fm, `${rel}: frontmatter parses${error ? ` (${error})` : ''}`)) continue;
  agentFm.set(want, fm);
  check(fm.name === want, `${rel}: name matches the file name, ${want} (got ${JSON.stringify(fm.name)})`);
  const keys = Object.keys(fm);
  const ignored = keys.filter((k) => IGNORED_IN_PLUGINS.includes(k));
  const unknown = keys.filter((k) => !AGENT_KEYS.includes(k) && !IGNORED_IN_PLUGINS.includes(k));
  check(!ignored.length, `${rel}: sets none of ${IGNORED_IN_PLUGINS.join(', ')}, which a plugin agent silently ignores (found ${list(ignored)})`);
  check(!unknown.length, `${rel}: frontmatter keys come from [${AGENT_KEYS.join(', ')}] (unknown: ${list(unknown)})`);
  const tools = names(fm.tools);
  check(tools.length && tools.every((t) => READ_ONLY.includes(t)),
    `${rel}: tools is a non-empty subset of ${READ_ONLY.join(', ')}, because a reviewer changes nothing (got ${JSON.stringify(fm.tools ?? null)})`);
  const skills = Array.isArray(fm.skills) ? fm.skills.map(String) : names(fm.skills);
  const bad = skills.filter((s) => {
    const m = /^sws:([a-z0-9][a-z0-9-]*)$/.exec(s);
    return !m || !skillDir(m[1]) || userOnly.has(m[1]);
  });
  check(!bad.length,
    `${rel}: every skills entry is sws:<name> and names a skill under ${PORTABLE_DIR}/ or ${ENTRY_DIR}/ that can be preloaded (bad: ${list(bad)})`);
}

// Every criterion id, and every check module's crash id, belongs to exactly
// one reviewer: the longest prefix on a "- Yours:" line wins. A new recipe
// with a new prefix that nobody claims would go unreviewed without a word.
{
  const ticks = (line) => [...String(line ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const yours = {};
  const notYours = {};
  for (const f of agentFiles) {
    const t = text(`${AGENTS_DIR}/${f}`) ?? '';
    const n = f.replace(/\.md$/, '');
    yours[n] = ticks(/^- Yours: (.*)$/m.exec(t)?.[1]);
    notYours[n] = ticks(/^- Not yours: (.*)$/m.exec(t)?.[1]);
  }
  const owners = (id) => {
    let best = 0;
    let who = [];
    for (const [n, prefixes] of Object.entries(yours)) {
      for (const p of prefixes) {
        if (!(p.endsWith('.') ? id.startsWith(p) : id === p)) continue;
        if (p.length > best) { best = p.length; who = [n]; } else if (p.length === best) who.push(n);
      }
    }
    return who;
  };
  const ids = new Set();
  for (const r of dirsIn('standards/recipes')) {
    const t = text(`standards/recipes/${r}/acceptance.yml`);
    if (t) for (const m of t.matchAll(/^\s+- id:\s*(\S+)\s*$/gm)) ids.add(m[1]);
  }
  const modules = (/export const ALL = \{([^}]+)\}/.exec(text('packages/cli/src/checks.mjs') ?? '')?.[1] ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  for (const m of modules) ids.add(`${m}.internal-error`);
  const orphans = [...ids].sort().filter((id) => owners(id).length !== 1);
  check(ids.size && !orphans.length,
    `each of ${ids.size} criterion and check-module ids belongs to exactly one reviewer (not exactly one: ${list(orphans.map((id) => `${id} -> [${owners(id).join(' ')}]`))})`);
  const mismatched = Object.keys(yours).filter((n) => {
    const expect = Object.entries(yours).filter(([o]) => o !== n).flatMap(([, ps]) => ps)
      .filter((q) => yours[n].some((p) => p.endsWith('.') && q.startsWith(p) && q !== p)).sort();
    return !same(expect, [...notYours[n]].sort());
  });
  check(!mismatched.length,
    `each reviewer's "- Not yours:" line names exactly the other reviewers' ids under its own prefixes (wrong: ${list(mismatched)})`);
}

// ---------------------------------------------------------------- entry skills

scenario('entry skills');

const SKILL_KEYS = [
  'name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'allowed-tools', 'disallowed-tools',
  'disable-model-invocation', 'user-invocable', 'model', 'effort', 'context', 'agent', 'background', 'paths',
  'shell', 'license', 'compatibility', 'metadata',
];
// The one entry point that takes outward steps. The person starts it.
const USER_ONLY = 'ship';

// What an entry skill may run without asking: the read-only sws commands, and
// the wizard only as a dry run. Anything that writes, pushes or installs asks.
function writes(rule) {
  const m = /^([A-Za-z]+)(?:\((.*)\))?$/.exec(rule.trim());
  if (!m) return 'not a tool rule';
  const [, tool, inner] = m;
  if (READ_ONLY.includes(tool)) return null;
  if (tool !== 'Bash') return `${tool} is not read-only`;
  if (inner === undefined || /^\s*\*/.test(inner)) return 'Bash with no fixed command';
  if (/(^|[\s/"'])(git|gh|netlify|vercel|rm|curl|wget)(\s|$)/.test(inner)) return 'git, gh, a host CLI, rm or a download';
  if (/\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci|uninstall|remove|publish|link)\b/.test(inner)) return 'a package install';
  const wizard = /wizard\.mjs|@su-sws\/synthetic-web-team(@\S+)?\s+(install|init|add)\b/.test(inner);
  if (wizard && !/\s--dry-run(\s|$)/.test(inner)) return 'the wizard without --dry-run';
  return null;
}

for (const d of entries) {
  const rel = `${ENTRY_DIR}/${d}/SKILL.md`;
  if (!check(isFile(rel), `${ENTRY_DIR}/${d}/ holds a SKILL.md`)) continue;
  const { fm, error } = frontmatter(rel);
  if (!check(fm, `${rel}: frontmatter parses${error ? ` (${error})` : ''}`)) continue;
  check(fm.name === d, `${rel}: name matches the directory, ${d} (got ${JSON.stringify(fm.name)})`);
  check(!portable.includes(d), `${rel}: the name ${d} is not also a portable skill under ${PORTABLE_DIR}/`);
  const unknown = Object.keys(fm).filter((k) => !SKILL_KEYS.includes(k));
  check(!unknown.length,
    `${rel}: frontmatter keys are Claude Code skill keys (unknown: ${list(unknown)}${unknown.includes('hooks') ? '; hooks belong in hooks.json, where they are checked' : ''})`);
  const dmi = fm['disable-model-invocation'] === true;
  check(dmi === (d === USER_ONLY),
    `${rel}: disable-model-invocation is set on ${USER_ONLY} and on no other entry skill (here ${JSON.stringify(fm['disable-model-invocation'] ?? null)})`);
  const allowed = Array.isArray(fm['allowed-tools']) ? fm['allowed-tools'].map(String)
    : typeof fm['allowed-tools'] === 'string' ? fm['allowed-tools'].split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean) : [];
  const bad = allowed.map((a) => [a, writes(a)]).filter(([, why]) => why);
  check(!bad.length,
    `${rel}: allowed-tools pre-approves nothing that writes (${bad.length ? bad.map(([a, why]) => `${a}: ${why}`).join('; ') : `${allowed.length} read-only rule(s)`})`);
}

// Every sws:<name> an adapter file mentions is a skill or an agent that exists,
// including the entry points the session-start note lists.
{
  const known = new Set([...portable, ...entries, ...agentNames]);
  const sources = [
    ...agentFiles.map((f) => `${AGENTS_DIR}/${f}`),
    ...entries.map((d) => `${ENTRY_DIR}/${d}/SKILL.md`),
    ...filesIn(HOOKS_DIR).map((f) => `${HOOKS_DIR}/${f}`),
  ];
  const dangling = [];
  for (const rel of sources) {
    for (const m of (text(rel) ?? '').matchAll(/(?<![\w:./@-])\/?sws:([a-z0-9][a-z0-9-]*)/g)) {
      if (!known.has(m[1])) dangling.push(`${rel}: ${m[0]}`);
    }
  }
  check(!dangling.length, `every sws:<name> in an agent, entry skill or hook script names a real skill or agent (dangling: ${list([...new Set(dangling)])})`);
}

// ---------------------------------------------------------------- hooks

scenario('hooks: configuration');

const EVENTS = ['SessionStart', 'PostToolUse'];
const GROUP_KEYS = ['matcher', 'hooks'];
const HANDLER_KEYS = ['type', 'command', 'args', 'timeout', 'if', 'statusMessage'];
const NEVER = ['async', 'asyncRewake', 'onFailure'];
const MAX_TIMEOUT = 30;
const SCRIPT_ARG = /^\$\{CLAUDE_PLUGIN_ROOT\}\/adapters\/claude\/hooks\/([A-Za-z0-9_-]+\.mjs)$/;

const hj = json(`${HOOKS_DIR}/hooks.json`);
check(hj.value, `${HOOKS_DIR}/hooks.json exists and parses${hj.error ? ` (${hj.error})` : ''}`);
const hookConfig = hj.value?.hooks ?? {};
check(Object.keys(hj.value ?? {}).every((k) => ['description', 'hooks'].includes(k)),
  `hooks.json has only description and hooks at the top (got ${list(Object.keys(hj.value ?? {}))})`);
const events = Object.keys(hookConfig);
check(events.length && events.every((e) => EVENTS.includes(e)),
  `hook events are limited to ${EVENTS.join(' and ')}, which cannot block (got ${list(events)})`);

// Every handler, with the event and matcher it runs under.
const handlers = [];
for (const event of events) {
  for (const [gi, group] of (Array.isArray(hookConfig[event]) ? hookConfig[event] : []).entries()) {
    const where = `${event}[${gi}]`;
    check(group && Object.keys(group).every((k) => GROUP_KEYS.includes(k)) && Array.isArray(group.hooks) && group.hooks.length,
      `${where}: a matcher group with handlers (keys ${list(Object.keys(group ?? {}))})`);
    for (const [hi, h] of (group?.hooks ?? []).entries()) handlers.push({ event, matcher: group.matcher ?? '', h: h ?? {}, where: `${where}.hooks[${hi}]` });
  }
}
check(handlers.length, `hooks.json declares handlers (${handlers.length})`);

const scripts = new Map(); // script file -> { event, matcher, h, timeout } of its first handler
for (const { event, matcher, h, where } of handlers) {
  const never = NEVER.filter((k) => k in h);
  const extra = Object.keys(h).filter((k) => !HANDLER_KEYS.includes(k) && !NEVER.includes(k));
  const script = Array.isArray(h.args) && h.args.length === 1 ? SCRIPT_ARG.exec(String(h.args[0]))?.[1] : null;
  check(h.type === 'command', `${where}: type is "command", not a prompt, agent or http handler (got ${JSON.stringify(h.type)})`);
  check(!never.length, `${where}: no ${NEVER.join(', ')} (found ${list(never)})`);
  check(!extra.length, `${where}: keys come from [${HANDLER_KEYS.join(', ')}] (unknown: ${list(extra)})`);
  check(h.command === 'node' && script,
    `${where}: exec form, command "node" and args ["\${CLAUDE_PLUGIN_ROOT}/${HOOKS_DIR}/<script>.mjs"] (got ${JSON.stringify(h.command)} ${JSON.stringify(h.args ?? null)})`);
  check(typeof h.timeout === 'number' && h.timeout > 0 && h.timeout <= MAX_TIMEOUT,
    `${where}: an explicit timeout of at most ${MAX_TIMEOUT} seconds, since the default holds a session for 600 (got ${JSON.stringify(h.timeout ?? null)})`);
  if (script && !scripts.has(script)) scripts.set(script, { event, matcher, h, timeout: h.timeout });
}

// Node built-ins and the files beside it: an installed plugin has no node_modules.
function importsOf(rel) {
  const t = text(rel) ?? '';
  return [
    ...t.matchAll(/^\s*import\s[^;]*?\sfrom\s*['"]([^'"]+)['"]/gm),
    ...t.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm),
    ...t.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
    ...t.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1]);
}
for (const script of scripts.keys()) {
  const rel = `${HOOKS_DIR}/${script}`;
  if (!check(isFile(rel), `${rel} exists`)) continue;
  const bad = [];
  const seen = new Set();
  const queue = [rel];
  while (queue.length) {
    const cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const spec of importsOf(cur)) {
      if (spec.startsWith('node:')) continue;
      const target = slash(relative(ROOT, resolve(at(dirname(cur)), spec)));
      if (spec.startsWith('.') && dirname(target) === HOOKS_DIR && isFile(target)) queue.push(target);
      else bad.push(`${cur}: ${spec}`);
    }
  }
  check(!bad.length, `${rel} imports only node: built-ins and files in ${HOOKS_DIR}/ (bad: ${list(bad)})`);
}

scenario('hooks: run the way Claude Code runs them');

const scratch = [];
const tmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); scratch.push(d); return d; };
function layout(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

// The person's own environment minus the session's: no CLAUDE* or MCP_*, no
// off switch unless a case sets it. The plugin root is an empty directory, as
// an installed copy has no node_modules, so no development CLI is found.
const hookTmp = tmp('sws-plugin-tmp-');
const emptyPlugin = tmp('sws-plugin-root-');
const baseEnv = Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => !/^(CLAUDE|MCP_)/.test(k) && k !== 'SWS_HARNESS_HOOKS'));
Object.assign(baseEnv, { CLAUDE_PLUGIN_ROOT: emptyPlugin, TMPDIR: hookTmp, TMP: hookTmp, TEMP: hookTmp });

const CLI_REL = 'node_modules/@su-sws/synthetic-web-team/packages/cli/bin/sws.mjs';
const FAKE_CLI = {
  exit2: "process.stderr.write('sws: unknown option\\n'); process.exit(2);\n",
  garbage: "process.stdout.write('Score: 12 \\u0000 {{ not json'); process.exit(0);\n",
  stop: "process.stdout.write(JSON.stringify({ continue: false, stopReason: 'x', decision: 'block' })); process.exit(1);\n",
  slow: 'setTimeout(() => {}, 120000);\n',
};
const footer = text('standards/fragments/global-footer.yml') ?? 'version: 1\n';
function project(cli) {
  const root = tmp('sws-plugin-proj-');
  layout(root, {
    'package.json': '{"name":"scratch","private":true}\n',
    '.sws/manifest.yml': 'recipe: astro-static\nsite:\n  name: Scratch\n',
    '.sws/standards/fragments/global-footer.yml': footer,
    'AGENTS.md': '<!-- BEGIN:sws-agent-contract -->\nContract.\n<!-- END:sws-agent-contract -->\n',
    'src/components/GlobalFooter.astro': '<footer><nav aria-label="global footer menu"></nav></footer>\n',
    'src/pages/index.astro': '<html lang="en"></html>\n',
    ...(cli ? { [CLI_REL]: FAKE_CLI[cli] } : {}),
  });
  return root;
}
const plain = layout(tmp('sws-plugin-plain-'), { 'package.json': '{}\n', 'sub/README.md': 'x\n', 'src/components/GlobalFooter.astro': '<footer></footer>\n' });
const nocli = project(null);
const fakes = Object.fromEntries(Object.keys(FAKE_CLI).map((k) => [k, project(k)]));

// What Claude Code puts on stdin, for the handler's event and matcher. A Bash
// handler gets the command its own "if" filter names.
function payload({ event, matcher, h }, cwd) {
  const base = { session_id: randomUUID(), transcript_path: join(cwd, 'transcript.jsonl'), cwd, hook_event_name: event };
  if (event === 'SessionStart') return { ...base, source: 'startup' };
  const tool = String(matcher).split('|')[0] || 'Bash';
  const extra = { tool_name: tool, tool_use_id: `toolu_${randomUUID().replace(/-/g, '')}`, duration_ms: 120 };
  if (tool === 'Bash') {
    const command = (/^Bash\((.*)\)$/.exec(h.if ?? '')?.[1] ?? 'npm run build').replace(/\*/g, ' ').replace(/\s+/g, ' ').trim() || 'npm run build';
    return { ...base, ...extra, tool_input: { command, description: 'Build the site' }, tool_response: { stdout: 'built', stderr: '', interrupted: false } };
  }
  const file = join(cwd, 'src/components/GlobalFooter.astro');
  return { ...base, ...extra, tool_input: { file_path: file, old_string: '<nav', new_string: '<nav ', content: '<footer></footer>' }, tool_response: { filePath: file, originalFile: '<footer></footer>\n' } };
}

function runHook(script, cwd, stdin, env = {}) {
  return new Promise((done) => {
    const t0 = Date.now();
    let out = '';
    const child = spawn(process.execPath, [at(`${HOOKS_DIR}/${script}`)], { cwd, env: { ...baseEnv, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const killer = setTimeout(() => child.kill('SIGKILL'), 45000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => {});
    child.on('close', (code, signal) => { clearTimeout(killer); done({ code, signal, out, ms: Date.now() - t0 }); });
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

// null when stdout is acceptable, else what is wrong with it.
function verdict(r, event, want) {
  if (r.code !== 0 || r.signal) return `exit ${r.code}${r.signal ? ` ${r.signal}` : ''}`;
  if (r.out === '') return want === 'speaks' ? 'silent where it should speak' : null;
  if (want === 'silent') return `printed ${r.out.length} characters where it should be silent`;
  let j;
  try { j = JSON.parse(r.out); } catch { return `stdout is not one JSON object: ${JSON.stringify(r.out.slice(0, 80))}`; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || !same(Object.keys(j), ['hookSpecificOutput'])) return `top-level keys ${JSON.stringify(Object.keys(j ?? {}))}`;
  const o = j.hookSpecificOutput;
  if (!o || !same(Object.keys(o).sort(), ['additionalContext', 'hookEventName'])) return `hookSpecificOutput keys ${JSON.stringify(Object.keys(o ?? {}))}`;
  if (o.hookEventName !== event) return `hookEventName ${o.hookEventName}`;
  if (typeof o.additionalContext !== 'string' || !o.additionalContext.trim()) return 'empty additionalContext';
  if (o.additionalContext.length >= 10000) return `additionalContext is ${o.additionalContext.length} characters`;
  return null;
}

const GARBAGE = '%%% {{ not json \u0000\u0001 ]] \n';
const OFF = { SWS_HARNESS_HOOKS: 'off' };
const runs = [];
for (const [script, first] of scripts) {
  if (!isFile(`${HOOKS_DIR}/${script}`)) continue;
  const p = (cwd) => JSON.stringify(payload(first, cwd));
  runs.push(
    [script, first, 'empty stdin, outside a project', plain, '', {}, 'silent'],
    [script, first, 'garbage stdin, outside a project', plain, GARBAGE, {}, 'silent'],
    [script, first, 'a session outside any project', plain, p(plain), {}, 'silent'],
    [script, first, 'a subdirectory outside any project', join(plain, 'sub'), p(join(plain, 'sub')), {}, 'silent'],
    [script, first, 'empty stdin, in a project', nocli, '', {}, 'any'],
    [script, first, 'garbage stdin, in a project', nocli, GARBAGE, {}, 'any'],
    [script, first, 'SWS_HARNESS_HOOKS=off, in a project', nocli, p(nocli), OFF, 'silent'],
    [script, first, 'SWS_HARNESS_HOOKS=off, empty stdin', nocli, '', OFF, 'silent'],
    [script, first, 'the project CLI exits 2', fakes.exit2, p(fakes.exit2), {}, 'any'],
    [script, first, 'the project CLI prints garbage', fakes.garbage, p(fakes.garbage), {}, 'any'],
    [script, first, 'the project CLI prints a stop object', fakes.stop, p(fakes.stop), {}, 'any'],
    [script, first, 'the project CLI never finishes', fakes.slow, p(fakes.slow), {}, 'any'],
  );
}
// And each handler, with its own filter's command, speaks in a project: the
// silent cases above prove nothing about a script that never speaks.
for (const hd of handlers) {
  const script = SCRIPT_ARG.exec(String(hd.h.args?.[0] ?? ''))?.[1];
  if (!script || !isFile(`${HOOKS_DIR}/${script}`)) continue;
  const label = hd.h.if ? `${hd.where} ${hd.h.if}` : `${hd.where} ${hd.matcher || hd.event}`;
  runs.push([script, { ...hd, timeout: hd.h.timeout }, `speaks in a project (${label})`, nocli, JSON.stringify(payload(hd, nocli)), {}, 'speaks']);
}

const results = new Array(runs.length);
{
  let next = 0;
  const worker = async () => {
    while (next < runs.length) {
      const i = next++;
      const [script, , , cwd, stdin, env] = runs[i];
      results[i] = await runHook(script, cwd, stdin, env);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}
for (const [i, [script, first, name, , , , want]] of runs.entries()) {
  const r = results[i];
  const wrong = verdict(r, first.event, want);
  const limit = (typeof first.timeout === 'number' ? first.timeout : MAX_TIMEOUT) * 1000;
  const shape = want === 'silent' ? 'silent' : want === 'speaks' ? 'one hookSpecificOutput object' : 'silent or one hookSpecificOutput object';
  check(!wrong && r.ms < limit,
    `${script}, ${name}: exit 0, ${shape}, within its ${limit / 1000} s timeout (${wrong ?? 'ok'}, ${r.ms} ms)`);
}

// ---------------------------------------------------------------- knowledge

scenario('the adapter holds no knowledge');

// Byte budgets, from the files as built plus modest headroom. Wiring grows
// slowly; a file that outgrows its budget has usually started explaining
// something that belongs in skills/ or standards/. Raise a budget on purpose,
// never to make this pass.
const BUDGETS = [
  [/^adapters\/claude\/agents\/[^/]+\.md$/, 8500, 'an agent'],
  [/^adapters\/claude\/skills\/[^/]+\/SKILL\.md$/, 7500, 'an entry skill'],
  [/^adapters\/claude\/hooks\/hooks\.json$/, 2500, 'hooks.json'],
  // Raised from 17500 on 7 December 2026, on purpose: the library gained the
  // dialects that let the Codex, Cursor, Antigravity and Copilot adapters run
  // these same scripts. Field names and output shapes only; no knowledge.
  [/^adapters\/claude\/hooks\/lib\.mjs$/, 21500, 'the shared hook library'],
  [/^adapters\/claude\/hooks\/[^/]+\.mjs$/, 6000, 'a hook script'],
];
const DESCRIPTION_MAX = { agent: 450, skill: 600 };

function walkFiles(rel, out = []) {
  if (!isDir(rel)) return out;
  for (const e of readdirSync(at(rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walkFiles(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}
// Eval fixtures are excluded on purpose: a fixture is a site, and a site holds
// the footer.
const adapterFiles = [AGENTS_DIR, ENTRY_DIR, HOOKS_DIR].flatMap((d) => walkFiles(d)).sort();
for (const rel of adapterFiles) {
  const size = statSync(at(rel)).size;
  const budget = BUDGETS.find(([re]) => re.test(rel));
  check(budget && size <= budget[1],
    budget ? `${rel}: ${size} bytes, within the ${budget[1]} byte budget for ${budget[2]}`
      : `${rel}: no size budget covers this file; adapter directories hold wiring only, so add a budget here on purpose`);
}
for (const [n, fm] of agentFm) {
  const len = String(fm.description ?? '').length;
  check(len > 0 && len <= DESCRIPTION_MAX.agent, `${AGENTS_DIR}/${n}.md: description is ${len} characters, within ${DESCRIPTION_MAX.agent} (it is in context in every session)`);
  const skills = Array.isArray(fm.skills) ? fm.skills : names(fm.skills);
  check(skills.length > 0, `${AGENTS_DIR}/${n}.md: preloads at least one skill, where its knowledge comes from (got ${skills.length})`);
}
for (const d of entries) {
  const fm = frontmatter(`${ENTRY_DIR}/${d}/SKILL.md`).fm;
  if (!fm) continue;
  const len = String(fm.description ?? '').length;
  check(len > 0 && len <= DESCRIPTION_MAX.skill, `${ENTRY_DIR}/${d}/SKILL.md: description is ${len} characters, within ${DESCRIPTION_MAX.skill}`);
}

{
  const ADDRESS = /[\w.%+-]+@(?:[\w-]+\.)*stanford\.edu\b/gi;
  const URL = /(?:https?:\/\/|\bwww\.)(?:[\w-]+\.)*stanford\.edu[^\s)`'"<>]*|\b(?:[\w-]+\.)+stanford\.edu\/[^\s)`'"<>]*/gi;
  const found = [];
  for (const rel of adapterFiles) {
    const t = text(rel) ?? '';
    for (const m of [...t.matchAll(ADDRESS), ...t.matchAll(URL)]) found.push(`${rel}: ${m[0].replace(/[.,;:]+$/, '')}`);
  }
  check(!found.length, `no stanford.edu address or URL in an adapter file; those live in standards/ (found: ${list(found)})`);
}

// The Global Footer is the one thing an agent must never type from memory, so
// no adapter file may hold any of it. A label that is one ordinary word
// ("Privacy") counts only when a second one sits in the same file.
{
  let doc = null;
  try { doc = YAML.parse(footer); } catch { /* reported below */ }
  const links = [...(doc?.resource_links ?? []), ...(doc?.policy_links ?? [])];
  check(links.length >= 10, `standards/fragments/global-footer.yml parses and lists the footer links (${links.length})`);
  const strip = (u) => String(u).replace(/^https?:\/\//, '').replace(/\/$/, '');
  const found = [];
  for (const rel of adapterFiles) {
    const t = text(rel) ?? '';
    const lower = t.toLowerCase();
    const single = new Set();
    for (const l of links) {
      const href = strip(l.href ?? '');
      if (href && new RegExp(`${href.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\w-])`, 'i').test(t)) found.push(`${rel}: ${l.href}`);
      if (l.title && lower.includes(String(l.title).toLowerCase())) found.push(`${rel}: "${l.title}"`);
      const label = String(l.label ?? '');
      if (/[\s&-]/.test(label)) { if (lower.includes(label.toLowerCase())) found.push(`${rel}: "${label}"`); }
      else if (label && new RegExp(`\\b${label}\\b`).test(t)) single.add(label);
    }
    if (single.size >= 2) found.push(`${rel}: ${[...single].map((s) => `"${s}"`).join(', ')}`);
  }
  check(!found.length, `no Global Footer label, title or URL from standards/fragments/global-footer.yml in an adapter file (found: ${list(found)})`);
}

// ---------------------------------------------------------------- portability

scenario('portability');

{
  const r = spawnSync(process.execPath, ['scripts/validate-skills.mjs'], { cwd: ROOT, encoding: 'utf8' });
  const lines = (r.stdout ?? '').split('\n').filter((l) => l.startsWith('FAIL'));
  check(r.status === 0,
    `${PORTABLE_DIR}/ keeps its portable shape, exactly name and description, per scripts/validate-skills.mjs (exit ${r.status}${lines.length ? `: ${lines.slice(0, 3).join(' | ')}` : ''})`);
}

{
  const stray = [];
  const walk = (rel) => {
    for (const e of readdirSync(at(rel || '.'), { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === 'evals' && p !== EVALS_DIR) stray.push(p);
      walk(p);
    }
  };
  walk('');
  check(!stray.length, `no directory named evals outside ${EVALS_DIR}, where eval discovery would find it (found ${list(stray)})`);
}

{
  const probe = `${EVALS_DIR}/results/2026-01-01T00-00-00-000Z/report.html`;
  const r = spawnSync('git', ['check-ignore', '-q', '--no-index', probe], { cwd: ROOT, encoding: 'utf8' });
  check(r.status === 0,
    `${EVALS_DIR}/results/ is git-ignored, so an eval run leaves nothing to commit (git check-ignore exit ${r.status ?? r.error?.code})`);
}

{
  const cases = dirsIn(EVALS_DIR).filter((d) => d !== 'results');
  if (!cases.length) {
    check(true, `eval cases pin model and runs in prompt.md (no cases under ${EVALS_DIR} yet)`);
    note(`no eval cases yet; the rule applies to the first one added under ${EVALS_DIR}`);
  }
  for (const c of cases) {
    const rel = `${EVALS_DIR}/${c}/prompt.md`;
    const { fm, error } = frontmatter(rel);
    check(fm && typeof fm.model === 'string' && fm.model.trim() && Number.isInteger(fm.runs) && fm.runs >= 1,
      `${rel}: frontmatter pins model and runs, or a bare \`claude plugin eval\` runs it three times on two arms on the session's model (${error ?? `model ${JSON.stringify(fm.model ?? null)}, runs ${JSON.stringify(fm.runs ?? null)}`})`);
  }
}

// The eval suite spends money and is not deterministic, so it is a command a
// person runs, with every cost control spelled out, and never a gate.
{
  const cmd = pkg.scripts?.['eval:claude'] ?? '';
  const need = ['claude plugin eval .', '--trust-plugin', '--scaffold', '--model haiku', '--judge-model haiku', '--runs 1',
    '--ablation none', '--threshold', '--no-publish', '--max-cost-usd'];
  const missing = need.filter((f) => !cmd.includes(f));
  check(cmd && !missing.length, `npm run eval:claude pins every cost control (missing: ${list(missing)})`);
  const gates = ['validate', 'check'].filter((s) => /eval:claude|plugin eval/.test(pkg.scripts?.[s] ?? ''));
  const workflows = filesIn('.github/workflows', (f) => /\.ya?ml$/.test(f)).filter((f) => /eval:claude|plugin eval/.test(text(`.github/workflows/${f}`) ?? ''));
  check(!gates.length && !workflows.length, `the eval suite is in no npm gate and no workflow (found in ${list([...gates.map((s) => `npm run ${s}`), ...workflows])})`);
  const validate = pkg.scripts?.validate ?? '';
  const advisory = text('.github/workflows/advisory.yml') ?? '';
  check(validate.includes('node scripts/validate-plugin.mjs') && /run:\s*node scripts\/validate-plugin\.mjs/.test(advisory),
    'this gate runs in npm run validate and as its own step in advisory.yml, both, so a pull request runs it too');
}

// ---------------------------------------------------------------- README

scenario('README');
{
  const slug = /github\.com\/([^/\s]+\/[^/\s.]+)/.exec(String(manifest.repository ?? ''))?.[1] ?? '<owner>/<repo>';
  const oneStep = `/plugin install ${manifest.name} --marketplace ${slug}`;
  const twoStep = `claude plugin install ${manifest.name}@${market.name}`;
  const readme = text('README.md') ?? '';
  check(readme.includes(oneStep) || readme.includes(twoStep),
    `README.md carries the plugin install line, \`${oneStep}\` or \`${twoStep}\``);
}

// ---------------------------------------------------------------- claude plugin validate

scenario('claude plugin validate');
{
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|MCP_)/.test(k)));
  const probe = spawnSync('claude', ['--version'], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
  if (probe.error) {
    console.log(`SKIP   no claude binary on PATH (${probe.error.code}), so \`claude plugin validate\` did not run`);
  } else {
    const r = spawnSync('claude', ['plugin', 'validate', '.', '--json'], { cwd: ROOT, env, encoding: 'utf8', timeout: 120000 });
    let doc = null;
    try { doc = JSON.parse(r.stdout); } catch { /* reported below */ }
    const parts = doc ? [doc.manifest, ...(doc.contents ?? [])].filter(Boolean) : [];
    const errors = parts.flatMap((p) => (p.errors ?? []).map((e) => `${p.file}: ${e.message ?? JSON.stringify(e)}`));
    const warnings = parts.flatMap((p) => (p.warnings ?? []).map((w) => w.message ?? JSON.stringify(w)));
    const gating = parts.flatMap((p) => p.gatingHooks ?? []);
    const expected = warnings.length === 1 && /CLAUDE\.md at the plugin root/.test(warnings[0]);
    check(doc && doc.success === true && !errors.length,
      `claude plugin validate . --json succeeds (${probe.stdout.trim()}, exit ${r.status}${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''})`);
    check(doc && expected,
      `its only warning is the one for this repository's own CLAUDE.md, which the plugin does not load (got ${warnings.length}: ${list(warnings.map((w) => w.slice(0, 100)))})`);
    check(doc && !gating.length, `it reports no gating hooks (got ${gating.length})`);
  }
}

for (const d of scratch) rmSync(d, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
