// SessionStart: what state this project is in, and where its rules are.
//
// State, not knowledge. The rules live in AGENTS.md and the standards; this
// names them and reports what `sws doctor` found a moment ago, so a session
// starts from the project's facts and not from a guess. Outside a Stanford Web
// Services project it prints nothing.

import { dirname, join } from 'node:path';
import {
  main, sessionDir, findProject, findContract, runBrief, cliHint, forget, DIALECT,
  clean, list, strings, num, scoreText, unknownText, nextText,
} from './lib.mjs';

// The session waits for this hook, so the report gets a short leash.
const CLI_TIMEOUT_MS = 4000;
const DEADLINE_MS = 6500;

// The same five jobs, by the name each tool gives them.
const JOBS = ['new-site', 'retrofit', 'review', 'fix', 'ship'];
const ENTRY_NAME = {
  claude: (j) => `/sws:${j}`,
  codex: (j) => `$sws:${j}`,
  cursor: (j) => `/sws-${j}`,
  antigravity: (j) => `/sws:${j}`,
  copilot: (j) => `/sws-${j}`,
};
const ENTRY_POINTS = `Entry points: ${JOBS.map(ENTRY_NAME[DIALECT] ?? ENTRY_NAME.claude).join(', ')}.`;

function contractLine(root) {
  const file = findContract(root);
  if (!file) {
    return 'Contract: no AGENTS.md with the sws-agent-contract block was found at or above the project root; `npx @su-sws/synthetic-web-team add .` writes it.';
  }
  const where = dirname(file) === root ? 'AGENTS.md at the project root' : file;
  return `Contract: ${where} (the sws-agent-contract block). Read it now, before your first change, unless its text is already in context.`;
}

function stateLines(brief) {
  const lines = [];
  const c = brief.counts ?? {};
  lines.push(`- Score ${scoreText(brief)}: ${num(c.pass)} pass, ${num(c.fail)} fail, ${num(c.unknown)} unknown, ${num(c.acknowledged)} acknowledged, ${num(c.diverged)} diverged.`);

  const blocking = strings(brief.blocking).slice(0, 5).map((id) => clean(id, 60));
  if (blocking.length) lines.push(`- Blocking: ${blocking.join(', ')}.`);

  const failing = brief.failing ?? {};
  const top = list(failing.top).filter((f) => clean(f.id)).slice(0, 3)
    .map((f) => `${clean(f.id, 60)}${clean(f.read) ? ` (read ${clean(f.read, 160)})` : ''}`);
  if (num(failing.count) || top.length) {
    const count = Math.max(num(failing.count), top.length);
    const more = count - top.length;
    const ids = [...top, ...(more > 0 && top.length ? [`and ${more} more`] : [])].join('; ');
    lines.push(`- Failing (${count})${ids ? `: ${ids}` : ''}.`);
  }

  const unknown = unknownText(brief);
  if (unknown) lines.push(`- Unknown (${num(brief.unknown?.count)}): ${unknown}.`);

  const incomplete = strings(brief.manifest?.incomplete).slice(0, 8).map((f) => clean(f, 40));
  if (incomplete.length) {
    lines.push(`- Manifest fields still placeholders: ${incomplete.join(', ')}. Ask the person for these; never invent them.`);
  }

  const overdue = list(brief.acknowledgements?.overdue).filter((a) => clean(a.check)).slice(0, 4)
    .map((a) => `${clean(a.check, 60)}${clean(a.review_by) ? ` (review by ${clean(a.review_by, 12)})` : ''}`);
  if (overdue.length) lines.push(`- Acknowledgements past review: ${overdue.join(', ')}.`);

  const next = list(brief.next)
    // The fields are already listed above, with the same reminder.
    .map((n) => (n.kind === 'complete-manifest' && incomplete.length
      ? `complete-manifest: ${clean(n.path, 80) || '.sws/manifest.yml'} (the fields above)`
      : nextText(n)))
    .filter(Boolean).slice(0, 3).map((text, i) => `  ${i + 1}. ${text}`);
  if (next.length) lines.push('- Next, in order:', ...next);
  return lines;
}

main('SessionStart', (input) => {
  const root = findProject(sessionDir(input));
  if (!root) return null;

  // After /clear or a compaction the earlier per-file pointers are gone from
  // context, so they may be given once more.
  if (input.source === 'clear' || input.source === 'compact') forget(input.session_id);

  const lines = [];
  const report = runBrief(root, CLI_TIMEOUT_MS);
  if (report.brief) {
    const recipe = clean(report.brief.recipe, 40) ? `, recipe ${clean(report.brief.recipe, 40)}` : '';
    lines.push(`Stanford Web Services project at ${root}${recipe}. State from \`sws doctor\` (advisory):`);
    lines.push(...stateLines(report.brief));
  } else {
    const manifest = join('.sws', 'manifest.yml').split('\\').join('/');
    lines.push(`Stanford Web Services project at ${root} (its record is ${manifest}). ${cliHint(root, report.why, CLI_TIMEOUT_MS)}`);
  }
  lines.push(contractLine(root));
  lines.push(ENTRY_POINTS);
  return lines.join('\n');
}, DEADLINE_MS);
