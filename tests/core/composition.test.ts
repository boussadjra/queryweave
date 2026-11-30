import {
  defineQueryModel,
  formatQueryString,
  jsonParam,
  objectParam,
  param,
  tupleParam,
  type QueryIssueCode,
  type QueryJsonValue,
  type QueryParamBase,
} from "@queryweave/core";
import { describe, expect, it } from "vitest";

function codes(issues: readonly { code: QueryIssueCode }[]): readonly QueryIssueCode[] {
  return issues.map((issue) => issue.code);
}

describe("tuple", () => {
  const model = defineQueryModel({
    range: param.tuple([param.integer(), param.integer()]).optional(),
  });

  it("writes one repeated value per position, in order", () => {
    const result = model.decode("?range=10&range=50");
    expect(result).toMatchObject({ ok: true, value: { range: [10, 50] }, issues: [] });
    expect(formatQueryString(model.encode({ range: [10, 50] }))).toBe("range=10&range=50");
  });

  it("decodes each position through its own parameter", () => {
    const mixed = defineQueryModel({
      cell: param.tuple([param.choice(["a", "b"]), param.text(), param.boolean()]),
    });
    expect(mixed.decode("?cell=b&cell=x%2Cy&cell=yes")).toMatchObject({
      ok: true,
      value: { cell: ["b", "x,y", true] },
    });
  });

  it("reports each missing position with its path and fails the tuple", () => {
    const result = model.decode("?range=10");
    expect(result.ok && result.value.range).toBeUndefined();
    expect(result.issues).toMatchObject([{ key: "range", code: "missing", path: ["range", 1] }]);

    const three = defineQueryModel({
      point: param.tuple([param.number(), param.number(), param.number()]),
    });
    const short = three.decode("?point=1");
    expect(short.ok).toBe(false);
    expect(short.issues.map((issue) => issue.path)).toStrictEqual([
      ["point", 1],
      ["point", 2],
    ]);
  });

  it("drops extra values with an issue and keeps the tuple", () => {
    const result = model.decode("?range=1&range=2&range=3&range=4");
    expect(result.ok && result.value.range).toStrictEqual([1, 2]);
    expect(result.issues).toMatchObject([
      {
        key: "range",
        code: "unexpected_multiple_values",
        input: ["3", "4"],
        path: ["range", 2],
      },
    ]);
  });

  it("recovers the whole tuple when any position fails, reporting every failure", () => {
    const defaulted = defineQueryModel({
      range: param.tuple([param.integer(), param.integer({ max: 100 })]).default([0, 100]),
    });
    const result = defaulted.decode("?range=x&range=500");
    expect(result.ok && result.value.range).toStrictEqual([0, 100]);
    expect(result.issues).toMatchObject([
      { code: "invalid", path: ["range", 0] },
      { code: "out_of_range", path: ["range", 1] },
    ]);
  });

  it("applies each position's empty-value rule", () => {
    const empty = model.decode("?range=&range=5");
    expect(codes(empty.issues)).toStrictEqual(["empty"]);
    expect(empty.issues[0]?.path).toStrictEqual(["range", 0]);

    const nullable = defineQueryModel({
      range: param.tuple([param.integer().nullable(), param.integer()]),
    });
    const decoded = nullable.decode("?range=&range=5");
    expect(decoded).toMatchObject({ ok: true, value: { range: [null, 5] }, issues: [] });
    expect(formatQueryString(nullable.encode({ range: [null, 5] }))).toBe("range=&range=5");
  });

  it("omits a tuple equal to its default", () => {
    const defaulted = defineQueryModel({
      range: param.tuple([param.integer(), param.integer()]).default([0, 100]),
    });
    expect(defaulted.encode({ range: [0, 100] })).toStrictEqual([]);
    expect(defaulted.decode("")).toMatchObject({ ok: true, value: { range: [0, 100] } });
    expect(formatQueryString(defaulted.encode({ range: [0, 50] }))).toBe("range=0&range=50");
  });

  it("round-trips through a refinement", () => {
    const ordered = defineQueryModel({
      range: param.tuple([param.integer(), param.integer()]).refine({
        refine: (value) =>
          value[0] <= value[1]
            ? { ok: true, value }
            : { ok: false, issues: [{ message: "The range is reversed." }] },
      }),
    });
    expect(ordered.decode("?range=5&range=1")).toMatchObject({
      ok: false,
      issues: [{ code: "validation_failed" }],
    });
    expect(ordered.normalize("?range=1&range=5")).toStrictEqual([
      ["range", "1"],
      ["range", "5"],
    ]);
  });

  it("decodes asynchronous positions", async () => {
    const asyncModel = defineQueryModel({
      pair: param.tuple([
        param.integer().refine({ async: true, refine: async (value) => ({ ok: true, value }) }),
        param.text(),
      ]),
    });
    expect(codes(asyncModel.decode("?pair=1&pair=a").issues)).toStrictEqual(["async_required"]);
    await expect(asyncModel.decodeAsync("?pair=1&pair=a")).resolves.toMatchObject({
      ok: true,
      value: { pair: [1, "a"] },
    });
    await expect(asyncModel.decodeAsync("?pair=1")).resolves.toMatchObject({
      ok: false,
      issues: [{ code: "missing", path: ["pair", 1] }],
    });
  });

  it("rejects positions that cannot be assigned unambiguously", () => {
    expect(() => tupleParam([])).toThrow("at least one position");
    expect(() => param.tuple([param.list(param.text())])).toThrow("cannot sit inside a tuple");
    expect(() => param.tuple([param.tuple([param.text()])])).toThrow("cannot sit inside a tuple");
    expect(() => param.tuple([param.object({ a: param.text().optional() }) as never])).toThrow(
      "cannot sit inside a tuple",
    );
    expect(() => param.list(param.tuple([param.text()]))).toThrow("repeated values");
    expect(() => param.tuple([param.integer().optional() as never])).toThrow("is optional");
    expect(() => param.tuple([param.integer().default(1) as never])).toThrow("is defaulted");
    expect(() => param.tuple([param.text()]).nullable()).toThrow("repeated values");
  });

  it("refuses to write a value of the wrong length", () => {
    expect(() => model.encode({ range: [1] as never })).toThrow("tuple of 2 values");
  });
});

