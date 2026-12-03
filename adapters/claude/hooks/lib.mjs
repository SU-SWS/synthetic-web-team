// Shared by every hook script in this directory. Node built-ins only: an
// installed plugin has no node_modules.
//
// Three promises, kept on every path, because breaking any one of them changes
// what the model reads or whether the session goes on:
//
//   - EXIT 0, ALWAYS. A crash, a timeout and a failed child all end in exit 0,
//     and a child's exit code is never forwarded. Exit 2 from a PostToolUse
//     hook reaches the model as a blocking error, and the sws CLI exits 2 on a
//     usage error.
//   - STDOUT IS EMPTY, OR EXACTLY ONE JSON OBJECT whose only key is
//     hookSpecificOutput { hookEventName, additionalContext }. Anything else a
//     SessionStart hook prints becomes model context as is, and other keys can
//     stop the run. A child process never inherits stdout.
//   - FINISH WELL INSIDE THE HANDLER "timeout" in hooks.json. The session waits
//     for a SessionStart hook.
//
// Advice that fails is silence, never an error someone has to read.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Installed at import time, so they are in place before any script body runs.
const quiet = () => process.exit(0);
process.on('uncaughtException', quiet);
process.on('unhandledRejection', quiet);
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  try { process.on(signal, quiet); } catch { /* not every platform has every signal */ }
}

export const PACKAGE = '@su-sws/synthetic-web-team';

// Hook output over 10,000 characters is replaced by a file path and a preview.
// Stay far below it: this text is paid for in every session that receives it.
const CONTEXT_MAX = 4000;

// Stdin for an Edit carries the whole file before the edit, so it can be
// large. Past this many bytes the rest is drained and dropped.
const STDIN_MAX = 4 * 1024 * 1024;
const STDIN_WAIT_MS = 1500;

const WALK_MAX = 64;

// --- off switch ---------------------------------------------------------------

// SWS_HARNESS_HOOKS=off in the person's shell silences every hook.
export function off() {
  const v = String(process.env.SWS_HARNESS_HOOKS ?? '').trim().toLowerCase();
  return v === 'off' || v === '0' || v === 'false' || v === 'no';
}

// --- stdin --------------------------------------------------------------------

// The fields a script needs all come before the large ones (file content, the
// tool response), so an input that was cut short or does not parse can still
// give up the head of itself. Garbage gives up nothing and the script is silent.
function salvage(text) {
  const headText = text.slice(0, 65536);
  const field = (key) => {
    const m = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(headText);
    if (!m) return undefined;
    try { return JSON.parse(m[1]); } catch { return undefined; }
  };
  const out = { tool_input: {} };
  for (const key of ['session_id', 'cwd', 'hook_event_name', 'source', 'tool_name']) {
    const v = field(key);
    if (v !== undefined) out[key] = v;
  }
  for (const key of ['file_path', 'notebook_path', 'command']) {
    const v = field(key);
    if (v !== undefined) out.tool_input[key] = v;
  }
  return out;
}

function parseInput(text, complete) {
  if (complete) {
    try {
      const v = JSON.parse(text);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
      return {};
    } catch { /* fall through to the head of it */ }
  }
  return salvage(text);
}

// Resolves to an object, always. Empty, missing, oversized or unparseable
// stdin is not an error: the script then has nothing to act on and says nothing.
export function readInput() {
  return new Promise((done) => {
    const chunks = [];
    let kept = 0;
    let complete = true;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let text = '';
      try { text = Buffer.concat(chunks).toString('utf8'); } catch { /* nothing */ }
      done(parseInput(text, complete));
    };
    const timer = setTimeout(() => { complete = false; finish(); }, STDIN_WAIT_MS);
    try {
      const stdin = process.stdin;
      stdin.on('data', (chunk) => {
        if (kept >= STDIN_MAX) { complete = false; return; }
        const room = STDIN_MAX - kept;
        if (chunk.length > room) {
          chunks.push(chunk.subarray(0, room));
          kept = STDIN_MAX;
          complete = false;
        } else {
          chunks.push(chunk);
          kept += chunk.length;
        }
      });
      stdin.on('end', finish);
      stdin.on('close', finish);
      stdin.on('error', finish);
      stdin.resume();
    } catch {
      finish();
    }
  });
}

// --- the project --------------------------------------------------------------

function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

