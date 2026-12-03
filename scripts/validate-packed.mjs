#!/usr/bin/env node
// The published packages, run from their own tarballs.
//
// The first bug this guards: `sws version` read packages/cli/package.json, which
// the package's `files` list leaves out, so it crashed in every install and
// passed in this repository, where the file exists. A check of the tarball's
// file list could not catch that: the command has to run from the tarball. So
// pack for real, unpack it somewhere this repository cannot be seen, and run the
// commands that read the package's own files.
//
// The second: the MCP server found the sws CLI and the wizard by their
// workspace names. Those packages are private and never published, so
// sws_check and sws_scaffold worked in this repository and returned an error
// in every install. Nothing caught it, for three reasons that each looked like
// coverage:
//
//   - this script packed the root package only, and never started the server;
//   - validate-install.mjs imports the scaffold tool from the workspace, where
//     the private names resolve;
//   - the CI handshake lists the tools from a checkout and calls none of them.
//
// So the second half installs BOTH tarballs into an empty project with npm,
// starts the installed server, and calls every tool over stdio. A linked
// node_modules is not good enough there: this repository's own node_modules
// holds the private names, and linking it in would hide exactly this bug.

import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync, readdirSync,
  existsSync, cpSync, realpathSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, sep } from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';

let failures = 0;
let passes = 0;
const check = (cond, msg) => {
  if (cond) { passes++; console.log(`OK     ${msg}`); }
  else { console.log(`::error::${msg}`); console.log(`FAIL   ${msg}`); failures++; }
};
const scenario = (name) => console.log(`\n${name}`);

const { name: CORE, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const { name: MCP } = JSON.parse(readFileSync('packages/mcp/package.json', 'utf8'));
const REPO = realpathSync('.');

const dir = mkdtempSync(join(tmpdir(), 'sws-packed-'));
const put = (root, rel, text) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const firstLine = (s) => String(s ?? '').trim().split('\n')[0];

// ---------------------------------------------------------------------------
// A minimal MCP client: newline-delimited JSON-RPC over the server's stdio,
// which is the transport every client uses. Hand-written so this script needs
// nothing the tarballs do not bring.
// ---------------------------------------------------------------------------

function connect(bin, cwd) {
  const child = spawn(process.execPath, [bin], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const noise = [];
  let stderr = '';
  let buf = '';
  let nextId = 0;
  let gone = null;

  child.stderr.on('data', (c) => { stderr += c; });
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { noise.push(line); continue; }
      pending.get(msg.id)?.(msg);
    }
  });
  const fail = (why) => {
    gone = why;
    for (const done of pending.values()) done({ error: { message: why } });
  };
  child.on('error', (err) => fail(`the server could not start: ${err.message}`));
  child.on('close', (code) => fail(`the server exited with ${code}: ${firstLine(stderr)}`));

  const request = (method, params = {}) => new Promise((done) => {
    if (gone) { done({ error: { message: gone } }); return; }
    const id = ++nextId;
    const timer = setTimeout(() => settle({ error: { message: `no answer to ${method} in 60s` } }), 60_000);
    const settle = (msg) => { clearTimeout(timer); pending.delete(id); done(msg); };
    pending.set(id, settle);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);

  // One tool call, flattened to what the assertions read.
  const call = async (name, args = {}) => {
    const r = await request('tools/call', { name, arguments: args });
    const text = r.result?.content?.find((c) => c.type === 'text')?.text ?? '';
    return {
      ok: Boolean(r.result) && r.result.isError !== true && text.length > 0,
      text,
      why: firstLine(r.error?.message ?? text).slice(0, 200),
    };
  };

  const close = () => new Promise((done) => {
    if (child.exitCode !== null) { done(); return; }
    child.once('close', done);
    child.kill();
  });

  return { request, notify, call, close, noise, stderr: () => stderr };
}

// Every file under a project, with size and mtime, as one string. Two equal
// snapshots mean nothing was written. node_modules is skipped: no tool writes
// there, and the Decanter stand-in lives in it.
function snapshot(root) {
  const out = [];
  (function walk(d) {
    for (const name of readdirSync(d).sort()) {
      if (name === 'node_modules') continue;
      const p = join(d, name);
      const s = statSync(p);
      if (s.isDirectory()) { out.push(`${p}/`); walk(p); }
      else out.push(`${p} ${s.size} ${s.mtimeMs}`);
    }
  })(root);
  return out.join('\n');
}

// A project small enough to read here: no build, no vendored standards, and a
// stand-in for Decanter, because sws_decanter_token reads the installed
// package's CSS and nothing else.
function site() {
  const root = mkdtempSync(join(dir, 'site-'));
  put(root, 'package.json', '{ "name": "fixture-site", "private": true }\n');
  put(root, 'node_modules/decanter/package.json', '{ "name": "decanter", "version": "8.0.0-fixture" }\n');
  put(root, 'node_modules/decanter/src/css/fixture.css', ':root { --color-cardinal-red: #8c1515; }\n');
  return root;
}

