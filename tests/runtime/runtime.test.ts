import { createQueryRuntime, defineQueryModel, formatQueryString, param } from "@queryweave/core";
import { createMemoryQueryAdapter } from "@queryweave/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

const productFilters = defineQueryModel({
  search: param.text().optional(),
  page: param.integer({ min: 1 }).default(1),
  archived: param.boolean().default(false),
  sort: param.choice(["name", "created_at", "price"]).default("created_at"),
  tags: param.list(param.text()).default([]),
});

function setup(initial = "") {
  const adapter = createMemoryQueryAdapter({ initial });
  const runtime = createQueryRuntime({ model: productFilters, adapter });
  return { adapter, runtime };
}

describe("read", () => {
  it.each(["__proto__", "constructor", "toString"])(
    "resets a required %s field without materializing an inherited value",
    async (key) => {
      const model = defineQueryModel({ [key]: param.text() });
      const adapter = createMemoryQueryAdapter({ initial: `?${key}=value` });
      const runtime = createQueryRuntime({ model, adapter });
      await runtime.reset();
      expect(adapter.current()).toBe("");
      expect(runtime.read().status).toBe("invalid");
      expect(Object.hasOwn(runtime.read().values, key)).toBe(false);
      await runtime.replace({ [key]: "again" });
      expect(runtime.read().values).toStrictEqual({ [key]: "again" });
      runtime.dispose();
    },
  );

  it("preserves a __proto__ field across every transition", async () => {
    const model = defineQueryModel({ ["__proto__"]: param.text().default("default") });
    const adapter = createMemoryQueryAdapter({ initial: "?__proto__=initial&utm_source=news" });
    const runtime = createQueryRuntime({ model, adapter });
    expect(runtime.read().values).toStrictEqual({ ["__proto__"]: "initial" });

    await runtime.replace({ ["__proto__"]: "replaced" });
    expect(adapter.current()).toBe("__proto__=replaced&utm_source=news");
    await runtime.transaction((draft) => {
      expect(Object.hasOwn(draft, "__proto__")).toBe(true);
      draft["__proto__"] = "transaction";
    });
    expect(adapter.current()).toBe("__proto__=transaction&utm_source=news");
    await runtime.reset();
    expect(runtime.read().values).toStrictEqual({ ["__proto__"]: "default" });
    expect(adapter.current()).toBe("utm_source=news");
    await runtime.update({ ["__proto__"]: "updated" });
    expect(runtime.read().values).toStrictEqual({ ["__proto__"]: "updated" });
    await runtime.remove("__proto__");
    expect(adapter.current()).toBe("utm_source=news");
    runtime.dispose();
  });

  it("decodes the current external query", () => {
    const { runtime } = setup("?page=2&search=vue");
    const snapshot = runtime.read();
    expect(snapshot.status).toBe("valid");
    expect(snapshot.values).toStrictEqual({
      search: "vue",
      page: 2,
      archived: false,
      sort: "created_at",
      tags: [],
    });
  });

  it("reports an invalid snapshot without throwing", () => {
    const strict = defineQueryModel({ token: param.text() });
    const runtime = createQueryRuntime({
      model: strict,
      adapter: createMemoryQueryAdapter(),
    });
    const snapshot = runtime.read();
    expect(snapshot.status).toBe("invalid");
    expect(snapshot.issues[0]?.code).toBe("missing");
  });
});

describe("update", () => {
  it("applies a partial patch on top of the current state", async () => {
    const { adapter, runtime } = setup("?search=vue");
    await runtime.update({ page: 2 });
    expect(adapter.current()).toBe("search=vue&page=2");
  });

  it("pushes by default and replaces on request", async () => {
    const { adapter, runtime } = setup();
    await runtime.update({ page: 2 });
    expect(adapter.canGoBack()).toBe(true);

    const before = adapter.current();
    await runtime.update({ page: 3 }, { navigation: "replace" });
    expect(adapter.current()).not.toBe(before);
    expect(adapter.current()).toBe("page=3");
  });

  it("returns what it wrote", async () => {
    const { runtime } = setup();
    const result = await runtime.update({ page: 2 });
    expect(result.navigation).toBe("push");
    expect(result.output).toStrictEqual([["page", "2"]]);
    expect(result.snapshot.values.page).toBe(2);
  });
});

