import type { QueryCodec, QueryDecodeContext, QueryEncodeContext } from "./codec";
import { createQueryIssue, type QueryIssue } from "./issues";
import {
  decodeParam,
  decodeParamAsync,
  encodeParam,
  paramQueryKeys,
  type QueryKeySource,
  type QueryParamBase,
} from "./param";
import {
  normalizeQueryEntries,
  type QueryEntry,
  type QueryInput,
  type QueryOutput,
} from "./query-input";
import { isPromiseLike, type QueryRefinement, type QueryRefinementResult } from "./refinement";
import type { DecodeResult, QueryValueResult } from "./results";
import { ownValue } from "./value";

/** The shape accepted by {@link defineQueryModel}. */
export type QueryParamDefinitions = Readonly<Record<string, QueryParamBase>>;

/** The typed value carried by one parameter definition. */
export type QueryParamValue<TParam> = TParam extends { readonly codec: QueryCodec<infer TValue> }
  ? TValue
  : never;

/** The presence carried by one parameter definition. */
export type QueryParamPresenceOf<TParam> = TParam extends { readonly presence: infer TPresence }
  ? TPresence
  : never;

/** Complete typed state for a model. Every managed key is materialized. */
export type QueryModelValues<TDefs extends QueryParamDefinitions> = {
  -readonly [TKey in keyof TDefs]: QueryParamValue<TDefs[TKey]>;
};

/** Materialized defaults. Required parameters have no default and are absent. */
export type QueryModelDefaults<TDefs extends QueryParamDefinitions> = {
  readonly [TKey in keyof TDefs as QueryParamPresenceOf<TDefs[TKey]> extends "required"
    ? never
    : TKey]: QueryParamValue<TDefs[TKey]>;
};

/** Keys of a model's typed state. An object's query keys are listed by `queryKeys()`. */
export type QueryModelKey<TDefs extends QueryParamDefinitions> = Extract<keyof TDefs, string>;

/** A partial typed patch. Absent keys are left untouched. */
export type QueryPatch<TDefs extends QueryParamDefinitions> = {
  readonly [TKey in keyof TDefs]?: QueryParamValue<TDefs[TKey]>;
};

/** Options accepted by {@link defineQueryModel}. */
export interface QueryModelOptions<TDefs extends QueryParamDefinitions> {
  readonly name?: string | undefined;
  readonly refine?:
    | readonly QueryRefinement<QueryModelValues<TDefs>, QueryModelValues<TDefs>>[]
    | undefined;
}

/**
 * A portable description of one complete query state.
 *
 * Every operation is deterministic and free of environment access. Unmanaged external keys are
 * preserved by runtimes and adapters, never by pure model encoding.
 */
export interface QueryModel<TDefs extends QueryParamDefinitions> {
  readonly name: string | undefined;
  readonly params: Readonly<TDefs>;
  /** The keys of the typed state, in definition order. */
  keys(): readonly QueryModelKey<TDefs>[];
  /**
   * The query keys the model manages, expanded through objects (`price.min`, `price.max`), or
   * the ones a single state key owns. Every other query key is unmanaged.
   */
  queryKeys(key?: QueryModelKey<TDefs>): readonly string[];
  defaults(): QueryModelDefaults<TDefs>;
  decode(input: QueryInput): DecodeResult<QueryModelValues<TDefs>>;
  decodeAsync(input: QueryInput): Promise<DecodeResult<QueryModelValues<TDefs>>>;
  encode(value: QueryModelValues<TDefs>): QueryOutput;
  normalize(input: QueryInput): QueryOutput;
}

/** Issue key used for model-level validation problems. */
export const modelIssueKey = "$";

type LooseRefinement = QueryRefinement<unknown, unknown>;

interface MergedDecode {
  readonly ok: boolean;
  readonly values: Record<string, unknown>;
  readonly partial: Record<string, unknown>;
  readonly issues: readonly QueryIssue[];
}

function decodeContext(key: string): QueryDecodeContext {
  return { key, path: [key] };
}

function encodeContext(key: string): QueryEncodeContext {
  return { key, path: [key] };
}

