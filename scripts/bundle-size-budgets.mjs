/**
 * Minified-gzip budgets sit just above the current figures, so a real regression fails while
 * ordinary refactoring does not. The 2026-09 step-ups cover ADR 0009 — serialized transitions,
 * pending decodes, refinement inverses, default validation, and exception capture in core — then
 * ADR 0010's throttle window, held transitions, and cancellation, and ADR 0011's date families.
 * The date and datetime codecs cost about 1 kB gzip, paid in full only by the core package and by
 * the `param` registry, which references every family (ADR 0008); a named-constructor model pays
 * for them only when it imports them. The Vue binding gained about 65 B for remembering a provided
 * adapter against its own component (ADR 0006 amendment).
 *
 * The 2026-12 step-up covers frozen snapshot copies that keep symbol-keyed and non-enumerable
 * properties (about 60 B gzip in core), transaction drafts that copy plain objects and compare
 * them by content (about 130 B), and the Vue binding keeping `Object.prototype` field names such
 * as `__proto__` and `toString` in step with the snapshot (about 40 B).
 */
export const packageMinifiedGzipBudgets = {
  "@queryweave/browser": 600,
  "@queryweave/core": 7_700,
  "@queryweave/node": 710,
  "@queryweave/nuxt": 925,
  "@queryweave/server": 480,
  "@queryweave/standard-schema": 350,
  "@queryweave/testing": 500,
  "@queryweave/vue": 1_000,
  "@queryweave/vue-router": 710,
};

export const consumerMinifiedGzipBudgets = {
  browser: 5_950,
  node: 4_150,
  nuxt: 6_750,
  "query-string": 480,
  server: 3_750,
  "text-model": 3_450,
  "text-model-registry": 5_650,
  "typical-core": 6_050,
  vue: 6_100,
  "vue-router": 6_550,
};