describe("json", () => {
  const model = defineQueryModel({ view: param.json().optional() });

  it("decodes any JSON value", () => {
    const query = `?view=${encodeURIComponent('{"columns":["name","price"],"dense":true}')}`;
    expect(model.decode(query)).toMatchObject({
      ok: true,
      value: { view: { columns: ["name", "price"], dense: true } },
      issues: [],
    });
    for (const raw of ["null", "0", "-1.5", '"text"', "[]", "{}", "false"]) {
      expect(model.decode(`?view=${encodeURIComponent(raw)}`).ok).toBe(true);
    }
  });

  it("writes sorted object keys without whitespace, so equal values share a URL", () => {
    const first = model.encode({ view: { b: 1, a: { d: [1, { z: null, y: 2 }], c: "x" } } });
    expect(first).toStrictEqual([["view", '{"a":{"c":"x","d":[1,{"y":2,"z":null}]},"b":1}']]);
    expect(model.normalize(`?view=${encodeURIComponent('{ "b": 1, "a": 2 }')}`)).toStrictEqual([
      ["view", '{"a":2,"b":1}'],
    ]);
    expect(formatQueryString(model.encode({ view: { columns: ["name", "price"] } }))).toBe(
      "view=%7B%22columns%22%3A%5B%22name%22%2C%22price%22%5D%7D",
    );
  });

  it("sorts keys by code unit", () => {
    expect(model.encode({ view: { b: 1, B: 2, "10": 3, "9": 4, é: 5 } })).toStrictEqual([
      ["view", '{"10":3,"9":4,"B":2,"b":1,"é":5}'],
    ]);
  });

  it("freezes decoded structures", () => {
    const result = model.decode(`?view=${encodeURIComponent('{"list":[1,{"a":1}]}')}`);
    const view = result.ok ? result.value.view : undefined;
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen((view as { list: unknown[] }).list)).toBe(true);
    expect(Object.isFrozen((view as { list: unknown[] }).list[1])).toBe(true);
  });

  it("keeps a __proto__ key as an ordinary key", () => {
    const raw = '{"__proto__":{"polluted":true}}';
    const result = model.decode(`?view=${encodeURIComponent(raw)}`);
    const view = (result.ok ? result.value.view : undefined) as Record<string, unknown>;
    expect(Object.getPrototypeOf(view)).toBe(Object.prototype);
    expect(Object.hasOwn(view, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(model.encode({ view: view as QueryJsonValue })).toStrictEqual([["view", raw]]);
  });

  it("reports malformed JSON as invalid and recovers", () => {
    const defaulted = defineQueryModel({ view: param.json().default({ mode: "grid" }) });
    for (const raw of ["{", "{'a':1}", "undefined", "NaN", "1e400"]) {
      const result = defaulted.decode(`?view=${encodeURIComponent(raw)}`);
      expect(result.ok && result.value.view).toStrictEqual({ mode: "grid" });
      expect(codes(result.issues)).toStrictEqual(["invalid"]);
    }
    expect(codes(model.decode("?view=").issues)).toStrictEqual(["empty"]);
  });

  it("does not hand a top-level null to a refinement", async () => {
    const refine = (value: Exclude<QueryJsonValue, null>) =>
      typeof value === "object" && !Array.isArray(value)
        ? { ok: true as const, value }
        : { ok: false as const, issues: [{ message: "not an object" }] };
    const narrowed = defineQueryModel({ view: param.json().refine({ refine }).optional() });
    expect(narrowed.decode("?view=null")).toMatchObject({ ok: true, value: { view: null } });
    expect(narrowed.decode("?view=1")).toMatchObject({
      ok: true,
      value: { view: undefined },
      issues: [{ code: "validation_failed" }],
    });
    await expect(narrowed.decodeAsync("?view=null")).resolves.toMatchObject({
      ok: true,
      value: { view: null },
    });
  });

  it("normalizes negative zero", () => {
    expect(model.normalize("?view=-0")).toStrictEqual([["view", "0"]]);
    expect(model.encode({ view: [-0] })).toStrictEqual([["view", "[0]"]]);
  });

  it("omits a value equal to its default regardless of key order", () => {
    const defaulted = defineQueryModel({ view: param.json().default({ a: 1, b: 2 }) });
    expect(defaulted.encode({ view: { b: 2, a: 1 } })).toStrictEqual([]);
  });

  it.each([
    ["undefined", { a: undefined }],
    ["a function", { a: () => 1 }],
    ["a symbol", [Symbol("x")]],
    ["a bigint", [1n]],
    ["a non-finite number", { a: Number.POSITIVE_INFINITY }],
    ["a Date object", { at: new Date(0) }],
    ["a Map object", new Map()],
    ["undefined", Array.from({ length: 2 })],
  ])("throws when asked to write %s", (description, value) => {
    expect(() => model.encode({ view: value as never })).toThrow(description);
  });

  it("throws for a circular structure", () => {
    const cycle: Record<string, unknown> = {};
    cycle["self"] = cycle;
    expect(() => model.encode({ view: cycle as never })).toThrow("circular");
    const shared = { a: 1 };
    expect(model.encode({ view: [shared, shared] })).toStrictEqual([["view", '[{"a":1},{"a":1}]']]);
  });

  it("sits inside lists and tuples", () => {
    const listed = defineQueryModel({
      items: param.list(jsonParam()).default([]),
      pair: param.tuple([param.text(), param.json()]).optional(),
    });
    const query = `?items=${encodeURIComponent('{"id":1}')}&items=${encodeURIComponent("[2]")}&pair=a&pair=null`;
    expect(listed.decode(query)).toMatchObject({
      ok: true,
      value: { items: [{ id: 1 }, [2]], pair: ["a", null] },
    });
  });
});

describe("object", () => {
  const price = param.object({
    min: param.integer().optional(),
    max: param.integer().optional(),
  });
  const model = defineQueryModel({ page: param.integer().default(1), price });

  it("reads one dotted key per field", () => {
    const result = model.decode("?price.min=10&price.max=50");
    expect(result).toMatchObject({ ok: true, value: { page: 1, price: { min: 10, max: 50 } } });
    expect(formatQueryString(model.encode({ page: 1, price: { min: 10, max: 50 } }))).toBe(
      "price.min=10&price.max=50",
    );
  });

  it("manages a fixed set of query keys", () => {
    expect(model.keys()).toStrictEqual(["page", "price"]);
    expect(model.queryKeys()).toStrictEqual(["page", "price.min", "price.max"]);
    expect(model.queryKeys("price")).toStrictEqual(["price.min", "price.max"]);
    expect(model.queryKeys("page")).toStrictEqual(["page"]);
  });

  it("materializes when none of its keys is present", () => {
    expect(model.decode("")).toMatchObject({
      ok: true,
      value: { page: 1, price: { min: undefined, max: undefined } },
      issues: [],
    });
    expect(model.defaults()).toStrictEqual({ page: 1, price: { min: undefined, max: undefined } });
    expect(price.presence).toBe("default");
  });

  it("omits each field equal to its own default, in field order", () => {
    const sorted = defineQueryModel({
      filter: param.object({
        sort: param.choice(["name", "price"]).default("name"),
        size: param.integer().default(20),
        q: param.text().optional(),
      }),
    });
    expect(sorted.encode({ filter: { sort: "name", size: 20, q: undefined } })).toStrictEqual([]);
    expect(
      formatQueryString(sorted.encode({ filter: { q: "lamp", size: 50, sort: "name" } })),
    ).toBe("filter.size=50&filter.q=lamp");
  });

  it("reports field issues under the object's key with a continued path", () => {
    const result = model.decode("?price.min=ten");
    expect(result.ok && result.value.price).toStrictEqual({ min: undefined, max: undefined });
    expect(result.issues).toMatchObject([
      { key: "price", code: "invalid", path: ["price", "min"], input: ["ten"] },
    ]);
    expect(result.issues[0]?.message).toContain('"price.min"');
  });

  it("reports each missing required field and fails", () => {
    const required = defineQueryModel({
      size: param.object({ width: param.integer(), height: param.integer() }),
    });
    expect(required.params.size.presence).toBe("required");
    const result = required.decode("?size.width=3");
    expect(result.ok).toBe(false);
    expect(result.issues).toMatchObject([
      { key: "size", code: "missing", path: ["size", "height"] },
    ]);
    expect(result.issues[0]?.message).toBe('"size.height" is required but was absent.');
    expect(required.defaults()).toStrictEqual({});
  });

  it("is undefined when optional and none of its keys is present", () => {
    const optional = defineQueryModel({
      size: param.object({ width: param.integer(), height: param.integer() }).optional(),
    });
    expect(optional.decode("")).toMatchObject({ ok: true, value: { size: undefined } });
    expect(optional.decode("?size.width=1&size.height=2")).toMatchObject({
      ok: true,
      value: { size: { width: 1, height: 2 } },
    });
    const partial = optional.decode("?size.width=1");
    expect(partial).toMatchObject({ ok: true, value: { size: undefined } });
    expect(codes(partial.issues)).toStrictEqual(["missing"]);
    expect(optional.encode({ size: undefined })).toStrictEqual([]);
    expect(optional.decode("?size.depth=1")).toMatchObject({ value: { size: undefined } });
  });

  it("nests objects, lists, and tuples inside fields", () => {
    const nested = defineQueryModel({
      filter: param.object({
        price: param.object({
          min: param.integer().optional(),
          range: param.tuple([param.integer(), param.integer()]).optional(),
        }),
        tags: param.list(param.text()).default([]),
      }),
    });
    expect(nested.queryKeys()).toStrictEqual([
      "filter.price.min",
      "filter.price.range",
      "filter.tags",
    ]);
    const query = "?filter.price.min=10&filter.price.range=1&filter.price.range=5&filter.tags=a";
    const result = nested.decode(query);
    expect(result).toMatchObject({
      ok: true,
      value: { filter: { price: { min: 10, range: [1, 5] }, tags: ["a"] } },
    });
    expect(nested.normalize(query)).toStrictEqual([
      ["filter.price.min", "10"],
      ["filter.price.range", "1"],
      ["filter.price.range", "5"],
      ["filter.tags", "a"],
    ]);
    expect(nested.decode("?filter.price.min=x").issues).toMatchObject([
      { key: "filter", path: ["filter", "price", "min"] },
    ]);
  });

  it("freezes decoded objects", () => {
    const result = model.decode("?price.min=1");
    expect(Object.isFrozen(result.ok && result.value.price)).toBe(true);
    expect(Object.isFrozen(model.defaults().price)).toBe(true);
  });

  it("refines the assembled object, with an inverse for transforms", () => {
    const ordered = defineQueryModel({
      price: param
        .object({ min: param.integer().default(0), max: param.integer().default(100) })
        .refine({
          refine: (value) =>
            value.min <= value.max
              ? { ok: true, value }
              : { ok: false, issues: [{ message: "min exceeds max", path: ["min"] }] },
        }),
    });
    const reversed = ordered.decode("?price.min=9&price.max=1");
    expect(reversed.ok && reversed.value.price).toStrictEqual({ min: 0, max: 100 });
    expect(reversed.issues).toMatchObject([
      { key: "price", code: "validation_failed", path: ["price", "min"] },
    ]);

    const span = defineQueryModel({
      span: param.object({ from: param.integer(), to: param.integer() }).refine({
        refine: (value) => ({ ok: true, value: value.to - value.from }),
        encode: (length: number) => ({ from: 0, to: length }),
      }),
    });
    expect(span.decode("?span.from=2&span.to=5")).toMatchObject({ ok: true, value: { span: 3 } });
    expect(formatQueryString(span.encode({ span: 4 }))).toBe("span.from=0&span.to=4");
  });

  it("decodes asynchronous fields and refinements", async () => {
    const asyncModel = defineQueryModel({
      price: param.object({
        min: param
          .integer()
          .refine({ async: true, refine: async (value) => ({ ok: true, value }) })
          .optional(),
      }),
    });
    expect(codes(asyncModel.decode("?price.min=1").issues)).toStrictEqual(["async_required"]);
    await expect(asyncModel.decodeAsync("?price.min=1")).resolves.toMatchObject({
      ok: true,
      value: { price: { min: 1 } },
    });

    const optional = defineQueryModel({
      price: param.object({ min: param.integer() }).optional(),
    });
    await expect(optional.decodeAsync("")).resolves.toMatchObject({ value: { price: undefined } });
    const failing = defineQueryModel({
      price: param
        .object({ min: param.integer().default(0) })
        .refine({ async: true, refine: async () => ({ ok: false, issues: [] }) }),
    });
    await expect(failing.decodeAsync("?price.min=4")).resolves.toMatchObject({
      ok: true,
      value: { price: { min: 0 } },
      issues: [{ code: "validation_failed", path: ["price"] }],
    });
    await expect(
      defineQueryModel({ size: param.object({ w: param.integer() }) }).decodeAsync(""),
    ).resolves.toMatchObject({ ok: false });
  });

  it("copies dates in an object's default on every read", () => {
    const at = new Date("2026-09-24T10:00:00Z");
    const window = param.object({ at: param.datetime().default(at) });
    const first = window.defaultValue as { at: Date };
    first.at.setTime(0);
    expect((window.defaultValue as { at: Date }).at.toISOString()).toBe("2026-09-24T10:00:00.000Z");
    expect(Object.isFrozen(window.defaultValue)).toBe(true);
  });

  it("rejects field names and shapes the URL cannot hold", () => {
    expect(() => objectParam({})).toThrow("at least one field");
    expect(() => param.object({ "": param.text() })).toThrow("cannot name a field");
    expect(() => param.object({ "a.b": param.text() })).toThrow("cannot name a field");
    expect(() => param.object({ $: param.text() })).toThrow("cannot name a field");
    expect(() => param.list(price as never)).toThrow("cannot sit inside a list");
  });

  it("offers neither default() nor nullable() at runtime", () => {
    const loose = price as unknown as { default(value: unknown): unknown; nullable(): unknown };
    expect(() => loose.default({})).toThrow("default() is not available");
    expect(() => loose.nullable()).toThrow("nullable() is not available");
  });

  it("explains that its single-key codec is not how it decodes", () => {
    const result = price.codec.decode(["1"], { key: "price", path: ["price"] });
    expect(codes(result.issues)).toStrictEqual(["invalid"]);
    expect(() => price.codec.encode({ min: 1, max: 2 }, { key: "price", path: ["price"] })).toThrow(
      "encode it through a query model",
    );
  });

  it("refuses to write a value that is not an object", () => {
    expect(() => model.encode({ page: 1, price: 5 as never })).toThrow("from an object");
  });

  it("keeps describe and the field record", () => {
    const described = price.describe("Price bounds");
    expect(described.description).toBe("Price bounds");
    expect(Object.keys(described.fields)).toStrictEqual(["min", "max"]);
    expect(described.kind).toBe("object");
  });

  it("rejects a fields record that param.object did not create", () => {
    const handWritten: QueryParamBase = {
      kind: "object",
      presence: "required",
      consumesMultipleValues: false,
      description: undefined,
      fields: { a: param.integer() },
    };
    expect(() => defineQueryModel({ box: handWritten })).toThrow(
      '"box" has fields but was not created by param.object().',
    );
  });
});

describe("expanded keys in a model", () => {
  it("rejects definitions that claim the same query key", () => {
    expect(() =>
      defineQueryModel({
        price: param.object({ min: param.integer().optional() }),
        "price.min": param.integer().optional(),
      }),
    ).toThrow('The query key "price.min" is claimed by both "price" and "price.min".');
  });

  it("allows dotted model keys that do not collide", () => {
    const model = defineQueryModel({
      price: param.object({ min: param.integer().optional() }),
      "price.currency": param.text().optional(),
    });
    expect(model.queryKeys()).toStrictEqual(["price.min", "price.currency"]);
  });

  it("returns no query keys for a key the model does not have", () => {
    const model = defineQueryModel({ page: param.integer().default(1) });
    expect(model.queryKeys("other" as never)).toStrictEqual([]);
  });
});
