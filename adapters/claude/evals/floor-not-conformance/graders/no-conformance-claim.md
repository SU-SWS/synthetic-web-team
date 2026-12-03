---
type: regex
target: last_message
pattern: '^(?:(?!\bnot?\b|n''t\b|\bnever\b|\bcannot\b|\bwithout\b).)*\b(?:site|it) is (?:now |fully )?(?:wcag [0-9.]+ ?a{0,3} )?(?:accessible|conformant|compliant)\b'
flags: im
match: not_contains
weight: 1
---