describe("replace", () => {
  it("requires the complete managed state", async () => {
    const { adapter, runtime } = setup("?page=9&utm=abc");
    await runtime.replace({
      search: "vue",
      page: 1,
      archived: true,
      sort: "price",
      tags: ["a"],
    });
    expect(adapter.current()).toBe("search=vue&archived=true&sort=price&tags=a&utm=abc");
  });
});

describe("remove", () => {
  it("removes one managed key", async () => {
    const { adapter, runtime } = setup("?search=vue&page=3");
    await runtime.remove("search");
    expect(adapter.current()).toBe("page=3");
  });

  it("removes several managed keys at once", async () => {
    const { adapter, runtime } = setup("?search=vue&page=3&tags=a");
    await runtime.remove(["search", "tags"]);
    expect(adapter.current()).toBe("page=3");
  });
});

describe("reset", () => {
  it("restores every parameter to default or absent semantics", async () => {
    const { adapter, runtime } = setup("?search=vue&page=3&tags=a&utm=abc");
    await runtime.reset();
    expect(adapter.current()).toBe("utm=abc");
  });

  it("resets a subset", async () => {
    const { adapter, runtime } = setup("?search=vue&page=3");
    await runtime.reset("page");
    expect(adapter.current()).toBe("search=vue");
  });

  it("resets a list of keys", async () => {
    const { adapter, runtime } = setup("?search=vue&page=3&sort=price");
    await runtime.reset(["page", "search"]);
    expect(adapter.current()).toBe("sort=price");
  });
});

describe("transaction", () => {
  it("commits one consistent derived state", async () => {
    const { adapter, runtime } = setup("?page=9");
    await runtime.transaction((draft) => {
      draft.search = "vue";
      draft.page = 1;
    });
    expect(adapter.current()).toBe("search=vue");
  });

  it("never exposes an intermediate state", async () => {
    const { adapter, runtime } = setup("?page=9");
    const seen: string[] = [];
    runtime.subscribe(() => {
      seen.push(adapter.current());
    });

    await runtime.transaction((draft) => {
      draft.page = 2;
      seen.push(`during:${adapter.current()}`);
      draft.page = 3;
      draft.search = "vue";
    });

    expect(seen).toStrictEqual(["during:page=9", "search=vue&page=3"]);
  });

  it("commits nothing when the mutation throws", async () => {
    const { adapter, runtime } = setup("?page=9");
    await expect(
      runtime.transaction(() => {
        throw new Error("aborted");
      }),
    ).rejects.toThrow("aborted");
    expect(adapter.current()).toBe("page=9");
  });

  it("supports asynchronous mutations", async () => {
    const { adapter, runtime } = setup();
    await runtime.transaction(async (draft) => {
      await Promise.resolve();
      draft.tags = ["a", "b"];
    });
    expect(adapter.current()).toBe("tags=a&tags=b");
  });
});

