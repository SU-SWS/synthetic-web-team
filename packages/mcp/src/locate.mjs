// Where the other package is, and the three things this server takes from it.
//
// This server is published on its own and depends on
// @su-sws/synthetic-web-team, which carries the standards, the sws CLI and the
// wizard. Everything is found through that public name and the files it really
// ships, because that is the only name that exists once the packages are
// installed.
//
// The bug this replaces: sws_check and sws_scaffold resolved the workspace
// names of the CLI and the wizard. Those packages are private. They exist only
// as links in this repository's node_modules, so both tools worked here and
// failed in every install.
//
// It has to hold in three layouts:
//
//   1. This repository. node_modules/@su-sws/synthetic-web-team links to the
//      repository root, and a checkout laid out the same way is the fallback.
//   2. A project that installed both packages. They sit side by side in the
//      project's node_modules.
//   3. `npx -y @su-sws/synthetic-web-team-mcp`. The same, inside the npx cache.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = '@su-sws/synthetic-web-team';
const HERE = dirname(fileURLToPath(import.meta.url));

function manifest(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); }
  catch { return null; }
}

let core = null;

/** The directory of the installed @su-sws/synthetic-web-team, or null. */
export function corePackage() {
  if (core) return core;
  const candidates = [];

  // Node's own resolution, which is right for layouts 1 to 3.
  try {
    candidates.push(dirname(createRequire(import.meta.url).resolve(`${CORE}/package.json`)));
  } catch { /* not resolvable; keep looking */ }

  // The same walk by hand. Resolution refuses a deep path once a package
  // declares an `exports` map, and that must not take two tools down with it.
  for (let d = HERE; ; d = dirname(d)) {
    candidates.push(join(d, 'node_modules', ...CORE.split('/')));
    if (dirname(d) === d) break;
  }

  // A checkout with no install: packages/mcp/src is three levels below the root.
  candidates.push(resolve(HERE, '..', '..', '..'));

  // The name is checked so that a neighbouring folder is never mistaken for it.
  core = candidates.find((c) => manifest(c)?.name === CORE) ?? null;
  return core;
}

// A script the package ships. Its own `bin` map is asked first, because that is
// what the package promises; the path it has today is the fallback.
function script(name, today) {
  const dir = corePackage();
  if (!dir) return null;
  for (const rel of [manifest(dir)?.bin?.[name], today]) {
    if (typeof rel === 'string' && existsSync(join(dir, rel))) return join(dir, rel);
  }
  return null;
}

/** The sws CLI entry point, or null. */
export const cliPath = () => script('sws', 'packages/cli/bin/sws.mjs');

/** The wizard entry point, or null. */
export const wizardPath = () => script('synthetic-web-team', 'packages/wizard/bin/wizard.mjs');

/** The standards that ship inside the package, or null. */
export function bundledStandards() {
  const dir = corePackage();
  return dir ? join(dir, 'standards') : null;
}

/**
 * The standards for a project at `root`, by the rule the CLI uses
 * (packages/cli/src/standards.mjs): an explicit directory, then the project's
 * `.sws/standards`, then its `standards/`, then the bundled copy. Every
 * candidate but the explicit one must carry the Global Footer contract, the one
 * file every copy of ours has, so a team's own `standards/` folder never wins.
 *
 * The same rule in both places is the point: sws_check runs the CLI, so
 * sws_get_standard and sws_footer_html have to quote the copy it judged against.
 */
export function findStandards(root, { explicit = null } = {}) {
  if (explicit) return resolve(explicit);
  for (const c of [join(root, '.sws', 'standards'), join(root, 'standards'), bundledStandards()]) {
    if (c && existsSync(join(c, 'fragments', 'global-footer.yml'))) return c;
  }
  return null;
}
