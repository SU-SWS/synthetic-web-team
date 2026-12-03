// `sws prior-art find <query>`: a keyword search over the curated catalog.
//
// What this is, and what it is not. The catalog's value is judgment: an era, a
// rating and a use_for / do_not_use_for split on every entry. This ranks those
// entries by how well they match the words in a query and prints the judgment
// beside each one. It does not read any repository, fetch any page, or decide
// what to borrow. A keyword match says an entry is about the same subject, and
// nothing more.
//
// Two things it does on purpose:
//
//   - A CAUTIONARY ENTRY IS A RESULT. They are recorded so people stop copying
//     them, which only works if a search that would have found the repo also
//     finds the warning. They sort after better-rated entries on a tie, and are
//     never filtered out.
//   - NOTHING FOUND IS AN ANSWER. An entry must match at least half the query's
//     words to be listed. Returning the best of a bad lot would send the reader
//     down the wrong path with a straight face.
//
// Sources, in the lookup order standards/prior-art/README.md gives: the
// harvested patterns in patterns/INDEX.md, the inspected source repos in
// repos.yml, then the live exemplars and tools in catalog.yml. The local scan
// (.sws/prior-art.local.yml) and the live org search are not built, and the
// output says they were not searched.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

const FILES = ['patterns/INDEX.md', 'repos.yml', 'catalog.yml'];
export const NOT_SEARCHED = ['.sws/prior-art.local.yml (local scan, not built yet)', 'live GitHub org search'];

/** The first directory among `candidates` that holds a prior-art catalog. */
export function findCatalog(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const dir = join(c, 'prior-art');
    if (existsSync(join(dir, 'repos.yml')) || existsSync(join(dir, 'catalog.yml'))) return dir;
  }
  return null;
}

// --- loading -----------------------------------------------------------------

const KIND = { repos: 'source repo', live_exemplars: 'live site', tools: 'tool' };
const list = (v) => (v == null ? [] : [].concat(v)).map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean);
const text = (v) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim() || null);

// Every scalar under a value, for fields that are maps or mixed lists (`stack`).
function flatten(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap(flatten);
  if (typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...flatten(x)]);
  return [String(v)];
}

// A YAML file: every top-level list of named entries is a section. Reading by
// shape rather than by a fixed list of keys means a new section in the catalog
// is searched the day it is added. An entry has to carry some of the judgment
// that makes it prior art (an era, a rating, or what it is for): the catalog's
// own `sources:` list is named entries too, and it is bookkeeping.
const JUDGMENT = ['era', 'rating', 'use_for', 'do_not_use_for'];
function loadYaml(dir, file) {
  const doc = YAML.parse(readFileSync(join(dir, file), 'utf8')) || {};
  const families = doc.families && typeof doc.families === 'object' ? doc.families : {};
  const out = [];
  for (const [section, items] of Object.entries(doc)) {
    if (!Array.isArray(items)) continue;
    for (const e of items) {
      if (!e || typeof e !== 'object' || !e.name || !JUDGMENT.some((k) => e[k] != null)) continue;
      const family = e.family ? families[e.family] : null;
      const repo = typeof e.repo === 'string' && e.repo !== 'unknown' ? e.repo : null;
      out.push({
        name: String(e.name),
        kind: KIND[section] ?? section,
        source: `${file}#${section}`,
        url: text(e.url),
        repo,
        ref: text(e.ref ?? e.repo_ref),
        live: text(e.live),
        era: text(e.era) ?? 'unrecorded',
        rating: text(e.rating) ?? 'unrated',
        family: text(e.family),
        lineage: text(e.lineage),
        what: text(e.what ?? e.why_exemplary ?? e.why),
        use_for: list(e.use_for),
        do_not_use_for: list(e.do_not_use_for),
        priority: text(e.priority),
        // Searched, not printed.
        _fields: {
          name: [e.name, ...[e.url, repo].filter(Boolean).map((u) => String(u).replace(/\/+$/, '').split('/').pop())],
          use_for: list(e.use_for),
          tags: [
            ...list(e.tags), e.family, e.kind, e.platform, e.era, e.hosting, e.provenance,
            e.relationship, e.influences, ...flatten(e.stack),
          ].filter(Boolean).map(String),
          description: [
            e.what, e.why_exemplary, e.why, e.note, e.lineage, e.open_question,
            ...list(e.notable), family?.what,
          ].filter(Boolean).map(String),
          do_not_use_for: list(e.do_not_use_for),
        },
      });
    }
  }
  return out;
}

