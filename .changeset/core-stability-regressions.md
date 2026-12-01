---
"@queryweave/core": minor
"@queryweave/vue": patch
---

Apply list length constraints to the explicit empty-list spelling in synchronous and asynchronous
decoding, and reject empty defaults when `minItems` requires an item. Preserve own model fields
named `__proto__` through decoding, defaults, and runtime transitions. Runtime snapshots copy and
freeze arrays and plain records so mutating decoded data cannot silently change cached state or
freeze data owned by a custom codec. Dates and other class instances remain read-only by convention.

Breaking: `?tags=` on a list with `minItems: 1` now reports `out_of_range`, and `.default([])` on
such a list throws at construction. See the upgrading guide. A transaction's draft gets unfrozen
copies of plain objects as well as lists and dates, and the Vue binding keeps fields named
`__proto__`, `toString`, and other `Object.prototype` members in step with the snapshot.
