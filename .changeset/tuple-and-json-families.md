---
"@queryweave/core": minor
"@queryweave/vue": patch
---

Add the tuple and JSON families from ADR 0011. `param.tuple([...])` (and `tupleParam`) writes one
repeated value per position, decodes each position through its own parameter, and types the value
as a readonly tuple such as `readonly [number, number]`. `param.json()` (and `jsonParam`) holds a
`QueryJsonValue`, writes it with object keys sorted by code unit, and freezes decoded arrays and
objects. `QueryParamKind` gains `"tuple"` and `"json"`, so an exhaustive `switch` over kinds needs a
`default` branch.

A refinement no longer runs when a codec decodes `null` or `undefined`, such as JSON `null`, which
matches the types: a refinement never receives either. The runtime and the Vue binding now compare
tuples and JSON values by content, so an equal value counts as unchanged and does not wake watchers.