// patterns/INDEX.md: `### <problem>` headings outside code fences, each with
// `- **field**: value` bullets. The file documents its own entry shape inside a
// fence, which is why fences are skipped: that example is not an entry.
function loadPatterns(dir, file) {
  const out = [];
  let fenced = false;
  let cur = null;
  const push = () => {
    if (!cur || !cur.fields.era) return;
    const f = cur.fields;
    const split = (v) => list(v ? v.split(/;\s+/) : []);
    out.push({
      name: cur.name,
      kind: 'harvested pattern',
      source: `${file}`,
      url: null, repo: null, ref: null, live: null,
      era: f.era, rating: f.rating ?? 'unrated',
      family: null, lineage: null,
      what: text(cur.body.join(' ')) ?? (f.from ? `from ${f.from}` : null),
      use_for: split(f.use_for),
      do_not_use_for: split(f.do_not_use_for),
      priority: null,
      _fields: {
        name: [cur.name],
        use_for: split(f.use_for),
        tags: [f.era, f.from].filter(Boolean),
        description: cur.body,
        do_not_use_for: split(f.do_not_use_for),
      },
    });
  };
  for (const line of readFileSync(join(dir, file), 'utf8').split('\n')) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      push();
      cur = h[1].length === 3 ? { name: h[2].trim(), fields: {}, body: [] } : null;
      continue;
    }
    if (!cur) continue;
    const b = /^-\s+\*\*([a-z_]+)\*\*:\s*(.*)$/.exec(line);
    if (b) cur.fields[b[1]] = b[2].trim();
    else if (line.trim()) cur.body.push(line.trim());
  }
  push();
  return out;
}

/** Every entry in the catalog at `dir`, with the files that were read. */
export function loadCatalog(dir) {
  const entries = [];
  const sources = [];
  for (const file of FILES) {
    if (!existsSync(join(dir, file))) continue;
    sources.push(file);
    entries.push(...(file.endsWith('.md') ? loadPatterns(dir, file) : loadYaml(dir, file)));
  }
  return { entries, sources };
}

// --- matching ----------------------------------------------------------------

// What each field is worth. The name and the curator's use_for say what an
// entry is for; a description mentions things in passing. A match in
// do_not_use_for counts for little and is always shown as such, because "we
// have this, and it is the wrong reference for that" is worth knowing.
const WEIGHT = { name: 5, use_for: 4, tags: 3, description: 2, do_not_use_for: 1 };

// Words that carry no subject. `stanford` and `sws` are here because every
// entry is Stanford's and SWS's.
const STOP = new Set(`a an and are as at be by do for from have how i in is it my of on or our that the
this to use used using we what when where which who why with you your stanford sws site sites
website page pages build building make making need want new`.split(/\s+/));