function mergeResults(
  keys: readonly string[],
  results: readonly QueryValueResult<unknown>[],
): MergedDecode {
  const entries: [string, unknown][] = [];
  const issues: QueryIssue[] = [];
  let ok = true;

  for (const [index, key] of keys.entries()) {
    const result = results[index];
    if (result === undefined) {
      continue;
    }
    issues.push(...result.issues);
    if (result.ok) {
      entries.push([key, result.value]);
    } else {
      ok = false;
    }
  }

  return { ok, values: Object.fromEntries(entries), partial: Object.fromEntries(entries), issues };
}

const ignore = (): void => undefined;

function toModelIssues(
  result: QueryRefinementResult<unknown> & { ok: false },
): readonly QueryIssue[] {
  if (result.issues.length === 0) {
    return [
      createQueryIssue({
        key: modelIssueKey,
        code: "validation_failed",
        message: "The model failed validation without an explanation.",
      }),
    ];
  }
  return result.issues.map((issue) =>
    createQueryIssue({
      key: modelIssueKey,
      code: "validation_failed",
      message: issue.message,
      path: issue.path,
    }),
  );
}

function thrownModelIssue(error: unknown): QueryIssue {
  const detail = error instanceof Error ? error.message : String(error);
  return createQueryIssue({
    key: modelIssueKey,
    code: "validation_failed",
    message: `The model failed validation: ${detail}`,
  });
}

const asyncRequiredModelIssue: QueryIssue = createQueryIssue({
  key: modelIssueKey,
  code: "async_required",
  message: "This model uses asynchronous validation; call decodeAsync instead.",
});

/**
 * Compose named parameters into one typed, portable query model.
 *
 * Keys keep their definition order in canonical output, with one JavaScript caveat: a key that
 * is a canonical numeric string (`"2"`) is enumerated before every other key. An object writes
 * its fields in place, in field order. Two definitions that would own the same query key, such
 * as an object `price` beside a parameter named `price.min`, are rejected.
 */
