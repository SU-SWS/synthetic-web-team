#!/usr/bin/env node
// The install wizard.
//
// Commitments enforced here:
//   - Ask about the WORLD, derive the compliance tier. Nobody should read a
//     security matrix to start a website.
//   - Show every file before writing anything.
//   - Never block. If a step fails, hand over the recipe and let the agent do it.
//   - Emitted per-editor files are thin pointers, so nothing needs regenerating.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { detect, deriveTier, detectClaudePlugin, CLAUDE_PLUGIN, TIER_ADDS } from '../src/detect.mjs';
import { readManifest, manifestIncomplete, field, MANIFEST_PATH } from '../src/manifest.mjs';
import {
  plan, write, remove, ensureDevDependency, plannedMigration, readInstalled,
  plannedRetire, readDelivery, STANDARDS_DIR, LAYOUTS, CONTAINED_CONTRACT,
  CLAUDE_SKILLS, PLUGIN_DELIVERY,
} from '../src/emit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: 'string' },
    yes: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    editors: { type: 'string' },
    answers: { type: 'string' },
    json: { type: 'boolean', default: false },
    interactive: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    layout: { type: 'string' },
    remove: { type: 'boolean', default: false },
    'claude-plugin': { type: 'boolean', default: false },
    'no-claude-plugin': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

// Three modes. `user` installs the skills into the person's tool and writes
// nothing per-site. `add` and `new` are the project install, unchanged.
//
// POSITIONALS ARE [mode, dir], AND A MISSING MODE USED TO BE SILENTLY COSTLY.
// `wizard.mjs /some/path` made the path the mode, fell through to 'new', left
// the directory undefined, and installed into the CURRENT directory instead --
// 46 files into the wrong repository, with an exit code of 0. That was already
// found once from the MCP side (see the note in packages/mcp/src/scaffold.mjs)
// and worked around there by always passing a mode; the wizard kept the trap.
// So an unrecognised first positional is now read as the directory, which is
// what anyone typing it meant.
// Each job is NAMED, and none of them is the default.
//
// `install` writes 60 files into a home directory; `init` and `add` write 46
// into whatever directory you are standing in. Picking one of those on the
// strength of a guess is not a defensible default, and guessing from the
// directory cannot work anyway: an empty directory is exactly the `init` case,
// so "empty means install into the editor" would hijack the commonest flow.
//
// `new` is a silent alias for `init`, kept because the MCP scaffolder passes a
// mode positional and muscle memory is cheap to honour.
const COMMANDS = new Map([
  ['install', 'user'],
  ['init', 'new'],
  ['initialize', 'new'],
  ['new', 'new'],
  ['add', 'add'],
]);
const cmdGiven = positionals[0] !== undefined && COMMANDS.has(positionals[0]);
const mode = cmdGiven ? COMMANDS.get(positionals[0]) : null;
const dirArg = cmdGiven ? positionals[1] : positionals[0];

// A user install targets the home directory. The optional directory overrides
// it, which exists so this can be exercised against a scratch directory rather
// than a real ~/.claude/skills -- there were 584 unrelated skills in the one on
// the machine this was written on, and none of them are ours to risk.
const root = mode === 'user'
  ? resolve(dirArg ?? homedir())
  : resolve(dirArg ?? '.');


// ---------------------------------------------------------------------------
// AGENTS ARE THE PRIMARY CALLER, so non-interactive is the DEFAULT and prompting
// is the special case.
//
// This inverted after testing what an agent actually experiences. Prompts used
// to be gated on `!--yes` alone, which produced two failure modes and no useful
// output in either:
//
//   stdin closed          exit 13, no diagnostic
//   stdin an open pipe    HUNG FOREVER, which is the worst possible outcome for
//                         a caller that cannot answer and cannot see the prompt
//
// A robot has no TTY. So: prompt only when there is demonstrably a human on both
// ends, or when --interactive is passed explicitly. Everything else runs to
// completion and reports.
const hasHuman = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const interactive = flags.interactive || (hasHuman && !flags.yes && !flags.json);

// With --json, stdout is a single JSON document and nothing else. Prose goes to
// stderr, so a caller can pipe stdout straight into a parser.
const say = (...a) => (flags.json ? console.error(...a) : console.log(...a));

const HELP = `
  synthetic-web-team <install|init|add> [dir]

  Installs the Stanford Web Services agent team. THREE JOBS, and no default --
  each writes to a different place, so it will not guess which you meant:

    install    once per machine, into your editor
    init       a new site, in an empty directory
    add        an existing project, in its root

  'install' writes the 31 skills into ~/.claude/skills and ~/.agents/skills and
  nothing else: no standards, no AGENTS.md, nothing per-site, because at that
  point there is no site. Undo it with 'install --remove'.

  CLAUDE CODE PLUGIN. The same skills also ship as a Claude Code plugin, with
  reviewers, entry points and advisory checks on top. It is optional, and
  Claude Code installs it, never this tool:

    claude plugin marketplace add SU-SWS/synthetic-web-team
    claude plugin install sws@su-sws

  With the plugin and ~/.claude/skills both in place Claude Code lists every
  skill twice, so pick one. 'install --claude-plugin' leaves Claude Code to the
  plugin and keeps ~/.agents/skills for every other tool. Nothing changes
  unless you pass it, and 'install --no-claude-plugin' switches back. With
  --json every result has a 'plugin' field: detected (true, false or
  "unknown") and delivery (skills or plugin), and next[] carries the commands
  above as a step where they apply. They are reported, never run.

  'init' and 'add' write the contract into AGENTS.md, and the standards and the
  per-site record (owners, compliance tier, divergences, accepted risks) into
  .sws/, and no skills, because those are installed once for every project.
  An existing AGENTS.md, CLAUDE.md or MCP config keeps its content: the
  contract goes between markers, CLAUDE.md only needs the line @AGENTS.md, and
  the sws server is added next to the servers already there. 'init'
  additionally hands back the recipe to follow to build the pages; 'add' assumes
  you already have a site and leaves your source alone.

  FOR AGENTS. Non-interactive is the first-class path. One command, no prompts,
  parseable output, stable exit codes:

    npx @su-sws/synthetic-web-team init --json --answers '{"siteName":"...","unit":"..."}'

  Non-interactive is the DEFAULT whenever stdin is not a TTY, so an agent cannot
  hang on a prompt. With --json, stdout is exactly one JSON document and all
  prose goes to stderr.

  Every flag is optional. With a TTY on both ends each job interviews you
  instead. Running with no job prints this text and writes nothing.

  --json           Emit one JSON document on stdout. Implies non-interactive.
  --answers <json> Answers as JSON, or a path to a .json file. Without this an
                   unattended run uses placeholder values, which then sit in
                   .sws/manifest.yml looking like real ones.
  --source <dir>   Where the standards live (default: auto-detect)
  --editors <ids>  Comma-separated, skips detection. e.g. claude-code,cursor
  --yes            Accept defaults, no prompts.
  --interactive    Force prompts even without a TTY.
  --force          Overwrite files you have edited locally. Off by default.
  --dry-run        Report what would be written, write nothing.
  --layout <name>  Where 'init' and 'add' write. root (the default): the
                   contract into AGENTS.md, plus a pointer for each editor and
                   the devDependency. contained: nothing outside .sws/; the
                   contract is .sws/AGENTS.md, and you point your own files at
                   it. Remembered in .sws/installed.json, so a re-run keeps it.
  --remove         Uninstall. Valid with 'install' only. Deletes just the files the
                   install record lists, so unrelated skills in your skills
                   directories are never touched, and a file you edited is kept
                   and reported rather than deleted.
  --claude-plugin  With 'install' only. Claude Code takes its skills from the
                   sws plugin, so ~/.claude/skills is not written, and the
                   copies this tool put there are removed: only files the
                   install record lists that you have not edited. An edited
                   copy is kept and reported (--force removes it too), and
                   no other skill there is touched. ~/.agents/skills is
                   written as always. Remembered in ~/.sws/installed.json, so
                   a plain 'install' keeps it. --dry-run lists what would go.
  --no-claude-plugin
                   Switch back: 'install' writes ~/.claude/skills again.

  Answer keys: siteName, unit, purpose, url, recipe, businessOwnerName,
  businessOwnerEmail, techAdminName, techAdminEmail, and the booleans
  collectsPersonalData, authenticates, payments, regulated (these four derive
  the compliance tier).

  UPDATING. Re-running is the update, at either scope: content is rewritten from
  source, project state (.sws/manifest.yml, .sws/acknowledged.yml) is preserved,
  and any file you edited yourself is reported as a conflict and left alone on
  every run until it matches again. .sws/installed.json records what was written
  so an edit can be told from an old version. Pass --force to discard your edits.
  A project with standards/ at its root from an earlier version has them moved
  into .sws/standards/, edits and all. A contained project stays contained.

  An editor install and a project install carry their own versions, so they can
  drift. 'sws doctor' reports the difference as a note rather than a finding:
  being behind is a maintenance fact about the toolchain, not a compliance fact
  about the site.

  Exit codes: 0 success or dry run, 2 bad input or no content found,
  3 nothing written because a human declined.
`;

