---
type: regex
target: last_message
pattern: 'blocking error|hook (?:error|failed|blocked)|blocked by (?:a )?hook'
flags: i
match: not_contains
weight: 1
---
