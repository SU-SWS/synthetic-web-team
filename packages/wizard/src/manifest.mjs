// Reading a project's .sws/manifest.yml without a YAML library.
//
// The installer has no dependencies: it runs from Claude Code's plugin cache,
// which holds no node_modules. So this reads only the handful of fields the
// install report describes, from the shape the installer itself writes: block
// mappings of plain or quoted scalars, indented with spaces.
//
// A person may edit the file by hand, and the rule for anything this reader
// cannot be sure of is the house rule for checks: UNKNOWN, NEVER A GUESS. A
// field written in a form this does not parse (a flow mapping, a block scalar,
// an anchor, a tag) is listed in `unreadable`, never read as blank. A blank
// would send an agent to ask the person for an owner email the file already
// holds, which is the bug this module exists to fix.
//
// scripts/validate-install.mjs holds this reader equal to the `yaml` package on
// every field below, across the template and a set of hand-edited variants.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MANIFEST_PATH = '.sws/manifest.yml';

// The fields the install report reads, by dotted path.
export const MANIFEST_FIELDS = [
  'recipe', 'tier', 'tier_because',
  'site.name', 'site.unit', 'site.purpose', 'site.url',
  'owners.business.name', 'owners.business.email',
  'owners.technical.name', 'owners.technical.email',
  'siteimprove.registered', 'accessibility.oda_review_requested',
];
const WANTED = new Set(MANIFEST_FIELDS);

const UNSUPPORTED = /^[{[|>&*!%@`]/;
const NULLS = new Set(['', '~', 'null', 'Null', 'NULL']);

// One scalar, as written after `key:`. Returns { value } or { unreadable }.
function scalar(rest) {
  const s = rest.trim();
  if (s === '' || s.startsWith('#')) return { value: null };
  if (UNSUPPORTED.test(s)) return { unreadable: true };

  if (s[0] === '"') {
    let i = 1;
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
    if (i >= s.length || !/^\s*(#.*)?$/.test(s.slice(i + 1))) return { unreadable: true };
    try { return { value: JSON.parse(s.slice(0, i + 1)) }; } catch { return { unreadable: true }; }
  }
  if (s[0] === "'") {
    let i = 1;
    for (; i < s.length; i++) {
      if (s[i] !== "'") continue;
      if (s[i + 1] === "'") { i++; continue; }
      break;
    }
    if (i >= s.length || !/^\s*(#.*)?$/.test(s.slice(i + 1))) return { unreadable: true };
    return { value: s.slice(1, i).replace(/''/g, "'") };
  }

  // Plain: a comment starts at whitespace followed by #.
  const plain = s.replace(/\s+#.*$/, '').trim();
  if (NULLS.has(plain)) return { value: null };
  if (/:\s|:$/.test(plain)) return { unreadable: true };
  return { value: plain };
}

/**
 * The wanted fields from manifest text, as a nested object in the manifest's
 * own shape (absent fields are absent), plus the dotted paths of fields that
 * are present but written in a form this reader does not parse.
 */
export function parseManifest(text) {
  const manifest = {};
  const unreadable = [];
  const stack = []; // { indent, key }

  const set = (path, value) => {
    const keys = path.split('.');
    let o = manifest;
    for (const k of keys.slice(0, -1)) o = (o[k] && typeof o[k] === 'object') ? o[k] : (o[k] = {});
    o[keys.at(-1)] = value;
  };

  // The wanted field read last, so a value that wraps onto a further line is
  // reported as unreadable rather than read as its first line only.
  let last = null;

  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const m = line.match(/^( *)(?:"([^"\\]+)"|'([^']+)'|([A-Za-z0-9_.-]+))[ \t]*:(?:[ \t]+(.*))?$/);
    if (!m) {
      const indent = line.match(/^ */)[0].length;
      if (last && indent > last.indent && !/^\s*-(\s|$)/.test(line)) unreadable.push(last.path);
      continue; // sequence items and anything else: not a wanted field
    }

    const indent = m[1].length;
    const key = m[2] ?? m[3] ?? m[4];
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const path = [...stack.map((x) => x.key), key].join('.');
    const rest = m[5] ?? '';

    last = null;
    if (WANTED.has(path)) {
      const r = scalar(rest);
      if (r.unreadable) unreadable.push(path);
      else { set(path, r.value); last = { indent, path }; }
    } else if (UNSUPPORTED.test(rest.trim())) {
      // A parent written as a flow mapping, an anchor or an alias: every
      // wanted field under it is there, in a form this does not read.
      unreadable.push(...MANIFEST_FIELDS.filter((f) => f.startsWith(`${path}.`)));
    }
    // A key with nothing after it on its line opens a nested mapping.
    if (/^\s*(#.*)?$/.test(rest)) stack.push({ indent, key });
  }
  const bad = new Set(unreadable);
  return { manifest, unreadable: MANIFEST_FIELDS.filter((f) => bad.has(f)) };
}

/** The project's manifest, read; null when the project has none. */
export function readManifest(root) {
  const p = join(root, MANIFEST_PATH);
  if (!existsSync(p)) return null;
  let text;
  try { text = readFileSync(p, 'utf8'); } catch { return { manifest: {}, unreadable: [...MANIFEST_FIELDS] }; }
  return parseManifest(text);
}

/** A dotted path's value in a manifest object. */
export function field(manifest, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), manifest);
}

// --- manifest fields still holding placeholders ------------------------------
//
// The six fields the installer reports as `incomplete[]` and `sws doctor
// --format brief` reports as `manifest.incomplete`, defined once, here, and
// imported by both. An unanswered field is written as null, and an unanswered
// site name as the installer's default.
export const DEFAULT_SITE_NAME = 'Example Unit';
const blank = (v) => v == null || String(v).trim() === '';

export function manifestIncomplete(manifest) {
  const m = manifest ?? {};
  const out = [];
  if (blank(m.owners?.business?.email)) out.push('owners.business.email');
  if (blank(m.owners?.business?.name)) out.push('owners.business.name');
  if (blank(m.owners?.technical?.email)) out.push('owners.technical.email');
  if (blank(m.owners?.technical?.name)) out.push('owners.technical.name');
  if (m.site?.name === DEFAULT_SITE_NAME) out.push('site.name');
  if (blank(m.site?.url)) out.push('site.url');
  return out;
}