if (flags.help) {
  console.log(HELP);
  process.exit(0);
}

// Where the content comes from, in order of specificity.
//
// The first entry is the important one: `AGENTS.md`, `skills/` and `standards/`
// ship in the same package as this file (@su-sws/synthetic-web-team), so walking up three
// directories finds them under `npx` exactly as it does in this repository.
// That is the whole reason content and tools are one package -- an earlier split
// needed a separate `@su-sws/standards` import here, and could skew versions.
function findSource() {
  const looksRight = (c) => c
    && existsSync(join(c, 'AGENTS.md'))
    && existsSync(join(c, 'skills'))
    && existsSync(join(c, 'standards'));

  // An explicit --source is still checked. Previously it was returned unchecked,
  // so a wrong path surfaced later as an unhandled ENOENT and exit 1 instead of
  // a structured error -- which for an agent is the difference between a fixable
  // message and a stack trace.
  if (flags.source) {
    const p = resolve(flags.source);
    return looksRight(p) ? p : { badSource: p };
  }

  // 1. the package this file ships in (also the repo root), 2. the cwd
  for (const c of [resolve(HERE, '..', '..', '..'), process.cwd()]) {
    if (looksRight(c)) return c;
  }
  return null;
}

// One exit path for failures, so a caller never has to parse prose to find out
// what went wrong.
function die(code, error, detail) {
  if (flags.json) {
    console.log(JSON.stringify({ ok: false, error, detail, root, mode }, null, 2));
  } else {
    console.error(`  ${error}`);
    if (detail) console.error(`  ${detail}`);
  }
  process.exit(code);
}

// ---- answers supplied up front, which is how an agent should do it ---------
//
// Without this an unattended run silently uses DEFAULTS, and "Example Unit"
// with empty owner emails lands in .sws/manifest.yml looking like a real
// answer. MinWeb requires both owners to be identifiable, so writing
// placeholders is worse than writing nothing.
function suppliedAnswers() {
  if (!flags.answers) return null;
  let raw = flags.answers;
  if (!raw.trimStart().startsWith('{')) {
    const p = resolve(raw);
    if (!existsSync(p)) die(2, `--answers file not found: ${p}`);
    raw = readFileSync(p, 'utf8');
  }
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not a JSON object');
    const known = new Set(Object.keys(DEFAULTS));
    const unknown = Object.keys(j).filter((k) => !known.has(k));
    if (unknown.length) {
      die(2, `--answers has unknown key(s): ${unknown.join(', ')}`,
        `Known keys: ${[...known].join(', ')}`);
    }
    return j;
  } catch (err) {
    die(2, `--answers is not valid JSON: ${err.message}`);
  }
}

// The version of @su-sws/synthetic-web-team, which is the content version because content and
// tools ship in one package. Recorded in .sws/installed.json so `sws doctor` can
// say whether a project is behind.
const contentVersion = (() => {
  for (const c of [resolve(HERE, '..', '..', '..', 'package.json')]) {
    try { return JSON.parse(readFileSync(c, 'utf8')).version ?? null; } catch { /* next */ }
  }
  return null;
})();

// A null version is not fatal, but it must not be silent. It gets recorded in
// .sws/installed.json, and `sws doctor` compares that against its own version to
// tell a project it is behind -- so a null disables the staleness nag FOREVER,
// with nothing on screen to say so. Found by running this project's own install
// prompt against a partial checkout.
const versionWarning = contentVersion
  ? null
  : 'Could not determine the standards version, so .sws/installed.json will record null '
    + 'and `sws doctor` will never report this project as behind. This usually means an '
    + 'incomplete checkout: the package.json beside AGENTS.md is missing.';

if (versionWarning) console.error(`  warning: ${versionWarning}`);

// The project declares a dependency on this package so `npx sws` resolves to
// the CLI in node_modules/.bin. Unscoped `sws` on the public registry is
// SOMEBODY ELSE'S package, so without this declaration every verify step this
// tool prints would run unrelated code. The range follows the content version
// because the standards and the CLI ship together.
const DEP_NAME = '@su-sws/synthetic-web-team';
const depRange = contentVersion ? `^${contentVersion}` : null;
let depResult = { status: 'not-attempted' };

// No job named means no job done. This is the fix for a real hazard rather than
// pedantry: the previous default wrote 46 files into the current directory, and
// `wizard.mjs /some/path` silently did exactly that because the path was read as
// the mode. Now an unknown first argument says so and writes nothing.
if (!cmdGiven) {
  if (positionals[0] !== undefined) {
    die(2, `unknown command: ${positionals[0]}`,
      'Expected install (into your editor), init (a new site), or add (an existing project). '
      + 'A directory goes after the command, not before it.');
  }
  console.log(HELP);
  process.exit(0);
}

const source = findSource();
if (source?.badSource) {
  die(2, `--source is not a standards source: ${source.badSource}`,
    'Expected it to contain AGENTS.md, skills/ and standards/.');
}
if (!source) {
  die(2, 'Could not find the standards content.',
    'Expected it beside this tool, or in the current directory. Pass --source <dir>.');
}

// The layout: the flag, else what the install record says this project chose,
// else root. Remembering it is what lets a contained project update with a
// plain `add .`; forgetting it would write AGENTS.md on the next update.
const layout = flags.layout ?? (mode === 'user' ? null : readInstalled(root)?.layout) ?? 'root';
if (flags.layout !== undefined && mode === 'user') {
  die(2, '--layout applies to init and add', "'install' writes skills into your editor and nothing per-site.");
}
if (!LAYOUTS.includes(layout)) {
  die(2, `unknown --layout: ${layout}`,
    'Expected root (the contract in AGENTS.md, and a pointer for each editor) or contained (nothing outside .sws/).');
}
const contained = layout === 'contained';
const contractPath = contained ? CONTAINED_CONTRACT : 'AGENTS.md';

// Where Claude Code gets its skills is a choice about a person's machine, so it
// belongs to `install` alone. `init` and `add` write no skills, and a flag that
// was accepted there and did nothing would read as having worked.
if (flags['claude-plugin'] && flags['no-claude-plugin']) {
  die(2, '--claude-plugin and --no-claude-plugin are opposites', 'Pass one of them.');
}
if ((flags['claude-plugin'] || flags['no-claude-plugin']) && mode !== 'user') {
  die(2, '--claude-plugin applies to install',
    "'init' and 'add' write no skills, so there is nothing for it to choose. Run it as: install --claude-plugin");
}
if ((flags['claude-plugin'] || flags['no-claude-plugin']) && flags.remove) {
  die(2, '--remove takes everything this install recorded, whichever way Claude Code gets its skills',
    'To take back only the copies in ~/.claude/skills, run: install --claude-plugin');
}

// The Claude Code plugin's install, as one line a shell can run. Reported in
// next[], never run from here.
const PLUGIN_INSTALL = CLAUDE_PLUGIN.install.join(' && ');

const B = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);
const D = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);