// The first directory at or above `start` that passes `test`, or null.
function walkUp(start, test) {
  if (typeof start !== 'string' || start === '') return null;
  let dir = resolve(start);
  for (let i = 0; i < WALK_MAX; i++) {
    const hit = test(dir);
    if (hit) return hit;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

// The project root is the nearest directory holding .sws/manifest.yml.
// CLAUDE_PROJECT_DIR is no shortcut: it is where the session was launched,
// which may be a subdirectory of the project or not a project at all.
export function findProject(start) {
  return walkUp(start, (dir) => (isFile(join(dir, '.sws', 'manifest.yml')) ? dir : null));
}

export function sessionDir(input) {
  return typeof input?.cwd === 'string' && input.cwd !== '' ? input.cwd : process.cwd();
}

// The first `max` bytes of a regular file as text, or '' for any reason at all.
export function head(path, max = 262144) {
  let fd;
  try {
    if (!isFile(path)) return '';
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, 0);
    return buf.toString('utf8', 0, n);
  } catch {
    return '';
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* nothing */ } }
  }
}

// The contract file: the nearest AGENTS.md at or above the root that carries
// the sws-agent-contract block. The root itself in an installed project.
export function findContract(root) {
  return walkUp(root, (dir) => {
    const file = join(dir, 'AGENTS.md');
    return head(file).includes('sws-agent-contract') ? file : null;
  });
}

// --- the CLI ------------------------------------------------------------------

function pluginRoot() {
  const env = process.env.CLAUDE_PLUGIN_ROOT;
  if (typeof env === 'string' && env !== '') return env;
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

// The project's own copy of the CLI, which a workspace member finds in a
// directory above it. Never a global one and never one fetched by npx:
// unscoped `sws` on the public registry is an unrelated package.
//
// A development checkout of this plugin has dependencies installed, so its CLI
// can run; an installed plugin has none, and is never used.
export function findCli(root) {
  const rel = join('node_modules', '@su-sws', 'synthetic-web-team', 'packages', 'cli', 'bin', 'sws.mjs');
  const local = walkUp(root, (dir) => (isFile(join(dir, rel)) ? join(dir, rel) : null));
  if (local) return local;
  try {
    const plugin = pluginRoot();
    const dev = join(plugin, 'packages', 'cli', 'bin', 'sws.mjs');
    if (existsSync(join(plugin, 'node_modules', 'yaml')) && isFile(dev)) return dev;
  } catch { /* no development copy */ }
  return null;
}

// Runs `sws doctor` in the brief format and returns { brief } or { why }, where
// why is 'absent', 'timeout' or 'unreadable'. Nothing is thrown, the child's
// exit code is ignored, and its stdout is read here and goes no further.
export function runBrief(root, timeoutMs) {
  const cli = findCli(root);
  if (!cli) return { why: 'absent' };
  let r;
  try {
    r = spawnSync(process.execPath, [cli, 'doctor', '--format', 'brief', '--no-history', '--no-publish', '--no-summary'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
  } catch {
    return { why: 'unreadable' };
  }
  if (r.error?.code === 'ETIMEDOUT') return { why: 'timeout' };
  const text = typeof r.stdout === 'string' ? r.stdout.trim() : '';
  if (!text.startsWith('{')) return { why: 'unreadable' };
  try {
    const brief = JSON.parse(text);
    const ok = brief && typeof brief === 'object' && typeof brief.schema === 'number'
      && brief.command === 'doctor' && brief.counts && typeof brief.counts === 'object';
    return ok ? { brief } : { why: 'unreadable' };
  } catch {
    return { why: 'unreadable' };
  }
}

// One sentence for a report that could not be read, with the command that
// makes the CLI available. The package manager is the project's own.
export function cliHint(root, why, timeoutMs) {
  const pm = existsSync(join(root, 'yarn.lock')) ? 'yarn' : existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : 'npm';
  const install = `${pm} install`;
  const addDev = { npm: 'npm install -D', yarn: 'yarn add -D', pnpm: 'pnpm add -D' }[pm];
  if (why === 'timeout') {
    return `\`sws doctor\` did not finish within ${Math.round(timeoutMs / 1000)} seconds here, so its report is not shown; \`npx --no-install sws doctor --format brief --no-history\` runs it directly.`;
  }
  if (why === 'unreadable') {
    return `The sws CLI in this project returned no brief report (it may predate \`--format brief\`); \`${addDev} ${PACKAGE}@latest\` updates it.`;
  }
  let declared = false;
  try {
    const pkg = JSON.parse(head(join(root, 'package.json')));
    declared = PACKAGE in { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  } catch { /* no package.json, or not one this can read */ }
  return `The sws CLI is not installed in this project; \`${declared ? install : `${addDev} ${PACKAGE}`}\` makes it available.`;
}

// --- rendering the brief report -----------------------------------------------
//
// Selecting and shortening only. Every word of substance is the CLI's.

// A list of objects, whatever was sent: a report this code did not write is
// read defensively, and an entry of the wrong shape is dropped, not printed.
export const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
export const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim() !== '') : []);
export const num = (v) => (Number.isFinite(v) ? v : 0);

// One line of printable text, at most `max` characters, or '' for anything
// that is not text. The report quotes the project's own files, so nothing
// from it is passed through unshortened.
export function clean(value, max = 120) {
  if (typeof value !== 'string' && !Number.isFinite(value)) return '';
  const t = String(value).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 3)).trimEnd()}...`;
}

// "13 (19 of 143 points)"
export function scoreText(brief) {
  const s = brief.score ?? {};
  return `${num(s.value)} (${num(s.earned)} of ${num(s.possible)} points)`;
}

// Why the unknown findings are unknown: "8 for a person to confirm; no-build
// 28, no-result 3". The reason codes are the CLI's. '' when there is nothing
// to say.
export function unknownText(brief) {
  const u = brief.unknown ?? {};
  const parts = [];
  if (num(u.manual)) parts.push(`${num(u.manual)} for a person to confirm`);
  const reasons = list(u.reasons).filter((r) => clean(r.reason)).slice(0, 5)
    .map((r) => `${clean(r.reason, 24)} ${num(r.count)}`);
  if (reasons.length) parts.push(reasons.join(', '));
  return parts.join('; ');
}

// One entry of next[]: its kind, what to run or open, and the CLI's reason.
// '' for an entry with no kind.
export function nextText(entry, whyMax = 100) {
  const kind = clean(entry?.kind, 40);
  if (!kind) return '';
  const command = clean(entry.command, 120);
  const path = clean(entry.path, 160);
  const target = command ? `\`${command}\`` : path;
  const id = clean(entry.id, 60);
  const why = clean(entry.why, whyMax);
  return `${kind}${id ? ` ${id}` : ''}${target ? `: ${target}` : ''}${why ? ` (${why})` : ''}`;
}