const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// Plural to singular, for words long enough that the result is still a word.
const stem = (w) => (w.length >= 5 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** The words of a query worth matching on, as typed, one per distinct stem. */
export function queryTerms(query) {
  const seen = new Set();
  return words(query)
    // A lone digit stays: "decanter 8" and "decanter 7" are different questions.
    .filter((w) => (w.length > 1 || /\d/.test(w)) && !STOP.has(w))
    .filter((w) => !seen.has(stem(w)) && seen.add(stem(w)));
}

// Equal after stemming, or a prefix when the term is long enough that a prefix
// is the same word ("search" in "searching"), not a different one ("form" in
// "format").
const hit = (term, word) => {
  const t = stem(term);
  return word === t || (t.length >= 5 && word.startsWith(t));
};

const RATING_ORDER = ['exemplary', 'sound', 'dated', 'cautionary'];
const rank = (r) => { const i = RATING_ORDER.indexOf(r); return i === -1 ? RATING_ORDER.length : i; };

/**
 * Rank `entries` against `query`. Returns `{ terms, results, total }`, where
 * `results` is at most `limit` entries and `total` is how many matched.
 */
export function search(entries, query, { limit = 5 } = {}) {
  const terms = queryTerms(query);
  if (!terms.length) return { terms, results: [], total: 0 };
  const need = Math.ceil(terms.length / 2);
  const phrase = terms.map(stem).join(' ');

  const scored = [];
  for (const e of entries) {
    const stems = Object.fromEntries(Object.entries(e._fields).map(([k, v]) => [k, v.flatMap(words).map(stem)]));
    const matched = {};
    let score = 0;
    for (const t of terms) {
      const fields = Object.keys(WEIGHT).filter((k) => stems[k].some((w) => hit(t, w)));
      if (!fields.length) continue;
      matched[t] = fields;
      score += fields.reduce((n, k) => n + WEIGHT[k], 0);
    }
    const n = Object.keys(matched).length;
    if (n < need) continue;
    // The words in order, in the name or in what the curator says it is for.
    if (terms.length > 1 && ['name', 'use_for'].some((k) => stems[k].join(' ').includes(phrase))) score += 5;
    const { _fields, ...shown } = e;
    scored.push({
      ...shown,
      cautionary: e.rating === 'cautionary',
      score,
      matched,
      terms_missing: terms.filter((t) => !matched[t]),
    });
  }

  scored.sort((a, b) =>
    Object.keys(b.matched).length - Object.keys(a.matched).length
    || b.score - a.score
    || rank(a.rating) - rank(b.rating)
    || a.name.localeCompare(b.name));
  return { terms, results: scored.slice(0, limit), total: scored.length };
}

// --- rendering ---------------------------------------------------------------

export const RULE = 'Prior art says how SWS solved a shape of problem. Standards say what to build it with, '
  + 'and win when the two disagree. Neither says why a choice was made or where the org is heading: ask a person.';

const NOTHING = 'No prior art found. That is a legitimate answer: build from the recipe rather than stretching a weak match.';

/** The machine-readable result. One JSON document. */
export function findJson({ query, dir, sources, entries, terms, results, total }) {
  return JSON.stringify({
    query,
    terms,
    catalog: { dir, sources, entries: entries.length, not_searched: NOT_SEARCHED },
    count: total,
    dropped: total - results.length,
    results,
    note: total ? RULE : NOTHING,
  }, null, 2);
}

// `hang` indents every line after the first, so a wrapped bullet reads as one.
const wrap = (s, indent, { hang = '', width = 78 } = {}) => {
  const out = [];
  let line = '';
  const lead = () => indent + (out.length ? hang : '');
  for (const w of String(s).split(/\s+/)) {
    if (line && lead().length + line.length + 1 + w.length > width) { out.push(lead() + line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(lead() + line);
  return out;
};

/** The same result for a person, in the reporting shape the sws-prior-art skill asks for. */
export function findText({ query, dir, sources, entries, terms, results, total }) {
  const L = [''];
  if (!total) {
    L.push(`  No prior art found for "${query}".`);
    L.push('');
    L.push(`  Searched ${entries.length} entries for: ${terms.join(', ')}`);
    L.push(`  in ${dir} (${sources.join(', ')})`);
    L.push('');
    L.push(...wrap('That is a legitimate answer. Build from the recipe rather than stretching a weak match.', '  '));
    L.push(`  Not searched: ${NOT_SEARCHED.join('; ')}.`);
    L.push('');
    return L.join('\n');
  }

  L.push(`  Prior art for "${query}": ${total} of ${entries.length} entries match`);
  L.push('');
  for (const r of results) {
    const rating = r.cautionary ? 'CAUTIONARY' : r.rating;
    L.push(`  ${r.name}   ${r.kind}, era ${r.era}, rated ${rating}`);
    if (r.cautionary) L.push('    Known problems. Recorded so people stop copying it.');
    const where = [r.url, r.repo && r.repo !== r.url ? r.repo : null].filter(Boolean).join('  ');
    if (where) L.push(`    ${where}${r.ref ? `  (ref ${r.ref})` : ''}`);
    if (r.what) L.push(...wrap(r.what, '    '));
    if (r.lineage) L.push(...wrap(`Lineage: ${r.lineage}`, '    '));
    L.push('    Use it for:');
    if (r.use_for.length) for (const u of r.use_for) L.push(...wrap(`- ${u}`, '      ', { hang: '  ' }));
    else L.push('      (nothing recorded)');
    L.push('    Do not use it for:');
    if (r.do_not_use_for.length) for (const u of r.do_not_use_for) L.push(...wrap(`- ${u}`, '      ', { hang: '  ' }));
    else L.push('      (nothing recorded)');
    const how = Object.entries(r.matched).map(([t, f]) => `${t} (${f.join(', ')})`).join('; ');
    L.push(...wrap(`Matched: ${how}${r.terms_missing.length ? `. Not matched: ${r.terms_missing.join(', ')}` : ''}`, '    '));
    L.push(`    Source: ${r.source}`);
    L.push('');
  }
  if (total > results.length) {
    L.push(`  ${total - results.length} more matched. --limit ${total} lists them all.`);
    L.push('');
  }
  L.push(...wrap(RULE, '  '));
  L.push(...wrap('A keyword match means the entry is about the same subject, nothing more. State the era of anything you borrow, and record what you reuse under prior_art in .sws/manifest.yml.', '  '));
  L.push(`  Not searched: ${NOT_SEARCHED.join('; ')}.`);
  L.push('');
  return L.join('\n');
}