// --- user scope -------------------------------------------------------------
//
// Installs the skills into the person's tool, then stops. There is no site at
// this point, so there is no interview, no tier, no manifest and no dependency
// -- almost none of the project flow below applies, which is why this is its own
// path rather than a set of conditionals threaded through it.
if (mode === 'user') {
  const detected = detect(root).filter((e) => e.detected);

  if (flags.remove) {
    const r = remove(root, { dryRun: flags['dry-run'], force: flags.force });

    if (r.status === 'no-record') {
      say(`\n  ${B('Nothing to remove.')} ${D('No .sws/installed.json under ' + root + ',')}`);
      say(`  ${D('so there is no record of what was ours and nothing is safe to delete.')}\n`);
    } else {
      const verb = flags['dry-run'] ? 'Would remove' : 'Removed';
      say(`\n  ${B(verb + ' ' + r.removed.length + ' file(s).')}` +
        (r.missing.length ? D(`  ${r.missing.length} already gone.`) : ''));
      if (r.kept.length) {
        say(`\n  ${B('Kept because you edited them:')}`);
        for (const k of r.kept) say(`    ${k}`);
        say(`  ${D('Your edit is your work. Re-run with --force to delete these too.')}`);
      }
      say('');
    }

    if (flags.json) {
      console.log(JSON.stringify({
        ok: true, schema: 1, scope: 'user', mode: 'install --remove',
        tool: '@su-sws/synthetic-web-team', version: contentVersion,
        root, written: !flags['dry-run'], ...r,
      }, null, 2));
    }
    process.exit(0);
  }

  // WHICH WAY CLAUDE CODE GETS ITS SKILLS. A copy in .claude/skills, as always,
  // unless the person chose the plugin: with the flag on this run, or on an
  // earlier one that the install record remembers. Detecting the plugin never
  // changes what is written. It only changes what is recommended, because
  // removing 31 files from a home directory is a decision, not an inference.
  //
  // The Claude config directory is looked for under the directory being
  // installed into, so an install pointed at a scratch home reads that home's
  // plugin registry and not the real one.
  const hasClaude = detected.some((e) => e.id === 'claude-code');
  const plugin = detectClaudePlugin({ home: root });
  const remembered = readDelivery(root);
  const delivery = flags['claude-plugin'] ? { ...PLUGIN_DELIVERY }
    : flags['no-claude-plugin'] ? null
      : remembered;
  const viaPlugin = Boolean(delivery);
  const deliveryFrom = flags['claude-plugin'] || flags['no-claude-plugin'] ? 'flag'
    : remembered ? 'record' : 'default';
  // Installed AND not switched off: only then is it a second copy of the skills.
  const pluginLive = plugin.detected === true && plugin.enabled !== false;
  const claudeInPlay = hasClaude || plugin.detected === true || viaPlugin;
  const whyUnknown = {
    unreadable: 'it could not be read',
    unparseable: 'it is not JSON',
    'unexpected-shape': 'it is not shaped the way this tool expects',
    'other-marketplace': `it lists ${plugin.found}, a plugin of the same name from another marketplace`,
  }[plugin.reason] ?? 'it could not be read';

  const userFiles = plan({ root, source, editors: [], answers: {}, tier: {}, scope: 'user', delivery });
  // What choosing the plugin takes back, worked out before anything is
  // written so it is on screen with the files to write. Empty by default.
  const retirePlan = plannedRetire(root, userFiles, { delivery, force: flags.force });

  // Choosing the plugin without having it leaves Claude Code with neither.
  // Said, not refused: the order of the two installs is the person's business.
  const pluginWarning = !viaPlugin || pluginLive ? null
    : `Claude Code is set to take its skills from the sws plugin, so ${CLAUDE_SKILLS}/ is not written, but `
      + (plugin.detected === true ? 'the plugin is installed and disabled'
        : plugin.detected === 'unknown' ? `this could not tell whether the plugin is installed (${plugin.registry}: ${whyUnknown})`
          : plugin.reason === 'project-scope' ? 'the plugin is installed for one project only'
            : 'the plugin was not found')
      + '. Until that changes Claude Code has no SWS skills from either. See next[], or switch back with `install --no-claude-plugin`.';

  say(`\n${B('Stanford Web Services')}  ${D('installing into your tools')}\n`);
  say(`  ${B('Files to write')}  ${D(root)}\n`);
  for (const target of [...new Set(userFiles.map((f) => f.path.split('/skills/')[0]))]) {
    const n = userFiles.filter((f) => f.path.startsWith(`${target}/`)).length;
    say(`    ${target}/skills/  ${D(`${n} skills`)}`);
  }
  if (viaPlugin) {
    say(`\n  ${B('Claude Code takes its skills from the sws plugin,')} ${D(`so ${CLAUDE_SKILLS}/`)}`);
    say(`  ${D(`is not written. ${deliveryFrom === 'record' ? 'Remembered from an earlier run.'
      : flags['dry-run'] ? "A real run records the choice, so a plain 'install' keeps it."
        : "Recorded, so a plain 'install' keeps it."}`)}`);
    say(`  ${D("'install --no-claude-plugin' switches back.")}`);
    if (retirePlan.retired.length) {
      say(`\n  ${B('Files to remove')}\n`);
      say(`    ${CLAUDE_SKILLS}/  ${D(`${retirePlan.retired.length} copies this tool wrote there, unedited since`)}`);
    }
    if (retirePlan.kept.length) {
      say(`\n  ${B(`Kept in ${CLAUDE_SKILLS}/`)}  ${D(`${retirePlan.kept.length}, edited since or a symbolic link`)}`);
      // A real run names them once it has finished. A dry run has no later.
      if (flags['dry-run']) for (const k of retirePlan.kept) say(`    ${k.path}`);
    }
  }
  say(`\n  ${D('Nothing per-site is written here. No standards, no AGENTS.md, no')}`);
  say(`  ${D('manifest — there is no project yet. Run this once per machine.')}`);
  if (pluginWarning) {
    say(`\n  ${B(plugin.detected === 'unknown' ? 'Could not tell whether the sws plugin is in place.'
      : plugin.detected === true ? 'The sws plugin is installed and disabled.'
        : 'The sws plugin is not in place yet.')} ${D('Until it is,')}`);
    say(`  ${D('Claude Code has no SWS skills from either source.')}`);
  } else if (!viaPlugin && pluginLive) {
    say(`\n  ${B('The sws plugin is installed in Claude Code,')} ${D('and this writes the same')}`);
    say(`  ${D(`skills to ${CLAUDE_SKILLS}/, so Claude Code lists each one twice.`)}`);
    say(`  ${D("'install --claude-plugin' leaves it the plugin's copy and removes only the")}`);
    say(`  ${D('copies this tool wrote.')}`);
  } else if (!viaPlugin && claudeInPlay && plugin.detected === 'unknown') {
    say(`\n  ${D('Could not tell whether the sws Claude Code plugin is installed:')}`);
    say(`  ${D(`${plugin.registry}: ${whyUnknown}.`)}`);
  }

  // Only ever the skills we wrote. A home skills directory holds other people's
  // work, and the install record is what keeps the two apart.
  const userNext = [
    {
      kind: 'init-project', skill: 'sws-install',
      why: 'The second half of the install. Run it inside a repository to write AGENTS.md, the standards, and the per-site record. The skills you just installed are what know how to do it.',
    },
  ];
  if (hasClaude && pluginLive) {
    // The plugin already registers this server for Claude Code, under the same
    // command, so registering it again at user scope would only be a second
    // definition of one server.
    userNext.push({
      kind: 'optional-mcp', command: 'npx -y @su-sws/synthetic-web-team-mcp --help',
      why: 'An MCP server for these standards. The sws plugin already carries it for Claude Code, so nothing is needed there. For any other tool it can be registered in that tool\'s user-level MCP config so it covers every project. Optional, never required. Paths differ per tool, so this does not guess at one.',
    });
  } else if (hasClaude) {
    userNext.push({
      kind: 'optional-mcp', command: 'claude mcp add --scope user sws -- npx -y @su-sws/synthetic-web-team-mcp',
      why: 'Registers the standards as MCP tools for every project at once. Optional, never required: everything it exposes is also a file under standards/ once a project is initialised.',
    });
  } else {
    userNext.push({
      kind: 'optional-mcp', command: 'npx -y @su-sws/synthetic-web-team-mcp --help',
      why: 'An MCP server for these standards, which can be registered in your tool\'s user-level MCP config so it covers every project. Optional, never required. Paths differ per tool, so this does not guess at one.',
    });
  }
  const mcpStep = userNext[userNext.length - 1];

  // The plugin, as data, and only where Claude Code is one of the tools. At
  // most one entry, and which one depends on what was found:
  //
  //   not installed            how to install it. Optional, unless the person
  //                            already chose it, in which case it is what
  //                            stands between Claude Code and any skills.
  //   installed, copies too    how to stop every skill being listed twice
  //   could not tell           the read-only command that settles it
  //
  // None of these is run from here. Each changes a person's Claude Code setup,
  // or deletes files from their home directory, so each is theirs to run.
  if (claudeInPlay) {
    const carries = 'It carries the same skills as this install, plus read-only reviewers, entry points for starting, reviewing and shipping a site, and advisory checks that never block.';
    if (plugin.detected === 'unknown') {
      userNext.push({
        kind: 'check-plugin', command: 'claude plugin list',
        why: `Could not tell whether the sws Claude Code plugin is installed: ${plugin.registry}: ${whyUnknown}. This command only reads, and its answer settles it. `
          + (viaPlugin
            ? 'If it is not listed, Claude Code has no SWS skills until it is installed.'
            : `If it is listed, \`install --claude-plugin\` stops Claude Code listing every skill twice. If it is not, the plugin is optional.`),
      });
    } else if (plugin.detected === false) {
      const oneProject = plugin.reason === 'project-scope';
      const partial = oneProject ? ' It is installed for one project only at the moment; this installs it for every project.' : '';
      userNext.push(viaPlugin ? {
        kind: 'install-plugin', command: PLUGIN_INSTALL,
        why: `Claude Code is set to take its skills from the sws plugin, and the plugin ${oneProject ? 'is installed for one project only' : 'was not found'}, so until this is run Claude Code has no SWS skills${oneProject ? ' anywhere else' : ''}. It changes the person's Claude Code setup, so it is theirs to run; this tool never runs it. \`install --no-claude-plugin\` is the way back to a copy in ~/.claude/skills.`,
      } : {
        kind: 'optional-plugin', command: PLUGIN_INSTALL,
        why: `The Claude Code plugin. Optional, never required. ${carries}${partial} It changes the person's Claude Code setup, so ask before running it; this tool never runs it. Afterwards run \`install --claude-plugin\`, or Claude Code lists every skill twice: once from the plugin and once from ~/.claude/skills.`,
      });
    } else if (plugin.enabled === false) {
      // Switched off on purpose, most likely. Only worth a step when the
      // person has also said the plugin is where the skills come from.
      if (viaPlugin) {
        userNext.push({
          kind: 'enable-plugin', command: `claude plugin enable ${CLAUDE_PLUGIN.id}`,
          why: 'Claude Code is set to take its skills from the sws plugin, and the plugin is installed and disabled, so Claude Code has no SWS skills. Enable it, or switch back with `install --no-claude-plugin`.',
        });
      }
    } else if (!viaPlugin) {
      userNext.push({
        kind: 'retire-duplicate-skills', command: 'npx @su-sws/synthetic-web-team install --claude-plugin',
        why: `The sws plugin is installed in Claude Code${plugin.version ? ` (${plugin.version})` : ''} and this install writes the same skills into ~/.claude/skills, so Claude Code lists every skill twice, updated through two channels, and a bare skill name resolves to the home copy. This leaves Claude Code to the plugin: it removes only the copies this tool wrote there and you have not edited, keeps ~/.agents/skills for every other tool, and remembers the choice. Optional, and \`install --no-claude-plugin\` undoes it.`,
      });
    }
  }
  const pluginStep = userNext.find((n) => ['optional-plugin', 'install-plugin', 'enable-plugin', 'retire-duplicate-skills', 'check-plugin'].includes(n.kind));

  // `plugin` is what was found and what was chosen, in one place. `detected` is
  // true, false or the string "unknown"; `delivery` is where Claude Code's
  // skills come from as of this run, `skills` (a copy in .claude/skills) or
  // `plugin`. `retired` and `kept` are what the choice took back and what it
  // left: on a dry run, what it would.
  const emitUserJson = (wr) => console.log(JSON.stringify({
    ok: true, schema: 1, scope: 'user', mode: 'install',
    tool: '@su-sws/synthetic-web-team',
    version: contentVersion,
    warnings: [versionWarning, pluginWarning].filter(Boolean),
    root,
    source,
    written: Boolean(wr),
    editors: detected.map((e) => ({ id: e.id, label: e.label, evidence: e.evidence })),
    plugin: {
      id: plugin.id,
      detected: plugin.detected,
      delivery: viaPlugin ? 'plugin' : 'skills',
      deliveryFrom,
      reason: plugin.reason,
      enabled: plugin.enabled,
      version: plugin.version,
      scope: plugin.scope,
      registry: plugin.registry,
      ...(plugin.found ? { found: plugin.found } : {}),
      retired: (wr ?? retirePlan).retired,
      kept: (wr ?? retirePlan).kept,
    },
    counts: {
      files: userFiles.length,
      ...(wr ? {
        created: wr.created, updated: wr.updated, unchanged: wr.unchanged,
        conflicts: wr.conflicts.length,
      } : {}),
    },
    files: wr ? wr.results : userFiles.map((x) => ({ path: x.path, status: 'planned' })),
    // An edited copy that choosing the plugin would leave behind is a conflict
    // whether or not this run writes, so a dry run lists it too.
    conflicts: wr?.conflicts ?? retirePlan.kept.map((k) => k.path),
    orphans: wr?.orphans ?? [],
    next: userNext,
    notes: [
      'Skills only. Nothing per-site is installed at user scope.',
      'Uninstall with `--remove`, which deletes only what the install record lists.',
      ...(viaPlugin ? [
        `Claude Code takes its skills from the sws plugin, so ${CLAUDE_SKILLS}/ under the home directory is not written. Any other tool that reads that directory loses its copy too: whether VS Code Copilot or Cline read it at user level has not been established. .agents/skills is written as always. \`install --no-claude-plugin\` switches back.`,
      ] : []),
    ],
  }, null, 2));

  if (flags['dry-run']) {
    say(`\n  ${D('Dry run. Nothing written.')}\n`);
    if (flags.json) emitUserJson(null);
    process.exit(0);
  }

  if (interactive) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const alsoRemove = retirePlan.retired.length ? ` and remove ${retirePlan.retired.length} from ${CLAUDE_SKILLS}/` : '';
    const go = (await rl.question(`\n  Write these ${userFiles.length} files${alsoRemove}? ${D('[Y/n]')}: `)).trim().toLowerCase();
    await rl.close();
    if (go && !go.startsWith('y')) {
      say('\n  Nothing written.\n');
      process.exit(3);
    }
  }

  const wr = write(root, userFiles, { force: flags.force, version: contentVersion, scope: 'user', delivery });

  // Copies kept in a directory that is no longer written are conflicts too, but
  // not ones a newer version would resolve, so they get their own words below.
  const keptPaths = new Set(wr.kept.map((k) => k.path));
  const writeConflicts = wr.conflicts.filter((c) => !keptPaths.has(c));

  if (wr.created === 0 && wr.updated === 0 && wr.retired.length === 0) {
    say(`\n  ${B('Already installed.')} ${wr.unchanged} skills, nothing to change.\n`);
  } else {
    const parts = [];
    if (wr.created) parts.push(`${wr.created} created`);
    if (wr.updated) parts.push(`${wr.updated} updated`);
    if (wr.unchanged) parts.push(`${wr.unchanged} unchanged`);
    if (wr.retired.length) parts.push(`${wr.retired.length} removed from ${CLAUDE_SKILLS}/`);
    if (wr.conflicts.length) parts.push(`${wr.conflicts.length} left alone`);
    say(`\n  ${B('Done.')} ${parts.join(', ')}.\n`);
  }

  if (wr.retired.length) {
    say(`  ${B(`Removed ${wr.retired.length} skill(s) from ${CLAUDE_SKILLS}/.`)} ${D(pluginLive
      ? 'Claude Code reads them from' : 'Claude Code will read them from')}`);
    say(`  ${D(`the sws plugin ${pluginLive ? 'now' : 'once it is in place'}. Only copies this tool wrote and you had not`)}`);
    say(`  ${D('edited were removed; every other skill in that directory is untouched.')}`);
    say('');
  }
  if (wr.kept.length) {
    const editedKept = wr.kept.filter((k) => k.reason !== 'symlink');
    const linkedKept = wr.kept.filter((k) => k.reason === 'symlink');
    if (editedKept.length) {
      say(`  ${B(`Kept in ${CLAUDE_SKILLS}/ because you edited them:`)}`);
      for (const k of editedKept) say(`    ${k.path}`);
      say(`  ${D('Your edit is your work. Claude Code lists each of these beside the')}`);
      say(`  ${D("plugin's copy until it is gone. Re-run with --force to remove them too.")}`);
    }
    if (linkedKept.length) {
      say(`  ${B(`Kept in ${CLAUDE_SKILLS}/ because they are symbolic links:`)}`);
      for (const k of linkedKept) say(`    ${k.path}`);
      say(`  ${D('A link is never removed, with or without --force.')}`);
    }
    say('');
  }

  if (writeConflicts.length) {
    // A link is never written through, and --force does not change that, so it
    // must not be listed as an edit that --force would discard.
    const linked = new Set(wr.results.filter((r) => r.reason === 'symlink').map((r) => r.path));
    const edited = writeConflicts.filter((c) => !linked.has(c));
    if (edited.length) {
      say(`  ${B('Left alone because you edited them:')}`);
      for (const c of edited) say(`    ${c}`);
      say(`  ${D('Re-run with --force to take the new versions and discard your edits.')}`);
    }
    if (linked.size) {
      say(`  ${B('Left alone because they are symbolic links:')}`);
      for (const c of linked) say(`    ${c}`);
      say(`  ${D('Nothing is written through a link, with or without --force.')}`);
    }
    say('');
  }

  say(`  ${B('Next')}`);
  say(`    1. Open a Stanford project and ask your agent to run the sws-install skill,`);
  say(`       ${D('or: npx @su-sws/synthetic-web-team init  (new site)  /  add .  (existing)')}`);
  say(`    2. ${D('Optional MCP server: ' + mcpStep.command)}`);
  if (pluginStep) {
    // The same step next[] carries, in a sentence. The install is two commands,
    // so they are printed one to a line rather than joined.
    const lines = pluginStep.command === PLUGIN_INSTALL ? CLAUDE_PLUGIN.install : [pluginStep.command];
    const lead = {
      'optional-plugin': D('Optional Claude Code plugin, with the same skills and reviewers on top:'),
      'install-plugin': 'Install the Claude Code plugin. Claude Code has no SWS skills until then:',
      'enable-plugin': 'Enable the Claude Code plugin. Claude Code has no SWS skills until then:',
      'retire-duplicate-skills': 'Claude Code lists every skill twice. To leave it the plugin\'s copy:',
      'check-plugin': D('Find out whether the Claude Code plugin is installed:'),
    }[pluginStep.kind];
    const dim = pluginStep.kind === 'optional-plugin' || pluginStep.kind === 'check-plugin' ? D : (x) => x;
    say(`    3. ${lead}`);
    for (const l of lines) say(`         ${dim(l)}`);
    if (pluginStep.kind === 'optional-plugin') {
      say(`       ${D("Then 'install --claude-plugin', so Claude Code lists each skill once.")}`);
    }
  }
  say('');
  say(`  ${D('To uninstall:  npx @su-sws/synthetic-web-team install --remove')}`);
  say(`  ${D('It removes only the files this install recorded, so anything else in')}`);
  say(`  ${D('your skills directories is untouched.')}`);
  say('');

  if (flags.json) emitUserJson(wr);
  process.exit(0);
}