// --- once per session ---------------------------------------------------------
//
// A small memory in the OS temp directory, keyed by session, so the same
// pointer is not repeated for every edit of one file. If the memory cannot be
// kept, the answer is "first time": saying a thing twice beats failing.

function memoryDir(sessionId) {
  let uid = 'u';
  try { uid = String(userInfo().uid); } catch { /* keep the placeholder */ }
  const session = String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return join(tmpdir(), `sws-harness-hooks-${uid}`, session);
}

export function firstTime(sessionId, key) {
  if (typeof sessionId !== 'string' || sessionId === '') return true;
  try {
    const dir = memoryDir(sessionId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = createHash('sha256').update(String(key)).digest('hex').slice(0, 32);
    closeSync(openSync(join(dir, name), 'wx', 0o600));
    return true;
  } catch (e) {
    return e?.code !== 'EEXIST';
  }
}

export function forget(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return;
  try { rmSync(memoryDir(sessionId), { recursive: true, force: true }); } catch { /* nothing to forget */ }
}

// --- output -------------------------------------------------------------------

function cap(text) {
  if (text.length <= CONTEXT_MAX) return text;
  const cut = text.slice(0, CONTEXT_MAX - 20);
  const line = cut.lastIndexOf('\n');
  return `${line > CONTEXT_MAX / 2 ? cut.slice(0, line) : cut}\n(shortened)`;
}

// The only thing a hook prints, at most once, and then it is over.
function emit(event, text) {
  if (typeof text !== 'string' || text.trim() === '') { process.exit(0); return; }
  const out = JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: cap(text.trim()) } });
  try {
    process.stdout.on('error', quiet);
    process.stdout.write(out, quiet);
    setTimeout(quiet, 1000);
  } catch {
    process.exit(0);
  }
}

// Runs one hook. `fn` gets the parsed stdin and returns the text to add to the
// model's context, or nothing. `deadlineMs` is this script's own limit, shorter
// than the handler timeout in hooks.json.
export function main(event, fn, deadlineMs) {
  const watchdog = setTimeout(quiet, deadlineMs);
  (async () => (off() ? null : fn(await readInput())))().then((text) => {
    clearTimeout(watchdog);
    emit(event, text);
  }, quiet);
}