export function defineQueryModel<TDefs extends QueryParamDefinitions>(
  definitions: TDefs,
  options: QueryModelOptions<TDefs> = {},
): QueryModel<TDefs> {
  const keys = Object.keys(definitions);
  const params = definitions as unknown as Readonly<Record<string, QueryParamBase>>;
  const refinements = (options.refine ?? []) as readonly LooseRefinement[];

  for (const key of keys) {
    if (key === "") {
      throw new TypeError("A query parameter key must not be empty.");
    }
    if (key === modelIssueKey) {
      throw new TypeError(
        `"${modelIssueKey}" is reserved for model-level issues and cannot name a parameter.`,
      );
    }
  }

  const ownedKeys = new Map<string, readonly string[]>();
  const owners = new Map<string, string>();
  for (const key of keys) {
    const definition = params[key];
    const owned = definition === undefined ? [] : paramQueryKeys(definition, key);
    for (const queryKey of owned) {
      const owner = owners.get(queryKey);
      if (owner !== undefined) {
        throw new TypeError(
          `The query key "${queryKey}" is claimed by both "${owner}" and "${key}".`,
        );
      }
      owners.set(queryKey, key);
    }
    ownedKeys.set(key, owned);
  }
  const allQueryKeys = [...owners.keys()];

  const queryKeys = (key?: string): readonly string[] =>
    key === undefined ? allQueryKeys : (ownedKeys.get(key) ?? []);

  const readValues = (input: QueryInput): QueryKeySource => {
    const grouped = new Map<string, string[]>();
    for (const [key, value] of normalizeQueryEntries(input)) {
      if (!owners.has(key)) {
        continue;
      }
      const values = grouped.get(key);
      if (values === undefined) {
        grouped.set(key, [value]);
      } else {
        values.push(value);
      }
    }
    return (queryKey) => grouped.get(queryKey) ?? [];
  };

  const finish = (
    merged: MergedDecode,
    refinementIssues: readonly QueryIssue[],
    refinedValues: Record<string, unknown> | undefined,
  ): DecodeResult<QueryModelValues<TDefs>> => {
    const issues = [...merged.issues, ...refinementIssues];
    if (!merged.ok || refinedValues === undefined) {
      return {
        ok: false,
        partial: merged.partial as Partial<QueryModelValues<TDefs>>,
        issues,
      };
    }
    return { ok: true, value: refinedValues as QueryModelValues<TDefs>, issues };
  };

  const defaults = (): QueryModelDefaults<TDefs> => {
    const entries: [string, unknown][] = [];
    for (const key of keys) {
      const definition = params[key];
      if (definition === undefined) {
        continue;
      }
      if (definition.presence === "default") {
        entries.push([key, (definition as { readonly defaultValue?: unknown }).defaultValue]);
      } else if (definition.presence === "optional") {
        entries.push([key, undefined]);
      }
    }
    return Object.fromEntries(entries) as QueryModelDefaults<TDefs>;
  };

  const encode = (value: QueryModelValues<TDefs>): QueryOutput => {
    const source = value as Record<string, unknown>;
    const entries: QueryEntry[] = [];

    for (const key of keys) {
      const definition = params[key];
      if (definition === undefined) {
        continue;
      }
      encodeParam(definition, ownValue(source, key), key, encodeContext(key), entries);
    }

    return entries;
  };

  const decode = (input: QueryInput): DecodeResult<QueryModelValues<TDefs>> => {
    const source = readValues(input);
    const results = keys.map((key) => {
      const definition = params[key];
      if (definition === undefined) {
        return { ok: true, value: undefined, issues: [] } satisfies QueryValueResult<unknown>;
      }
      return decodeParam(definition, source, key, decodeContext(key));
    });

    const merged = mergeResults(keys, results);
    if (!merged.ok) {
      return finish(merged, [], undefined);
    }

    let current = merged.values;
    const issues: QueryIssue[] = [];

    for (const refinement of refinements) {
      if (refinement.async === true) {
        issues.push(asyncRequiredModelIssue);
        return finish(merged, issues, undefined);
      }
      let outcome: QueryRefinementResult<unknown> | PromiseLike<QueryRefinementResult<unknown>>;
      try {
        outcome = refinement.refine(current, { key: modelIssueKey, path: [] });
      } catch (error) {
        issues.push(thrownModelIssue(error));
        return finish(merged, issues, undefined);
      }
      if (isPromiseLike(outcome)) {
        outcome.then(ignore, ignore);
        issues.push(asyncRequiredModelIssue);
        return finish(merged, issues, undefined);
      }
      if (!outcome.ok) {
        issues.push(...toModelIssues(outcome));
        return finish(merged, issues, undefined);
      }
      current = outcome.value as Record<string, unknown>;
    }

    return finish(merged, issues, current);
  };

  const decodeAsync = async (input: QueryInput): Promise<DecodeResult<QueryModelValues<TDefs>>> => {
    const source = readValues(input);
    const results = await Promise.all(
      keys.map(async (key) => {
        const definition = params[key];
        if (definition === undefined) {
          return { ok: true, value: undefined, issues: [] } satisfies QueryValueResult<unknown>;
        }
        return decodeParamAsync(definition, source, key, decodeContext(key));
      }),
    );

    const merged = mergeResults(keys, results);
    if (!merged.ok) {
      return finish(merged, [], undefined);
    }

    let current = merged.values;
    const issues: QueryIssue[] = [];

    for (const refinement of refinements) {
      let outcome: QueryRefinementResult<unknown>;
      try {
        // Model refinements form a pipeline; each one sees the previous one's output.
        // oxlint-disable-next-line no-await-in-loop
        outcome = await refinement.refine(current, { key: modelIssueKey, path: [] });
      } catch (error) {
        issues.push(thrownModelIssue(error));
        return finish(merged, issues, undefined);
      }
      if (!outcome.ok) {
        issues.push(...toModelIssues(outcome));
        return finish(merged, issues, undefined);
      }
      current = outcome.value as Record<string, unknown>;
    }

    return finish(merged, issues, current);
  };

  const normalize = (input: QueryInput): QueryOutput => {
    const result = decode(input);
    const values = result.ok
      ? result.value
      : ({ ...defaults(), ...result.partial } as QueryModelValues<TDefs>);
    return encode(values);
  };

  return {
    name: options.name,
    params: definitions,
    keys: () => keys as unknown as readonly QueryModelKey<TDefs>[],
    queryKeys,
    defaults,
    decode,
    decodeAsync,
    encode,
    normalize,
  };
}