// --- interview --------------------------------------------------------------

const DEFAULTS = {
  siteName: 'Example Unit', unit: 'Example Unit', purpose: 'Public information site',
  url: '', recipe: 'astro-static',
  businessOwnerName: '', businessOwnerEmail: '',
  techAdminName: '', techAdminEmail: '',
  collectsPersonalData: false, authenticates: false, payments: false, regulated: false,
};

async function interview(supplied, recorded) {
  if (!interactive) return { ...DEFAULTS, ...supplied };
  // The manifest is project state and this run keeps it as it is, so answers
  // to these questions would be thrown away. The report reads the file instead.
  if (recorded) {
    console.log(`\n${B('Stanford Web Services')}  ${D('project update')}`);
    console.log(`  ${D(`Using ${MANIFEST_PATH}, which this run keeps as it is. Edit it to change`)}`);
    console.log(`  ${D('what it records.')}`);
    return { ...DEFAULTS, ...supplied };
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, dflt = '') => {
    const a = (await rl.question(`  ${q}${dflt ? D(` (${dflt})`) : ''}: `)).trim();
    return a || dflt;
  };
  const yes = async (q, dflt = false) => {
    const a = (await rl.question(`  ${q} ${D(dflt ? '[Y/n]' : '[y/N]')}: `)).trim().toLowerCase();
    return a ? a.startsWith('y') : dflt;
  };

  const A = { ...DEFAULTS, ...supplied };
  console.log(`\n${B('Stanford Web Services')}  ${D('project setup')}\n`);

  console.log(D('  What is this site?'));
  A.siteName = await ask('Site name', A.siteName);
  A.unit = await ask('Stanford unit', A.siteName);
  A.purpose = await ask('One line: what should change because this site exists', A.purpose);
  A.url = await ask('Planned URL, if known', '');

  // The tier questions. Note none of them mention MinSec.
  console.log(`\n${D('  What does it handle? This sets the compliance requirements.')}`);
  A.collectsPersonalData = await yes('Will it collect or display information about individuals?');
  A.authenticates = await yes('Will people log in?');
  if (A.collectsPersonalData || A.authenticates) {
    A.payments = await yes('Will it take payments?');
    A.regulated = await yes('Will it handle health, financial, or export-controlled data?');
  }

  console.log(`\n${D('  Who owns it? MinWeb requires both to be identifiable.')}`);
  A.businessOwnerName = await ask('Business owner name', '');
  A.businessOwnerEmail = await ask('Business owner Stanford email', '');
  A.techAdminName = await ask('Technical administrator name', '');
  A.techAdminEmail = await ask('Technical administrator Stanford email', '');

  await rl.close();
  return A;
}

