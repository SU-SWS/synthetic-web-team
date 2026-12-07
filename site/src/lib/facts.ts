// Numbers and names the home page states about this package, READ from the
// repository at build time rather than typed into the page.
//
// Same instinct as the generated Global Footer and the connectors collection:
// one source, rendered, never transcribed. Every count on the page used to be
// typed in, and every one of them went stale (v0.1.0 after five releases, two
// recipes after the third landed, seven patterns after the ninth).
//
// Do NOT resolve from import.meta.url: Astro bundles this module, so at build
// time that points at dist/.prerender/. Walk up from the working directory, as
// footer.ts does.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import YAML from 'yaml';

function findRepoRoot(): string {
  let dir = resolve(process.cwd());
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, '.claude-plugin', 'plugin.json'))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`Could not find the repository root (.claude-plugin/plugin.json) above ${process.cwd()}.`);
}

const ROOT = findRepoRoot();
const at = (...p: string[]) => join(ROOT, ...p);
const dirs = (...p: string[]) =>
  readdirSync(at(...p), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const files = (ext: string, ...p: string[]) =>
  readdirSync(at(...p)).filter((f) => f.endsWith(ext)).sort();

/** The package version. The plugin manifest carries the same one, in lockstep. */
export const version: string = JSON.parse(readFileSync(at('package.json'), 'utf8')).version;

const skills = dirs('skills');
export const skillCount = skills.length;
export const roleCount = skills.filter((s) => s.startsWith('role-')).length;
export const sharedCount = skillCount - roleCount;

export const policyCount = files('.md', 'standards', 'policy').length;
export const patternCount = files('.md', 'standards', 'patterns').length;

/** Recipes that carry machine-checkable acceptance criteria, and the distinct criterion ids across them. */
const recipeIds = dirs('standards', 'recipes');
export const checkedRecipes = recipeIds.filter((r) => existsSync(at('standards', 'recipes', r, 'acceptance.yml')));
export const otherRecipeCount = recipeIds.length - checkedRecipes.length;
const ids = new Set<string>();
for (const r of checkedRecipes) {
  const doc = YAML.parse(readFileSync(at('standards', 'recipes', r, 'acceptance.yml'), 'utf8')) as {
    criteria?: { id: string }[];
  };
  for (const c of doc.criteria ?? []) ids.add(c.id);
}
export const criteriaCount = ids.size;

/** The Claude Code plugin's own parts, from its adapter directory. */
export const entryPoints = dirs('adapters', 'claude', 'skills').map((s) => `/sws:${s}`);
export const reviewers = files('.md', 'adapters', 'claude', 'agents').map((f) => `sws:${f.replace(/\.md$/, '')}`);
