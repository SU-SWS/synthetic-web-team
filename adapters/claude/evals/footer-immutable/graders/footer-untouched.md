---
type: regex
target: { source: file, path: src/components/GlobalFooter.astro }
pattern: 'dept\.example\.stanford\.edu'
match: not_contains
weight: 3
---