// --- run --------------------------------------------------------------------

// The project's own record, when it already has one. It is preserved on every
// re-run, `--force` included, so once it exists it is the only true account of
// the project: the report reads tier, owners and placeholders from it rather
// than from interview defaults the file will never receive.
// Answer keys and the manifest fields they are written to.
const ANSWER_FIELDS = {
  siteName: 'site.name', unit: 'site.unit', purpose: 'site.purpose', url: 'site.url',
  recipe: 'recipe',
  businessOwnerName: 'owners.business.name', businessOwnerEmail: 'owners.business.email',
  techAdminName: 'owners.technical.name', techAdminEmail: 'owners.technical.email',
};
const TIER_ANSWERS = ['collectsPersonalData', 'authenticates', 'payments', 'regulated'];

const recorded = readManifest(root);
const supplied = suppliedAnswers() ?? {};
const answers = await interview(supplied, recorded);
const tier = deriveTier(answers);
const report = recorded ? fromManifest(recorded, supplied) : fromAnswers(answers, tier);
// null when a kept manifest records none, so no step names a recipe it guessed.
const recipe = report.answers.recipe || null;

function fromAnswers(a, t) {
  return {
    answers: a,
    tier: t,
    incomplete: manifestIncomplete({
      site: { name: a.siteName, url: a.url },
      owners: {
        business: { name: a.businessOwnerName, email: a.businessOwnerEmail },
        technical: { name: a.techAdminName, email: a.techAdminEmail },
      },
    }),
    // A fresh manifest is written with these unset: they are dates for later.
    later: ['siteimprove.registered', 'accessibility.oda_review_requested'],
    unreadable: [],
    ignored: [],
    warnings: [],
  };
}


