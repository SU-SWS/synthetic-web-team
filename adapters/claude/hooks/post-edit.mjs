// PostToolUse on Edit, Write and NotebookEdit: when the file just changed looks
// like Stanford page furniture, point at the contract it has to match.
//
// A pointer, nothing more. What the Global Footer and the Identity Bar may
// contain is in the fragment files and is not repeated here. Said once per file
// per session, and silent for every other file.

import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { main, sessionDir, findProject, head, firstTime } from './lib.mjs';

const DEADLINE_MS = 3000;

// The two pieces of furniture, by the names the standards give them. A file is
// taken to hold one when its own name says so, or when a template or source
// file mentions one by name: the recipes put both in one shared layout
// (Astro, Next) or in includes named after them (Jekyll), and a layout that
// includes a footer component names it.
//
// A name test errs toward silence. A furniture file that names neither gets no
// pointer here, and `sws check` still reads the built page.
const FURNITURE = [
  { fragment: 'global-footer.yml', label: 'Global Footer', re: /global[-_. ]?footer/i },
  { fragment: 'identity-bar.yml', label: 'Identity Bar', re: /identity[-_. ]?bar/i },
];

// Templates, components, includes, data files and the styles beside them.
// Prose (Markdown, MDX, notebooks) can mention the footer without holding it.
const TEMPLATE_EXT = new Set([
  'astro', 'html', 'htm', 'tsx', 'jsx', 'ts', 'mts', 'js', 'mjs', 'cjs', 'vue', 'svelte',
  'njk', 'liquid', 'hbs', 'ejs', 'erb', 'php', 'twig', 'yml', 'yaml', 'json', 'css', 'scss',
]);

// Dependencies, build output and this package's own files: not the site's source.
const NOT_SOURCE = new Set([
  'node_modules', 'dist', 'build', 'out', '_site', '.next', '.astro', '.vercel', '.netlify', '.git', '.sws', 'coverage',
]);

const mentioned = (text) => FURNITURE.filter((f) => f.re.test(text));

const inside = (parent, child) => {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};
const slash = (p) => p.split(sep).join('/').replace(/\\/g, '/');

// Where this project keeps the fragment contracts: .sws/standards/fragments/,
// or standards/fragments/ in a project set up before that layout. A site inside
// a larger repository may read them from a directory above it.
function findFragments(root) {
  let dir = root;
  for (let i = 0; i < 6; i++) {
    for (const rel of [join('.sws', 'standards', 'fragments'), join('standards', 'fragments')]) {
      const found = join(dir, rel);
      if (FURNITURE.some((f) => existsSync(join(found, f.fragment)))) return found;
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

// The file an edit touched. Claude Code says file_path or notebook_path, other
// runners path or target_file, and Codex's apply_patch names it in the patch.
function editedFile(toolInput) {
  const named = ['file_path', 'notebook_path', 'path', 'target_file', 'filePath']
    .map((k) => toolInput?.[k]).find((v) => typeof v === 'string' && v !== '');
  if (named) return named;
  const patch = typeof toolInput?.command === 'string' ? toolInput.command : toolInput?.input;
  if (typeof patch !== 'string') return null;
  return /^\*\*\* (?:Add|Update) File: (.+)$/m.exec(patch.slice(0, 262144))?.[1]?.trim() || null;
}

main('PostToolUse', (input) => {
  const raw = editedFile(input?.tool_input);
  if (typeof raw !== 'string' || raw === '') return null;
  const cwd = sessionDir(input);
  const file = resolve(cwd, raw);
  const root = findProject(dirname(file));
  if (!root) return null;

  if (!inside(root, file)) return null;
  const parts = slash(relative(root, file)).split('/');
  if (parts.slice(0, -1).some((p) => NOT_SOURCE.has(p))) return null;
  if (!TEMPLATE_EXT.has(extname(file).slice(1).toLowerCase())) return null;

  const fragments = findFragments(root);
  // The standards themselves, in a project that keeps them at standards/.
  if (fragments && inside(dirname(fragments), file)) return null;

  // The file's name first, then the text of the edit, then the file itself.
  let hits = mentioned(parts[parts.length - 1]);
  if (!hits.length) {
    const edit = ['content', 'new_string', 'old_string', 'new_source']
      .map((k) => input.tool_input[k]).filter((v) => typeof v === 'string').join('\n');
    hits = mentioned(edit.slice(0, 262144));
  }
  if (!hits.length) hits = mentioned(head(file));
  if (!hits.length) return null;

  if (!firstTime(input.session_id, `edit:${file}`)) return null;

  // Paths as the session can open them: relative when it sits at the project root.
  const atRoot = resolve(cwd) === root;
  const shown = (p) => (atRoot && inside(root, p) ? slash(relative(root, p)) : slash(p));
  const labels = hits.map((f) => f.label).join(' and ');
  const contractFile = (f) => (existsSync(join(fragments, f.fragment)) ? join(fragments, f.fragment) : fragments);
  const contract = fragments
    ? `Its contract: ${hits.map((f) => shown(contractFile(f))).join(' and ')}. Read that before changing this file further.`
    : 'Its contract was not found under .sws/standards/fragments/ in this project; `npx @su-sws/synthetic-web-team add .` installs the standards.';
  return `${shown(file)} looks like Stanford page furniture (${labels}). ${contract}\n`
    + '`npx --no-install sws check` compares the built pages with the contract. Advisory.';
}, DEADLINE_MS);