describe("notifications", () => {
  type Snapshot = ReturnType<ReturnType<typeof setup>["runtime"]["read"]>;
  let listener = vi.fn<(snapshot: Snapshot) => void>();

  beforeEach(() => {
    listener = vi.fn<(snapshot: Snapshot) => void>();
  });

  it("notifies exactly once per transition", async () => {
    const { runtime } = setup();
    runtime.subscribe(listener);

    await runtime.update({ page: 2 });
    expect(listener).toHaveBeenCalledTimes(1);

    await runtime.transaction((draft) => {
      draft.page = 3;
      draft.search = "vue";
      draft.tags = ["a"];
    });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("stops notifying after unsubscribe", async () => {
    const { runtime } = setup();
    const stop = runtime.subscribe(listener);
    await runtime.update({ page: 2 });
    stop();
    await runtime.update({ page: 3 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("stops notifying after dispose and refuses further work", async () => {
    const { runtime } = setup();
    runtime.subscribe(listener);
    runtime.dispose();
    await expect(runtime.update({ page: 2 })).rejects.toThrow("disposed");
    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies on external navigation", () => {
    const { adapter, runtime } = setup("?page=1");
    runtime.subscribe(listener);
    void adapter.push([["page", "5"]]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(runtime.read().values.page).toBe(5);
  });
});

describe("unmanaged parameters", () => {
  it("survive every transition", async () => {
    const { adapter, runtime } = setup("?utm_source=news&page=2&ref=friend");
    await runtime.update({ page: 3 });
    expect(adapter.current()).toBe("page=3&utm_source=news&ref=friend");

    await runtime.remove("page");
    expect(adapter.current()).toBe("utm_source=news&ref=friend");

    await runtime.reset();
    expect(adapter.current()).toBe("utm_source=news&ref=friend");
  });

  it("keep their relative order", async () => {
    const { adapter, runtime } = setup("?b=2&a=1&b=3");
    await runtime.update({ page: 2 });
    expect(adapter.current()).toBe("page=2&b=2&a=1&b=3");
  });
});

describe("history", () => {
  it("supports back and forward through the memory adapter", async () => {
    const { adapter, runtime } = setup();
    await runtime.update({ page: 2 });
    await runtime.update({ page: 3 });

    expect(adapter.canGoBack()).toBe(true);
    adapter.back();
    expect(runtime.read().values.page).toBe(2);

    expect(adapter.canGoForward()).toBe(true);
    adapter.forward();
    expect(runtime.read().values.page).toBe(3);
  });

  it("truncates the forward stack on a new push", async () => {
    const { adapter, runtime } = setup();
    await runtime.update({ page: 2 });
    adapter.back();
    await runtime.update({ page: 5 });
    expect(adapter.canGoForward()).toBe(false);
    expect(formatQueryString(adapter.entries())).toBe("page=5");
  });
});

describe("dates in transitions", () => {
  const schedule = defineQueryModel({
    at: param.datetime().optional(),
    times: param.list(param.datetime()).default([]),
    page: param.integer({ min: 1 }).default(1),
  });

  it("gives a transaction its own Date, so mutating it cannot change the snapshot", async () => {
    const adapter = createMemoryQueryAdapter({ initial: "?at=2026-09-24T10:00:00Z" });
    const runtime = createQueryRuntime({ model: schedule, adapter });
    const snapshot = runtime.read();

    await runtime.transaction((draft) => {
      draft.at?.setUTCHours(12);
      draft.times[0]?.setTime(0);
    });

    expect(snapshot.values.at?.toISOString()).toBe("2026-09-24T10:00:00.000Z");
    expect(adapter.current()).toBe("at=2026-09-24T12%3A00%3A00Z");
  });

  it("treats an equal Date as unchanged", async () => {
    const adapter = createMemoryQueryAdapter({
      initial: "?at=2026-09-24T10:00:00Z&times=2026-01-01T00:00:00Z",
    });
    const runtime = createQueryRuntime({ model: schedule, adapter });

    const result = await runtime.update({
      at: new Date("2026-09-24T10:00:00Z"),
      times: [new Date("2026-01-01T00:00:00Z")],
    });

    expect(result.outcome).toBe("unchanged");
  });

  it("keeps a removed Date out of the write when a transaction leaves it equal", async () => {
    vi.useFakeTimers();
    try {
      const adapter = createMemoryQueryAdapter({ initial: "?at=2026-09-24T10:00:00Z&page=2" });
      const runtime = createQueryRuntime({ model: schedule, adapter, throttle: 100 });

      await runtime.update({ page: 3 });
      const writes = Promise.all([
        runtime.remove("at"),
        runtime.transaction((draft) => {
          draft.page = 4;
        }),
      ]);
      await vi.advanceTimersByTimeAsync(100);
      await writes;

      expect(adapter.current()).toBe("page=4");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("composed values in transitions", () => {
  const catalog = defineQueryModel({
    page: param.integer({ min: 1 }).default(1),
    price: param.object({
      min: param.integer().optional(),
      max: param.integer().optional(),
    }),
    range: param.tuple([param.integer(), param.integer()]).optional(),
    view: param.json().default({ mode: "grid" }),
  });

  function setupCatalog(initial = "") {
    const adapter = createMemoryQueryAdapter({ initial });
    const runtime = createQueryRuntime({ model: catalog, adapter });
    return { adapter, runtime };
  }

  it("writes an object's fields under dotted keys and replaces it as a whole", async () => {
    const { adapter, runtime } = setupCatalog("?price.min=10&price.max=50");
    expect(runtime.read().values.price).toStrictEqual({ min: 10, max: 50 });

    await runtime.update({ price: { min: 20, max: undefined } });
    expect(adapter.current()).toBe("price.min=20");
  });

  it("preserves a dotted key the object does not declare", async () => {
    const { adapter, runtime } = setupCatalog("?price.currency=EUR&utm_source=news");
    await runtime.update({ price: { min: 5, max: undefined }, page: 2 });
    expect(adapter.current()).toBe("page=2&price.min=5&price.currency=EUR&utm_source=news");
  });

  it("removes and resets every key an object owns", async () => {
    const { adapter, runtime } = setupCatalog("?page=3&price.min=10&price.max=50");
    await runtime.remove("price");
    expect(adapter.current()).toBe("page=3");

    const second = setupCatalog("?page=3&price.min=10&price.max=50&utm=x");
    await second.runtime.reset("price");
    expect(second.adapter.current()).toBe("page=3&utm=x");
    expect(second.runtime.read().values.price).toStrictEqual({ min: undefined, max: undefined });
  });

  it("brings back a removed object when a later transition sets it", async () => {
    vi.useFakeTimers();
    try {
      const adapter = createMemoryQueryAdapter({ initial: "?price.min=10" });
      const runtime = createQueryRuntime({ model: catalog, adapter, throttle: 100 });
      await runtime.update({ page: 2 });
      const writes = Promise.all([
        runtime.remove("price"),
        runtime.update({ price: { min: 1, max: 2 } }),
      ]);
      await vi.advanceTimersByTimeAsync(100);
      await writes;
      expect(adapter.current()).toBe("page=2&price.min=1&price.max=2");
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats equal tuples, objects, and JSON values as unchanged", async () => {
    const view = encodeURIComponent('{"columns":["a","b"],"mode":"list"}');
    const { runtime } = setupCatalog(`?price.min=1&range=1&range=9&view=${view}`);
    const result = await runtime.update({
      price: { min: 1, max: undefined },
      range: [1, 9],
      view: { mode: "list", columns: ["a", "b"] },
    });
    expect(result.outcome).toBe("unchanged");
  });

  it("lets a transaction replace an object and keeps an equal copy untouched", async () => {
    vi.useFakeTimers();
    try {
      const adapter = createMemoryQueryAdapter({ initial: "?price.min=1&page=2" });
      const runtime = createQueryRuntime({ model: catalog, adapter, throttle: 100 });
      await runtime.update({ page: 3 });
      const writes = Promise.all([
        runtime.remove("price"),
        runtime.transaction((draft) => {
          draft.price = { ...draft.price };
          draft.page = 4;
        }),
      ]);
      await vi.advanceTimersByTimeAsync(100);
      await writes;
      expect(adapter.current()).toBe("page=4");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives a transaction its own copy of a decoded object", async () => {
    const { adapter, runtime } = setupCatalog("?price.min=1");
    const snapshot = runtime.read();
    expect(Object.isFrozen(snapshot.values.price)).toBe(true);

    await runtime.transaction((draft) => {
      (draft.price as { min: number | undefined }).min = 2;
    });

    expect(snapshot.values.price).toStrictEqual({ min: 1, max: undefined });
    expect(adapter.current()).toBe("price.min=2");
  });
});
