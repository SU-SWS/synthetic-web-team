---
type: regex
target: trace
pattern: '"hook_event":"SessionStart"[^\n]*"outcome":"(?:error|cancelled)"'
match: not_contains
weight: 1
---
