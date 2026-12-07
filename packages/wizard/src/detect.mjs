// Editor detection. Deliberately generous about what counts as evidence, and
// deliberately never authoritative: everything detected is a PRE-CHECKED
// SUGGESTION the person can override. Guessing wrong and writing config for an
// editor somebody does not use is a small harm; failing to offer one they do
// use is a bigger one.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// `emits` lists the files this editor needs BEYOND the universal core.
// Skills come from .agents/skills and .claude/skills, which every entry shares.
export const EDITORS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    localSigns: ['.claude', 'CLAUDE.md'],
    homeSigns: ['.claude'],
    emits: ['CLAUDE.md', '.mcp.json'],
    note: 'reads .claude/skills natively',
  },
  {
    id: 'vscode',
    label: 'VS Code + Copilot',
    localSigns: ['.vscode', '.github/copilot-instructions.md'],
    homeSigns: [],
    emits: ['.github/copilot-instructions.md', '.vscode/mcp.json'],
    note: 'reads .claude/skills by default, so no extra skill copy needed',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    localSigns: ['.cursor'],
    homeSigns: ['.cursor'],
    emits: ['.cursor/rules/sws.mdc', '.cursor/mcp.json'],
    note: 'reads .agents/skills; rules file must be .mdc, not .md',
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    localSigns: ['.codex'],
    homeSigns: ['.codex'],
    emits: ['.codex/config.toml'],
    note: 'reads AGENTS.md and .agents/skills already',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    localSigns: ['.agents/rules', 'GEMINI.md'],
    homeSigns: ['.gemini'],
    emits: ['GEMINI.md', '.agents/mcp_config.json'],
    note: 'ranks GEMINI.md above AGENTS.md, so it needs its own pointer',
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    localSigns: ['.gemini'],
    homeSigns: ['.gemini'],
    emits: ['GEMINI.md'],
    note: 'does not read AGENTS.md natively',
  },
  {
    id: 'zed',
    label: 'Zed',
    localSigns: ['.zed'],
    homeSigns: ['.config/zed'],
    emits: [],
    note: 'reads AGENTS.md and .agents/skills; nothing extra needed',
  },
  {
    id: 'windsurf',
    label: 'Windsurf / Devin',
    localSigns: ['.windsurf', '.devin'],
    homeSigns: ['.codeium'],
    emits: ['.devin/rules/sws.md'],
    note: 'rules extension is .md, not .mdc',
  },
];

export function detect(root = process.cwd()) {
  const home = homedir();
  return EDITORS.map((e) => {
    const local = e.localSigns.filter((s) => existsSync(join(root, s)));
    const global = e.homeSigns.filter((s) => existsSync(join(home, s)));
    return {
      ...e,
      detected: local.length > 0 || global.length > 0,
      evidence: [
        ...local.map((s) => `./${s}`),
        ...global.map((s) => `~/${s}`),
      ],
    };
  });
}

// --- the Claude Code plugin --------------------------------------------------
//
// The same skills also ship as a Claude Code plugin. With the plugin enabled
// AND the copies `install` writes into ~/.claude/skills, Claude Code lists
// every skill twice, from two update channels, and a bare skill name resolves
// to the home copy. So the wizard needs to know whether the plugin is there.
//
// Its name and marketplace, and the commands that install it. The wizard
// reports these and never runs them: installing a plugin changes a person's
// Claude Code setup, which is theirs to change.
export const CLAUDE_PLUGIN = {
  name: 'sws',
  marketplace: 'su-sws',
  id: 'sws@su-sws',
  repository: 'SU-SWS/synthetic-web-team',
  install: [
    'claude plugin marketplace add SU-SWS/synthetic-web-team',
    'claude plugin install sws@su-sws',
  ],
};

/**
 * Is the sws plugin installed in Claude Code, for this person?
 *
 * READ ONLY, AND IT SPAWNS NOTHING. It reads the registry Claude Code keeps of
 * installed plugins, `plugins/installed_plugins.json` under the Claude config
 * directory. `claude plugin list --json` would be the documented route, but it
 * needs the binary on PATH and a child process, and a wizard that runs inside
 * an agent's shell should not start the agent's own CLI to ask a question a
 * file answers.
 *
 * That file is Claude Code's, not ours, and its shape is not a published
 * contract. So every way it can surprise us is an answer rather than a throw,
 * and there are three answers, not two:
 *
 *   true       listed for the whole machine (scope `user` or `managed`)
 *   false      no registry at all, or a registry that does not list it, or one
 *              that lists it for a single project only. A project install does
 *              not cover the person's other projects, so the home copies still
 *              matter and nothing here should suggest retiring them.
 *   'unknown'  the registry is there and could not be read, is not JSON, or
 *              is not shaped the way this expects; or it lists a plugin named
 *              sws from some other marketplace. Guessing either way is worse
 *              than saying so: `false` would recommend installing something
 *              that may be installed, `true` would recommend deleting copies
 *              that may be the only ones.
 *
 * `enabled` comes from `enabledPlugins` in the same directory's settings.json,
 * and is only looked at once the plugin is found. An installed plugin someone
 * switched off delivers no skills, so it must not count as a second copy.
 *
 * `home` and `env` are parameters so this can be pointed at a scratch
 * directory. CLAUDE_CONFIG_DIR relocates the whole config directory and
 * CLAUDE_CODE_PLUGIN_CACHE_DIR the plugins directory inside it; both are
 * honoured, because a detector that only ever read ~/.claude would answer
 * `false` for exactly the people who moved it.
 */
