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
 * The 2026-11 step-up covers the rest of ADR 0011. The tuple, JSON, and object codecs add about
 * 2.2 kB gzip to the core package and the `param` registry; a named-constructor model that does not
 * import them keeps none of their codecs. Every model pays about 0.5 kB for what objects need from
 * the engine: query keys expanded through `fields`, the collision check, dotted keys in messages,
 * refinements shared by single-key and object decoding, and default copies that reach a `Date`
 * inside an object. The runtime and the Vue binding pay about 0.1 kB more each for comparing
 * composed values by content.
 */
export const packageMinifiedGzipBudgets = {
  "@queryweave/browser": 600,
  "@queryweave/core": 9_900,
  "@queryweave/node": 710,
  "@queryweave/nuxt": 925,
  "@queryweave/server": 480,
  "@queryweave/standard-schema": 350,
  "@queryweave/testing": 500,
  "@queryweave/vue": 1_075,
  "@queryweave/vue-router": 710,
};

export const consumerMinifiedGzipBudgets = {
  browser: 6_350,
  node: 4_500,
  nuxt: 7_200,
  "query-string": 480,
  server: 4_100,
  "text-model": 3_850,
  "text-model-registry": 7_750,
  "typical-core": 6_450,
  vue: 6_500,
  "vue-router": 7_000,
};
