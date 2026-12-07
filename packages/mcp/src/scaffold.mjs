// sws_scaffold: drives the wizard programmatically.
//
// WHY IT DEFAULTS TO A DRY RUN. This is the only tool here that writes to disk,
// and it writes about 46 files. A model that calls it speculatively while
// exploring should get a plan back, not a modified project. So `write` is opt-in
// and the description says so.
//
// It shells out to the wizard binary for the same reason sws_check
// shells out to the CLI: one implementation, so the MCP path and the terminal
// path cannot diverge. The wizard is already agent-shaped -- non-interactive off
// a TTY, `--json`, `--answers`, and it preserves project state on a re-run,
// which is why a re-run reports the manifest rather than the answers it was given.

import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { wizardPath } from './locate.mjs';

const ok = (text) => ({ content: [{ type: 'text', text }] });
const problem = (text) => ({ content: [{ type: 'text', text }], isError: true });

export function scaffold(defaultRoot, { path, answers, editors, write = false, mode = 'new' } = {}) {
  // The wizard ships inside @su-sws/synthetic-web-team. See locate.mjs.
  const bin = wizardPath();
  if (!bin) return problem('Could not locate the wizard. Install @su-sws/synthetic-web-team next to this server.');

  const root = path || defaultRoot;
  if (!existsSync(root)) return problem(`Path does not exist: ${root}`);

  // The wizard reads positionals as [command, dir], so the command must ALWAYS
  // be present. Passing only the directory made it the command -- which used to
  // fall through to 'new' -- and left the directory undefined, so it planned
  // against the server's working directory instead of the target. The wizard now
  // refuses an unknown command outright, so this would be an error rather than a
  // wrong write, but naming it explicitly is still the correct call. Caught by a dry run that
  // reported the wrong path.
  const args = [bin, mode === 'add' ? 'add' : 'init', root, '--json'];
  if (!write) args.push('--dry-run');
  if (editors) args.push('--editors', Array.isArray(editors) ? editors.join(',') : String(editors));
  if (answers) args.push('--answers', typeof answers === 'string' ? answers : JSON.stringify(answers));

  let out;
  try {
    out = execFileSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    // Exit 2 is bad input and still prints JSON on stdout, so prefer that to the
    // exception message.
    out = (err.stdout || '').toString();
    if (!out.trim()) {
      return problem(`Wizard failed: ${(err.stderr || err.message || '').toString().slice(0, 600)}`);
    }
  }

  let r;
  try { r = JSON.parse(out); }
  catch { return problem(`Wizard returned output that is not JSON:\n${out.slice(0, 600)}`); }

  if (!r.ok) {
    return problem(`Wizard rejected the request: ${r.error}${r.detail ? `\n${r.detail}` : ''}`);
  }

  const c = r.counts;
  const head = r.written
    ? (c.created === 0 && c.updated === 0 && !c.merged && !c.moved
      ? `Already installed in ${r.root}. ${c.unchanged + (c.preserved ?? 0)} files, nothing to change.`
      : `Installed into ${r.root}. ${c.created} created, ${c.updated} updated, ${c.unchanged} unchanged` +
        (c.preserved ? `, ${c.preserved} preserved` : '') +
        (c.merged ? `, ${c.merged} merged into the project's own file, which kept its content` : '') + '.' +
        (c.moved ? ` ${c.moved} moved from standards/ to .sws/standards/.` : ''))
    : `DRY RUN. Nothing was written. ${c.files} files would be installed into ${r.root}.` +
      (r.moved?.length ? ` ${r.moved.length} would move from standards/ to .sws/standards/.` : '');

  const parts = [head, ''];

  // `manifest` is newer than some wizards this server can run beside. A result
  // without it reads as a fresh install, which is what that wizard described.
  const kept = r.manifest?.existing === true;
  parts.push(r.tier.tier
    ? `Compliance tier: **${r.tier.tier}**, ${r.tier.because ?? 'no reason recorded'}` +
      (kept ? ' (as recorded in .sws/manifest.yml, which was kept as it is)' : '')
    : 'Compliance tier: **not recorded** in .sws/manifest.yml.');
  for (const w of r.warnings ?? []) parts.push(`Note: ${w}`);
  if (r.manifest?.ignored?.length) {
    parts.push('', '## Answers not recorded',
      '.sws/manifest.yml was kept as it is, and it says otherwise:',
      ...r.manifest.ignored.map((x) => `- ${x.field}: given ${JSON.stringify(x.given)}, recorded ${JSON.stringify(x.recorded)}`),
      '', 'Ask the user which is true. If it is the new answer, edit the file.', '');
  }
  if (r.tier.tier && r.tier.tier !== 'low') {
    parts.push(`This is above a basic static site. A Data Risk Assessment may be required`,
      `before deploy. See .sws/standards/policy/privacy.md and route via`,
      `.sws/standards/policy/escalation.md.`);
  }
  parts.push('');

  if (r.incomplete?.length) {
    parts.push(`## Placeholders, not answers`,
      `These fields in .sws/manifest.yml are unfilled:`,
      ...r.incomplete.map((f) => `- ${f}`),
      ``,
      `**Ask the user for these. Do not invent them.** MinWeb requires a named`,
      `business owner and technical administrator, both with valid Stanford email.`,
      r.written || kept
        ? `Write the answers into .sws/manifest.yml. A re-run keeps that file as it is, so passing them as \`answers\` again would not record them.`
        : `Pass them as \`answers\` when you write, or edit .sws/manifest.yml afterwards.`,
      ``);
  }

  // `update-references` carries the file and line of each reference that is
  // holding a move back. Without them, the caller is told to fix references it
  // has no way to find.
  const refs = (n) => (n.references ?? []).map((x) =>
    `\n    - \`${x.file}${x.line ? `:${x.line}` : ''}\` ${x.text}`).join('');
  parts.push(`## Next`, ...r.next.map((n) =>
    `- **${n.kind}**${n.path ? ` \`${n.path}\`` : ''}${n.command ? ` \`${n.command}\`` : ''}` +
    `${n.skill ? ` skill \`${n.skill}\`` : ''}\n    ${n.why}${refs(n)}`));

  if (!r.written) {
    parts.push('', `To apply this, call again with \`write: true\`.`);
  }
  return ok(parts.join('\n'));
}