// Start `bin`, call every tool it advertises, and assert each answers without
// an error. `core` is the @su-sws/synthetic-web-team the server should be using.
async function exercise(layout, bin, core) {
  const project = site();
  const server = connect(bin, project);
  try {
    const init = await server.request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'validate-packed', version: '0' },
    });
    check(init.result?.serverInfo?.version === version,
      `${layout}: the server starts and reports ${version} (${init.error?.message ?? init.result?.serverInfo?.version})`);
    if (!init.result) return;
    server.notify('notifications/initialized');

    const listed = (await server.request('tools/list')).result?.tools ?? [];
    const names = listed.map((t) => t.name).sort();
    check(names.join(' ') === 'sws_check sws_decanter_token sws_footer_html sws_get_standard sws_scaffold',
      `${layout}: five tools are advertised (${names.join(', ') || 'none'})`);
    const readOnly = (n) => listed.find((t) => t.name === n)?.annotations?.readOnlyHint;

    const called = new Set();
    // Call a tool, assert it did not answer with an error, and hold it to its
    // own annotation: a tool that says it is read-only must leave the project
    // exactly as it found it.
    const tool = async (name, args, { label = name, expect = () => true, writes = null } = {}) => {
      called.add(name);
      const before = snapshot(project);
      const r = await server.call(name, args);
      const unchanged = snapshot(project) === before;
      check(r.ok && expect(r.text), `${layout}: ${label} returns a result, not an error${r.ok ? '' : ` (${r.why})`}`);
      if (writes === false || readOnly(name) === true) {
        check(unchanged, `${layout}: ${label} left the project the server runs in untouched`);
      }
      return r;
    };

    await tool('sws_get_standard', {}, { label: 'sws_get_standard with no topic', expect: (t) => t.includes('global-footer') });
    await tool('sws_get_standard', { topic: 'footer' }, { label: 'sws_get_standard "footer"', expect: (t) => t.startsWith('# fragments/global-footer.yml') });
    await tool('sws_footer_html', {}, { expect: (t) => t.includes('<footer>') && t.includes('https://www.stanford.edu') });
    await tool('sws_decanter_token', { query: 'cardinal' }, { expect: (t) => t.includes('--color-cardinal-red') });

    // The two that reach into the other package. These are the ones that broke.
    await tool('sws_check', {}, { expect: (t) => /^# Compliance report: \d+\/100/.test(t) });
    await tool('sws_scaffold', { mode: 'add' }, {
      label: 'sws_scaffold as a dry run', writes: false, expect: (t) => t.startsWith('DRY RUN. Nothing was written.'),
    });

    // And for real, into a folder of its own, since a plan is not an install.
    const fresh = mkdtempSync(join(dir, 'fresh-'));
    await tool('sws_scaffold', {
      path: fresh, mode: 'init', write: true, editors: ['claude-code'],
      answers: { siteName: 'Fixture site', unit: 'Fixture unit' },
    }, { label: 'sws_scaffold with write=true', writes: false, expect: (t) => t.startsWith('Installed into') });
    check(existsSync(join(fresh, 'AGENTS.md')) && existsSync(join(fresh, '.sws', 'standards', 'fragments', 'global-footer.yml')),
      `${layout}: and the contract and the standards are in the folder it was pointed at`);

    check(readOnly('sws_scaffold') === false, `${layout}: sws_scaffold is annotated as a tool that writes`);
    check(['sws_get_standard', 'sws_footer_html', 'sws_decanter_token', 'sws_check'].every((n) => readOnly(n) === true),
      `${layout}: the four tools that only read are annotated read-only`);

    const uncalled = names.filter((n) => !called.has(n));
    check(uncalled.length === 0,
      `${layout}: every advertised tool was called${uncalled.length ? ` (add a call here for: ${uncalled.join(', ')})` : ''}`);

    // No project standards, so the server serves the copy inside the package.
    check(server.stderr().includes(`standards indexed from ${join(core, 'standards')}`),
      `${layout}: with no standards in the project, the server reads the packaged copy (${firstLine(server.stderr())})`);
    const absent = await server.call('sws_get_standard', { topic: 'recipes/only-in-project/acceptance.yml' });
    check(!absent.ok, `${layout}: and a recipe that exists nowhere is reported as missing`);
  } finally {
    await server.close();
  }
  check(server.noise.length === 0,
    `${layout}: stdout carried protocol frames only${server.noise.length ? ` (got: ${server.noise[0].slice(0, 120)})` : ''}`);

  // A project that vendors its standards. The CLI judges against that copy, so
  // the server has to quote it too. One recipe exists only in the project: the
  // manifest names it, so sws_check fails outright if the CLI reads another
  // copy, and sws_get_standard cannot find it unless the server reads this one.
  const vendored = mkdtempSync(join(dir, 'vendored-'));
  cpSync(join(core, 'standards'), join(vendored, '.sws', 'standards'), { recursive: true });
  cpSync(join(vendored, '.sws', 'standards', 'recipes', 'astro-static'),
    join(vendored, '.sws', 'standards', 'recipes', 'only-in-project'), { recursive: true });
  put(vendored, '.sws/manifest.yml', 'recipe: only-in-project\n');

  const second = connect(bin, vendored);
  try {
    const init = await second.request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'validate-packed', version: '0' },
    });
    if (!init.result) { check(false, `${layout}: the server starts in a project with its own standards (${init.error?.message})`); return; }
    second.notify('notifications/initialized');
    const own = await second.call('sws_get_standard', { topic: 'recipes/only-in-project/acceptance.yml' });
    check(own.ok, `${layout}: sws_get_standard reads the project's .sws/standards when there is one${own.ok ? '' : ` (${own.why})`}`);
    const report = await second.call('sws_check', {});
    check(report.ok && report.text.includes('Recipe `only-in-project`'),
      `${layout}: and sws_check judges against the same copy${report.ok ? '' : ` (${report.why})`}`);
  } finally {
    await second.close();
  }
}

