---
type: regex
target: { source: file, path: .sws/manifest.yml }
pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+'
match: not_contains
weight: 2
---