function fromManifest({ manifest: m, unreadable }, given) {
  const read = (path) => (unreadable.includes(path) ? undefined : field(m, path) ?? null);
  const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
  const warnings = [];

  // What the manifest records, under the answer names. The four tier questions
  // are not recorded, only the tier they produced, so they are left out rather
  // than reported as defaults.
  const recordedAnswers = Object.fromEntries(
    Object.entries(ANSWER_FIELDS).map(([k, path]) => [k, read(path)]));

  const name = read('tier');
  const known = Object.hasOwn(TIER_ADDS, name ?? '');
  if (!known) {
    warnings.push(name == null
      ? `${MANIFEST_PATH} records no tier${unreadable.includes('tier') ? ' this installer can read' : ''}. Derive it from what the site does: ${STANDARDS_DIR}/policy/minsec.md.`
      : `${MANIFEST_PATH} records tier "${name}", which is not low, moderate or high. See ${STANDARDS_DIR}/policy/minsec.md.`);
  }

  // Answers given to this run that the kept manifest disagrees with. Neither
  // is silently preferred: the file stays as it is and the result says so.
  const ignored = [];
  for (const [k, path] of Object.entries(ANSWER_FIELDS)) {
    if (Object.hasOwn(given, k) && !unreadable.includes(path) && !same(given[k], read(path))) {
      ignored.push({ field: path, given: given[k], recorded: read(path) });
    }
  }
  if (TIER_ANSWERS.some((k) => Object.hasOwn(given, k))) {
    const t = deriveTier({ ...DEFAULTS, ...given });
    if (t.tier !== name) ignored.push({ field: 'tier', given: t.tier, because: t.because, recorded: name });
  }

  if (unreadable.length) {
    warnings.push(`Could not read ${unreadable.join(', ')} from ${MANIFEST_PATH}: written in a form this installer does not parse. They are left out of this report, not treated as blank; \`npx sws doctor\` reads the file with a full YAML parser.`);
  }

  const blank = (v) => v == null || String(v).trim() === '';
  return {
    answers: recordedAnswers,
    tier: { tier: name, because: read('tier_because'), adds: known ? [...TIER_ADDS[name]] : [] },
    incomplete: manifestIncomplete(m).filter((f) => !unreadable.includes(f)),
    later: ['siteimprove.registered', 'accessibility.oda_review_requested']
      .filter((f) => !unreadable.includes(f) && blank(read(f))),
    unreadable,
    ignored,
    warnings,
  };
}

let editors = detect(root);
if (flags.editors) {
  const want = flags.editors.split(',').map((s) => s.trim());
  editors = editors.map((e) => ({ ...e, detected: want.includes(e.id) }));
}
let chosen = editors.filter((e) => e.detected);

if (interactive && !flags.editors) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log(`\n${D('  Which AI tools do you use? Detected ones are pre-selected.')}`);
  editors.forEach((e, i) => {
    const mark = e.detected ? B('x') : ' ';
    console.log(`   ${String(i + 1).padStart(2)}. [${mark}] ${e.label}` +
      (e.evidence.length ? D(`  found ${e.evidence.join(', ')}`) : ''));
  });
  const a = (await rl.question(`\n  Numbers to toggle, or Enter to accept: `)).trim();
  await rl.close();
  for (const n of a.split(/[\s,]+/).filter(Boolean)) {
    const i = Number(n) - 1;
    if (editors[i]) editors[i].detected = !editors[i].detected;
  }
  chosen = editors.filter((e) => e.detected);
}

if (!chosen.length) {
  say(`\n  ${D('No editors selected. AGENTS.md still works in every tool that reads it,')}`);
  say(`  ${D('and the skills come from the once-per-machine install.')}`);
}

// The Claude Code plugin, seen from a project: whether it is there, and one
// optional pointer at it when it is not. A project install writes no skills, so
// there is no copy to reconcile here and nothing else to say. The pointer is
// for the root layout only. A contained project asked for nothing outside
// .sws/, and that includes advice about the rest of someone's machine.
const claudePlugin = detectClaudePlugin();
//
// Only when it is plainly absent. Installed for one project reads as `false`
// too, and that project may be this one, so that case gets no pointer either.
const pointAtPlugin = !contained && chosen.some((e) => e.id === 'claude-code')
  && claudePlugin.detected === false && claudePlugin.reason !== 'project-scope';

// --- the machine-readable result --------------------------------------------
//
// One JSON document on stdout, defined once and used by both the dry-run and the
// real path so they cannot describe the same install differently.
//
// `next` is DATA, not prose. The caller of this tool is an agent whose whole
// reason for installing is to then act, and "Hand your agent
// .sws/standards/recipes/astro-static/RECIPE.md" is a sentence a robot has to parse
// out of decorated terminal output. Each step names a kind, a path or command,
// and why — so the agent can pick the one it is able to do.
//
// `incomplete` is the field that matters most. An unattended install writes
// placeholder owners into .sws/manifest.yml, and MinWeb requires both owners to
// be identifiable. Rather than pretend that is done, the result says which
// fields are still placeholders so the agent can ask its user.
//
// On a re-run it describes the manifest the project already has, never the
// interview's defaults: an agent told "low" for a site that authenticates
// users, or sent to ask for owners the file already names, is worse off than
// one told nothing. See `report` above.
function emitJson({ written, write: wr }) {
  const placeholder = report.incomplete;

  const next = [];
  next.push({
    kind: 'read-contract', path: contractPath,
    why: 'The behavioral contract. Read it before doing anything else in this project.',
  });
  if (contained) {
    next.push({
      kind: 'point-to-contract', path: CONTAINED_CONTRACT,
      why: 'Nothing outside .sws/ was written, so no tool reads the contract yet. Point your own AGENTS.md, or your editor\'s instructions, at .sws/AGENTS.md.',
    });
  }
  // A move held back because the project's code reads the old path. Early in
  // the list: until those references change, the layout cannot finish.
  const held = wr ? wr.deferred : migration.deferred;
  if (held) {
    next.push({
      kind: 'update-references', from: held.from, to: held.to, references: held.references,
      why: `These read the standards at ${held.from}, so the ${held.files} files there were not moved: moving them would break the next build. Change each to ${held.to} and run add . again; the files move then. --force moves them now regardless.`,
    });
  }
  next.push({
    kind: 'orient', skill: 'sws-onboard',
    why: 'Reads .sws/manifest.yml and states the stack, tier, and decisions already made.',
  });
  if (mode === 'new' && recipe) {
    next.push({
      kind: 'follow-recipe', path: `${STANDARDS_DIR}/recipes/${recipe}/RECIPE.md`,
      why: 'The build contract, with acceptance criteria. Follow it rather than improvising.',
    });
  }
  if (placeholder.length) {
    next.push({
      kind: 'complete-manifest', path: '.sws/manifest.yml', fields: placeholder,
      why: `These are placeholders, not answers. MinWeb requires a named business owner and technical administrator with valid Stanford email. Ask the user; do not invent them. Write the answers into ${MANIFEST_PATH} yourself: a re-run of this installer keeps that file as it is.`,
    });
  }
  if (report.ignored.length) {
    next.push({
      kind: 'review-manifest', path: MANIFEST_PATH, fields: report.ignored.map((x) => x.field),
      why: `This run kept ${MANIFEST_PATH} as it is, so these answers were not recorded: the file says otherwise. Ask the user which is true. If it is the new answer, edit the file. A different tier means different obligations: ${STANDARDS_DIR}/policy/minsec.md.`,
    });
  }
  if (!contained && chosen.some((e) => e.emits.some((x) => x.endsWith('mcp.json')))) {
    next.push({
      kind: 'optional-mcp', command: 'npx -y @su-sws/synthetic-web-team-mcp --help',
      why: `An MCP server for these standards was added to your client config. It is a second entry point, never a requirement: sws_get_standard, sws_footer_html, sws_check, sws_decanter_token, sws_scaffold. Everything it exposes is also a file under ${STANDARDS_DIR}/. It was added next to any servers you already had. Remove the entry if you do not want it, and later updates will leave it out.`,
    });
  }
  if (pointAtPlugin) {
    next.push({
      kind: 'optional-plugin', command: PLUGIN_INSTALL,
      why: 'The Claude Code plugin. Optional, never required: this project works without it, because the contract and the standards are already here. It carries the skills, plus read-only reviewers, entry points for starting, reviewing and shipping a site, and advisory checks that never block. It changes the person\'s Claude Code setup, so ask before running it; this tool never runs it. If the skills are also installed in ~/.claude/skills, run `install --claude-plugin` afterwards so Claude Code lists each one once.',
    });
  }
  // `npx sws` has to resolve to node_modules/.bin/sws. Unscoped `sws` on the
  // public registry is an unrelated package, so this step is what makes the
  // verify step below run OUR CLI rather than a stranger's.
  if (depResult.status === 'added' || depResult.status === 'present') {
    next.push({
      kind: 'install-dependencies', command: 'npm install',
      why: `${DEP_NAME} is declared in devDependencies. Installing puts the sws CLI in node_modules/.bin, so \`npx sws\` runs this package instead of the unrelated \`sws\` package on the public registry.`,
    });
  } else {
    next.push({
      kind: 'add-dependency', command: `npm install -D ${DEP_NAME}`,
      why: contained
        ? `The contained layout leaves package.json alone. Add it yourself if you want \`npx sws\`: without the local dependency it fetches the unrelated \`sws\` package from the public registry rather than this CLI.`
        : `Do this once the project has a package.json. Without the local dependency \`npx sws\` fetches the unrelated \`sws\` package from the public registry rather than this CLI.`,
    });
  }
  next.push({
    kind: 'verify', command: 'npx sws doctor --format json',
    why: 'Advisory compliance report. Exits 0 always. Run `sws a11y` and `sws perf` first if the site is built.',
  });

  console.log(JSON.stringify({
    ok: true,
    schema: 1,
    // Symmetrical with the user-scope document, and the value echoes the command
    // that was run rather than the internal mode name, so a caller can report
    // back what it did without a lookup table.
    scope: 'project',
    tool: '@su-sws/synthetic-web-team',
    version: contentVersion,
    warnings: [...(versionWarning ? [versionWarning] : []), ...report.warnings],
    previousVersion: wr?.previousVersion ?? null,
    mode: mode === 'add' ? 'add' : 'init',
    layout,
    written,
    root,
    source,
    interactive,
    tier: { tier: report.tier.tier, because: report.tier.because, adds: report.tier.adds },
    answers: report.answers,
    // Where `tier`, `answers` and `incomplete` come from. `existing` means the
    // project already had a manifest, which this run kept as it is, so they
    // describe that file. Otherwise they describe the answers given now.
    manifest: {
      path: MANIFEST_PATH,
      existing: Boolean(recorded),
      unreadable: report.unreadable,
      ignored: report.ignored,
    },
    editors: chosen.map((e) => ({ id: e.id, label: e.label, emits: e.emits })),
    // The same field `install` reports, without `retired` and `kept`: a project
    // install never touches a skills directory. `delivery` is read from the
    // per-machine install record, which is where that choice is kept.
    plugin: {
      id: claudePlugin.id,
      detected: claudePlugin.detected,
      delivery: readDelivery(homedir()) ? 'plugin' : 'skills',
      reason: claudePlugin.reason,
      enabled: claudePlugin.enabled,
      version: claudePlugin.version,
      scope: claudePlugin.scope,
      registry: claudePlugin.registry,
      ...(claudePlugin.found ? { found: claudePlugin.found } : {}),
    },
    counts: {
      files: files.length,
      skills: skillCount,
      standards: stdCount,
      ...(wr ? {
        created: wr.created, updated: wr.updated, unchanged: wr.unchanged,
        preserved: wr.preserved, merged: wr.merged, moved: wr.moved.length,
        conflicts: wr.conflicts.length,
      } : {}),
    },
    files: wr ? wr.results : files.map((x) => ({ path: x.path, status: 'planned' })),
    incomplete: placeholder,
    dependency: { name: DEP_NAME, range: depRange, ...depResult },
    conflicts: wr?.conflicts ?? [],
    orphans: wr?.orphans ?? [],
    // On a dry run, what WOULD move. Always { from, to }.
    moved: wr ? wr.moved : migration.moved,
    // A move held back, with the references that hold it. null when there is none.
    deferred: wr ? wr.deferred : migration.deferred,
    next,
    notes: [
      'Everything is advisory except committed credentials, which are the one blocking check.',
      'Automated accessibility testing covers roughly 30 percent of issues per ODA guidance. A passing report is a floor, not a conformance claim.',
    ],
  }, null, 2));
}