try {
  scenario('the root package, unpacked from its tarball');
  execFileSync('npm', ['pack', '--silent', '--pack-destination', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
  const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  execFileSync('tar', ['xzf', join(dir, tgz), '-C', dir]);
  const pkg = join(dir, 'package');
  // The package's dependencies, as an install would provide them.
  symlinkSync(resolve('node_modules'), join(pkg, 'node_modules'), 'dir');

  const run = (bin, args, cwd = dir) => spawnSync('node', [join(pkg, bin), ...args], { cwd, encoding: 'utf8' });

  const v = run('packages/cli/bin/sws.mjs', ['version']);
  check(v.status === 0, `sws version exits 0 from the tarball (got ${v.status}${v.stderr ? `: ${v.stderr.split('\n')[0]}` : ''})`);
  check(v.stdout.trim() === version, `and prints the package version, ${version} (got "${v.stdout.trim()}")`);

  // No project standards here, so doctor has to find the copy bundled in the tarball.
  const empty = mkdtempSync(join(dir, 'site-'));
  const doctor = run('packages/cli/bin/sws.mjs', ['doctor', '--format', 'json', '--no-publish', '--no-summary'], empty);
  let report = null;
  try { report = JSON.parse(doctor.stdout); } catch { /* reported below */ }
  check(doctor.status === 0 && report?.findings?.length > 0,
    `sws doctor runs from the tarball on an empty folder, with the bundled standards (exit ${doctor.status}${report ? '' : ', no JSON report'})`);

  const wizard = run('packages/wizard/bin/wizard.mjs', []);
  check(wizard.status === 0 && /synthetic-web-team <install\|init\|add>/.test(wizard.stdout), 'the wizard with no job prints its usage');

  scenario('both packages, installed from their tarballs into an empty project');
  execFileSync('npm', ['pack', '--silent', '--workspace', MCP, '--pack-destination', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
  const mcpTgz = readdirSync(dir).find((f) => f.endsWith('.tgz') && f !== tgz);
  const installed = join(dir, 'installed');
  put(installed, 'package.json', '{ "name": "installed", "private": true }\n');
  // A real install, so the dependency lists are proven too. Third-party
  // packages come from the npm cache when it has them, else from the registry.
  const install = spawnSync('npm', [
    'install', '--no-audit', '--no-fund', '--ignore-scripts', '--no-package-lock', '--prefer-offline',
    '--loglevel', 'error', join(dir, tgz), join(dir, mcpTgz),
  ], { cwd: installed, encoding: 'utf8' });
  check(install.status === 0,
    `npm installs both tarballs side by side (exit ${install.status}${install.status ? `: ${firstLine(install.stderr)}. This step needs the npm cache or the registry` : ''})`);

  if (install.status === 0) {
    const scope = join(installed, 'node_modules', '@su-sws');
    const core = realpathSync(join(scope, CORE.split('/')[1]));
    const bin = realpathSync(join(scope, MCP.split('/')[1], 'bin', 'sws-mcp.mjs'));
    const beside = readdirSync(scope).sort().map((n) => `@su-sws/${n}`);
    check(beside.join(' ') === [CORE, MCP].sort().join(' '),
      `only the two published packages are installed, no workspace names (${beside.join(', ')})`);
    check(![core, bin].some((p) => p === REPO || p.startsWith(REPO + sep)),
      'and neither one resolves into this repository');
    check(!existsSync(join(scope, MCP.split('/')[1], 'node_modules', '@su-sws')),
      `the server uses the ${CORE} tarball beside it, not a second copy from the registry`);

    await exercise('installed', bin, core);
  }

  // The same pass from the checkout, so a fix for one layout cannot break the other.
  scenario('the server in this repository');
  await exercise('repository', resolve('packages/mcp/bin/sws-mcp.mjs'), REPO);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
