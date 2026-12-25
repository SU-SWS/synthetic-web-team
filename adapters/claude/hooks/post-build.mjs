// PostToolUse on Bash, after a build command: what `sws doctor` makes of the
// build that just finished, and the step it lists next.
//
// A nudge toward the check, never a reason to stop. Claude Code's PostToolUse
// does not fire for a failed command; other runners' does, with the exit code
// in the output, and a failed build gets nothing from this.

import { resolve } from 'node:path';
import {
  main, sessionDir, findProject, runBrief, cliHint, firstTime, exitCode,
  clean, list, strings, num, scoreText, unknownText, nextText,
} from './lib.mjs';

// The build itself took longer than this, so the report may too.
const CLI_TIMEOUT_MS = 6000;
const DEADLINE_MS = 8500;

// The "if" filters in hooks.json are best effort and deliberately loose (one
// per tool, with wildcards), so the command is checked again here. One pattern
// per spelling the recipes and the CLI's own next[] use, tested against each
// part of a compound command.
const RUNNER = '(?:(?:npx|pnpx|bunx|npm|pnpm|yarn|bun)\\b[^;&|]*?\\s)?';
const BUILDS = [
  /^(?:npm|pnpm)\s+run\s+build(?=\s|$)/,
  /^pnpm\s+build(?=\s|$)/,
  /^yarn\s+(?:run\s+)?build(?=\s|$)/,
  new RegExp(`^${RUNNER}(?:astro|next)\\s+build(?=\\s|$)`),
  /^(?:bundle\s+exec\s+)?jekyll\s+build(?=\s|$)/,
  /^quarto\s+render(?=\s|$)/,
];

// Steps that belong to the project as a whole, not to this build. The session
// start note carries them; repeating them after every build is noise.
const NOT_ABOUT_THE_BUILD = new Set([
  'create-manifest', 'complete-manifest', 'review-acknowledgement', 'update-standards', 'confirm-manual', 'verify',
]);

// The directory the build ran in when the command was a build, or null when it
// was not. `cd site && npm run build` builds in site/, wherever the session is.
function buildDir(command, cwd) {
  let dir = cwd;
  for (const part of command.split(/&&|\|\||[;|&\n]/)) {
    const text = part.trim()
      .replace(/^[({]\s*/, '')
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)*/, '');
    const cd = /^cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(text);
    if (cd) { dir = resolve(dir, cd[1] ?? cd[2] ?? cd[3]); continue; }
    if (BUILDS.some((re) => re.test(text))) return dir;
  }
  return null;
}

main('PostToolUse', (input) => {
  const command = input?.tool_input?.command;
  if (typeof command !== 'string' || command === '') return null;
  // A background build has not finished, and an interrupted one did not.
  if (input.tool_input.run_in_background === true) return null;
  if (input.tool_response?.interrupted === true || input.tool_response?.backgroundTaskId) return null;
  const code = exitCode(input);
  if (code !== null && code !== 0) return null;

  const cwd = sessionDir(input);
  const dir = buildDir(command, cwd);
  if (!dir) return null;
  const root = findProject(dir) ?? findProject(cwd);
  if (!root) return null;

  // Two filters can match one command; only one of the two speaks.
  if (input.tool_use_id && !firstTime(input.session_id, `build:${input.tool_use_id}`)) return null;

  const opening = `Build finished in the Stanford Web Services project at ${root}.`;
  const report = runBrief(root, CLI_TIMEOUT_MS);
  if (!report.brief) {
    return `${opening} Nothing has checked this build. ${cliHint(root, report.why, CLI_TIMEOUT_MS)} Advisory.`;
  }

  const brief = report.brief;
  const state = [`score ${scoreText(brief)}`];
  const blocking = strings(brief.blocking).slice(0, 3).map((id) => clean(id, 60));
  if (blocking.length) state.push(`blocking: ${blocking.join(', ')}`);
  const failing = brief.failing ?? {};
  if (num(failing.count)) {
    const ids = list(failing.top).map((f) => clean(f.id, 60)).filter(Boolean).slice(0, 3);
    const more = num(failing.count) - ids.length;
    state.push(`${num(failing.count)} failing${ids.length ? `: ${ids.join(', ')}` : ''}${more > 0 ? ` and ${more} more` : ''}`);
  } else {
    state.push('0 failing');
  }
  if (num(brief.unknown?.count)) {
    const why = unknownText(brief);
    state.push(`${num(brief.unknown.count)} unknown${why ? ` (${why})` : ''}`);
  }

  const lines = [`${opening} \`sws doctor\` now reports ${state.join('; ')}.`];
  // A report that still asks for a build, straight after one, means the build
  // left nothing the CLI could find. Say that; do not send the reader round again.
  const unbuilt = list(brief.next).find((n) => n.kind === 'build');
  if (unbuilt) {
    const why = clean(unbuilt.why, 100).replace(/\.$/, '');
    lines.push(`The CLI still finds no build output after this build${why ? ` (${why})` : ''}.`);
  }
  const next = list(brief.next).filter((n) => n.kind !== 'build' && !NOT_ABOUT_THE_BUILD.has(n.kind))
    .map((n) => nextText(n)).filter(Boolean).slice(0, 2);
  if (next.length) lines.push(`Suggested next: ${next.join(' Then: ')}`);
  lines.push('Advisory: a report, not a gate.');
  return lines.join('\n');
}, DEADLINE_MS);