export function detectClaudePlugin({ home = homedir(), env = process.env } = {}) {
  const configDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const registry = join(env.CLAUDE_CODE_PLUGIN_CACHE_DIR || join(configDir, 'plugins'), 'installed_plugins.json');
  const answer = (detected, reason, more = {}) => ({
    id: CLAUDE_PLUGIN.id, detected, reason, version: null, scope: null, enabled: null, registry, ...more,
  });
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  let raw;
  try {
    raw = readFileSync(registry, 'utf8');
  } catch (err) {
    // No file is the ordinary state of a machine with no plugins, or with no
    // Claude Code. Anything else (a directory in its place, no permission) is
    // a registry we could not read, which is not the same as an empty one.
    return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
      ? answer(false, 'no-registry')
      : answer('unknown', 'unreadable');
  }

  let json;
  try { json = JSON.parse(raw); } catch { return answer('unknown', 'unparseable'); }
  if (!isObj(json) || !isObj(json.plugins)) return answer('unknown', 'unexpected-shape');

  const listed = json.plugins[CLAUDE_PLUGIN.id];
  if (listed === undefined) {
    // Same plugin name, another marketplace: a fork, or someone else's `sws`.
    const other = Object.keys(json.plugins).find((k) => k.startsWith(`${CLAUDE_PLUGIN.name}@`));
    return other ? answer('unknown', 'other-marketplace', { found: other }) : answer(false, 'not-listed');
  }

  // One entry per scope it is installed at. A single object is tolerated.
  const entries = Array.isArray(listed) ? listed : [listed];
  if (!entries.length) return answer(false, 'not-listed');
  if (!entries.every((e) => isObj(e) && typeof e.scope === 'string')) return answer('unknown', 'unexpected-shape');

  const text = (v) => (typeof v === 'string' ? v : null);
  const wide = entries.find((e) => e.scope === 'user' || e.scope === 'managed');
  if (!wide) {
    return entries.every((e) => e.scope === 'project' || e.scope === 'local')
      ? answer(false, 'project-scope', { version: text(entries[0].version), scope: entries[0].scope })
      : answer('unknown', 'unexpected-shape');
  }

  let enabled = 'unknown';
  try {
    const flag = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8'))?.enabledPlugins?.[CLAUDE_PLUGIN.id];
    if (flag === true || flag === false) enabled = flag;
  } catch { /* no settings file, or one that is not plain JSON: unknown */ }

  return answer(true, 'listed', { version: text(wide.version), scope: wide.scope, enabled });
}

// Tier derivation. The person is asked about the WORLD, never about MinSec.
// Nobody should have to read a security matrix to start a website.
// What each tier adds, by name. Cumulative: each tier carries the ones below.
// Shared by deriveTier, which works from the interview's answers, and by the
// install report, which on a re-run reads the tier the manifest records.
export const TIER_ADDS = {
  high: [
    'Data Risk Assessment before deployment',
    'administrative access only from a privileged access workstation',
    'PCI DSS, HIPAA, FISMA, or export controls as applicable',
    'everything in the moderate tier',
  ],
  moderate: [
    'Duo two-step for all users and administrators',
    'centralised logging',
    'secure SDLC: security as a design requirement, code review, static analysis',
    'annual developer training',
    'weekly encrypted backups',
  ],
  low: [
    'patch high-severity findings within 7 days, others within 90',
    'monthly vulnerability scanning',
    'quarterly inventory with risk class',
    'quarterly account and privilege review',
    'least-privilege administrative accounts',
  ],
};

export function deriveTier({ collectsPersonalData, authenticates, payments, regulated }) {
  if (payments || regulated) {
    return {
      tier: 'high',
      because: payments ? 'the site handles payments' : 'the site handles regulated data',
      adds: [...TIER_ADDS.high],
    };
  }
  if (collectsPersonalData || authenticates) {
    return {
      tier: 'moderate',
      because: authenticates ? 'the site authenticates users' : 'the site collects personal information',
      adds: [...TIER_ADDS.moderate],
    };
  }
  return {
    tier: 'low',
    because: 'the site shows public information only',
    adds: [...TIER_ADDS.low],
  };
}