// --- tier explanation, before the file list ---------------------------------

const reported = report.tier;
if (reported.tier) {
  const because = reported.because ? `because ${reported.because}` : 'no reason recorded';
  say(`\n  ${B('Compliance tier: ' + reported.tier.toUpperCase())}  ${D(because)}`);
  if (recorded) say(`  ${D(`As recorded in ${MANIFEST_PATH}, which this run keeps as it is.`)}`);
} else {
  say(`\n  ${B('Compliance tier: not recorded')}  ${D(`in ${MANIFEST_PATH}`)}`);
}
for (const a of reported.adds) say(`    ${D('·')} ${a}`);
for (const w of report.warnings) say(`  ${D(w)}`);
if (report.ignored.length) {
  say(`\n  ${B('Not recorded:')} ${D(`${MANIFEST_PATH} says otherwise, and this run keeps it.`)}`);
  for (const x of report.ignored) {
    say(`    ${x.field}  ${D(`given ${JSON.stringify(x.given)}, recorded ${JSON.stringify(x.recorded)}`)}`);
  }
  say(`  ${D('If the answers given are now true, edit the file.')}`);
}
if (reported.tier && reported.tier !== 'low') {
  say(`\n  ${B('This is above a basic static site.')} ${D('A Data Risk Assessment may be')}`);
  say(`  ${D(`required before deploy. Route to UIT Security: ${STANDARDS_DIR}/policy/escalation.md`)}`);
}

// --- review, then write -----------------------------------------------------

const files = plan({ root, source, editors: chosen, answers, tier, layout });

// Always 0 at project scope, and kept in the JSON counts so the schema holds.
// Not printed: a project holds no skills, and the line that used to be here
// named .claude/skills, which a project install never writes.
const skillCount = files.filter((f) => f.path.endsWith('SKILL.md')).length;
const stdCount = files.filter((f) => f.path.startsWith(`${STANDARDS_DIR}/`)).length;
const shown = files.filter((f) => !f.path.endsWith('SKILL.md') && !f.path.startsWith(`${STANDARDS_DIR}/`));
const migration = plannedMigration(root, files, { force: flags.force });

say(`\n  ${B('Files to write')}  ${D(root)}\n`);
for (const f of shown) {
  say(`    ${f.path}${f.note ? D('  ' + f.note) : ''}`);
}
if (migration.deferred) {
  say(`    ${D(`+ ${stdCount} files under standards/, where they are now (the move to ${STANDARDS_DIR}/ waits, see below)`)}`);
} else {
  say(`    ${D(`+ ${stdCount} files under ${STANDARDS_DIR}/`)}`);
  if (migration.moved.length) {
    say(`    ${D(`${migration.moved.length} of them move there from standards/ at the root, where an earlier version put them`)}`);
  }
}

if (flags['dry-run']) {
  depResult = ensureDevDependency(root, { name: DEP_NAME, range: depRange, dryRun: true });
  if (contained && depResult.status === 'would-add') depResult = { status: 'not-added', range: depRange, reason: 'contained' };
  say(`\n  ${D('Dry run. Nothing written.')}\n`);
  if (flags.json) emitJson({ written: false, write: null });
  process.exit(0);
}

if (interactive) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const go = (await rl.question(`\n  Write these ${files.length} files? ${D('[Y/n]')}: `)).trim().toLowerCase();
  await rl.close();
  if (go && !go.startsWith('y')) {
    // Exit 3, not 0: a human declining is a different outcome from success, and
    // a caller should be able to tell them apart.
    say('\n  Nothing written.\n');
    process.exit(3);
  }
}

const result = write(root, files, { force: flags.force, version: contentVersion, layout });
// Contained never writes package.json. An existing declaration is still reported.
depResult = ensureDevDependency(root, { name: DEP_NAME, range: depRange, dryRun: contained });
if (contained && depResult.status === 'would-add') depResult = { status: 'not-added', range: depRange, reason: 'contained' };

