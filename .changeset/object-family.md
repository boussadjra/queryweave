---
"@queryweave/core": minor
"@queryweave/server": minor
"@queryweave/vue": patch
---

Add the object family from ADR 0011. `param.object({ ... })` (and `objectParam`) reads one query
key per field, the object's key and the field name joined with a dot (`?price.min=10&price.max=50`),
and nests: a field can be a list, a tuple, or another object. Issues keep the object's key and
continue the path, decoded objects are frozen, and each field equal to its own default is omitted.
`QueryParamKind` gains `"object"`, and `QueryParamBase` gains an optional `fields` record.

`QueryModel` gains `queryKeys(key?)`, the query keys the model manages, expanded through objects.
The runtime, `remove`, `reset`, and `createQueryUrl` use it, so an undeclared key such as
`price.currency` is preserved like any other unmanaged key. `defineQueryModel` rejects two
definitions that claim the same query key. A hand-written `QueryModel` needs the new method.