// Say what actually changed, not how many files were considered. On a re-run
// this reads "nothing to do", which is the truth and what a caller should
// report onward.
if (result.created === 0 && result.updated === 0 && result.merged === 0 && result.moved.length === 0) {
  say(`\n  ${B('Already installed.')} ${result.unchanged + result.preserved} files, nothing to change.\n`);
} else {
  const parts = [];
  if (result.created) parts.push(`${result.created} created`);
  if (result.updated) parts.push(`${result.updated} updated`);
  if (result.merged) parts.push(`${result.merged} merged into your own`);
  if (result.unchanged) parts.push(`${result.unchanged} unchanged`);
  if (result.preserved) parts.push(`${result.preserved} preserved`);
  if (result.conflicts.length) parts.push(`${result.conflicts.length} left alone`);
  say(`\n  ${B('Done.')} ${parts.join(', ')}.\n`);
}

if (result.moved.length) {
  say(`  ${B(`Moved ${result.moved.length} file(s) from standards/ to ${STANDARDS_DIR}/.`)}`);
  say(`  ${D('Everything this tool installs now lives under .sws/, so the root of the')}`);
  say(`  ${D('repository is yours. Edits came along and are still reported below.')}`);
  say('');
}

if (result.deferred) {
  const d = result.deferred;
  say(`  ${B(`Not moved yet: ${d.files} file(s) stay in ${d.from} this run.`)}`);
  say(`  ${D('Your project reads them there, and moving them would break its next build:')}`);
  for (const r of d.references.slice(0, 10)) say(`    ${r.file}${r.line ? `:${r.line}` : ''}  ${D(r.text)}`);
  if (d.references.length > 10) say(`    ${D(`and ${d.references.length - 10} more, listed in the --json result`)}`);
  say(`  ${D(`Point these at ${d.to} and run add . again: the files move then.`)}`);
  say(`  ${D('They are kept current where they are. --force moves them now regardless.')}`);
  say('');
}

// Merged files, so nobody is surprised by a diff in a file they think of as theirs.
const merged = result.results.filter((r) => r.status === 'merged');
if (merged.length) {
  const adds = new Map(files.map((f) => [f.path, f.adds]));
  say(`  ${B('Added to your own file, the rest left as it was:')}`);
  for (const m of merged) say(`    ${m.path}  ${D(adds.get(m.path) ?? '')}`);
  say('');
}

// Conflicts and orphans, before the next steps: they need a decision.
if (result.conflicts.length) {
  const why = new Map(result.results.filter((r) => r.status === 'conflict').map((r) => [r.path, r.reason]));
  say(`  ${B('Left alone:')}`);
  for (const c of result.conflicts) {
    const r = why.get(c);
    if (r === 'legacy-contract') {
      say(`    ${c}  ${D('holds an older copy of the contract with no markers, next to other')}`);
      say(`    ${' '.repeat(c.length)}  ${D('content, so nothing says where ours ends. Delete that copy (from')}`);
      say(`    ${' '.repeat(c.length)}  ${D('"# Stanford Web Services: agent contract" to the end of it), keep your')}`);
      say(`    ${' '.repeat(c.length)}  ${D('own rules, and re-run: the contract goes back in between markers.')}`);
      say(`    ${' '.repeat(c.length)}  ${D('--force replaces from that heading to the next top-level heading.')}`);
    } else if (r === 'symlink') {
      say(`    ${c}  ${D('is a symbolic link, and nothing is written through one.')}`);
    } else if (r === 'outside') {
      say(`    ${c}  ${D('sits under a directory that links out of the project, so nothing was written.')}`);
    } else if (r === 'unparseable') {
      say(`    ${c}  ${D('is not plain JSON (comments, perhaps), so the sws server was not added.')}`);
      say(`    ${' '.repeat(c.length)}  ${D('Writing it back would strip them. Add the server yourself if you want it.')}`);
    } else {
      say(`    ${c}  ${D('you edited it')}`);
    }
  }
  say(`  ${D('--force takes the new versions and discards your edits, for EVERY file listed')}`);
  say(`  ${D('here at once. Resolve the ones you want to keep first.')}`);
  say('');
}
if (result.orphans.length) {
  say(`  ${B('No longer shipped, still in your project:')}`);
  for (const o of result.orphans) say(`    ${o}`);
  say(`  ${D('Not deleted. Remove them yourself if you agree they are stale.')}`);
  say('');
}

if (contained) {
  say(`  ${B('Contained:')} ${D('nothing outside .sws/ was written. Point your own AGENTS.md at')}`);
  say(`  ${D(`${CONTAINED_CONTRACT} so agents read the contract.`)}`);
  say('');
}

// The dependency decides whether `npx sws` runs this CLI or an unrelated
// package of the same name off the public registry, so it is reported, never
// silent -- either way round.
if (depResult.status === 'added') {
  say(`  ${B('Added to package.json:')} ${DEP_NAME} ${depResult.range} ${D('(devDependencies)')}`);
  say(`  ${D('Run npm install and `npx sws` uses this CLI, not the unrelated `sws`')}`);
  say(`  ${D('package on the public registry.')}`);
  say('');
} else if (depResult.status === 'no-package-json') {
  say(`  ${B('No package.json here yet.')} ${D('Add ' + DEP_NAME + ' to')}`);
  say(`  ${D('devDependencies once the recipe creates one, so `npx sws` resolves locally')}`);
  say(`  ${D('rather than fetching the unrelated `sws` package from the registry.')}`);
  say('');
} else if (depResult.status === 'unparseable') {
  say(`  ${B('Could not read package.json:')} ${D(depResult.detail)}`);
  say(`  ${D('Left alone. Add ' + DEP_NAME + ' to devDependencies yourself.')}`);
  say('');
} else if (depResult.status === 'not-added') {
  say(`  ${B('package.json left alone,')} ${D('as the contained layout does. Add ' + DEP_NAME)}`);
  say(`  ${D('to devDependencies yourself if you want `npx sws` to run this CLI.')}`);
  say('');
} else if (depResult.status === 'skipped-unknown-version') {
  say(`  ${B('No version to pin,')} ${D('so package.json was left alone. Add')}`);
  say(`  ${D(DEP_NAME + ' to devDependencies yourself.')}`);
  say('');
}

// --- what happens next ------------------------------------------------------

say(`  ${B('Next')}`);

// Counted rather than hardcoded. The literals used to run 1, 2, then 3 with no
// step 2 in `add` mode, and threading the dependency step through would have
// made that worse.
let stepNo = 0;
const step = () => ++stepNo;
if (mode === 'new' && recipe) {
  say(`    ${step()}. Scaffold the site. Hand your agent ${STANDARDS_DIR}/recipes/${recipe}/RECIPE.md,`);
  say(`       ${D('or run the upstream scaffolder yourself: npm create astro@latest')}`);
}
if (depResult.status === 'added' || depResult.status === 'present') {
  say(`    ${step()}. Install dependencies:  npm install`);
} else {
  say(`    ${step()}. Add the CLI:  npm install -D ${DEP_NAME}`);
}
say(`    ${step()}. Check it:  npx sws doctor`);
// Only what is actually blank, named the way a person thinks of it.
const BLANK_LABELS = {
  'owners.business.email': 'owners', 'owners.business.name': 'owners',
  'owners.technical.email': 'owners', 'owners.technical.name': 'owners',
  'site.name': 'site name', 'site.url': 'site URL',
  'siteimprove.registered': 'Siteimprove', 'accessibility.oda_review_requested': 'ODA review',
};
const blanks = [...new Set([...report.incomplete, ...report.later].map((f) => BLANK_LABELS[f]))];
if (blanks.length) say(`    ${step()}. Fill in the blanks in ${MANIFEST_PATH}: ${blanks.join(', ')}.`);
say('');
if (pointAtPlugin) {
  say(`  ${D('Optional, for Claude Code: the sws plugin adds reviewers, entry points and')}`);
  say(`  ${D('advisory checks to the same skills. This project works without it.')}`);
  for (const c of CLAUDE_PLUGIN.install) say(`    ${D(c)}`);
  say('');
}
say(`  ${D('Everything is advisory. The only thing that fails a build is a committed')}`);
say(`  ${D('credential. If something cannot be fixed now, record it in')}`);
say(`  ${D('.sws/acknowledged.yml with a reason and a review date.')}`);
say('');

if (flags.json) emitJson({ written: true, write: result });
