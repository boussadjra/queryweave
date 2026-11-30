import type { QueryCodec, QueryDecodeContext, QueryEncodeContext } from "./codec";
import { createQueryIssue, type QueryIssue } from "./issues";
import type { QueryEntry } from "./query-input";
import {
  isPromiseLike,
  type QueryRefinement,
  type QueryRefinementResult,
  type QueryTransform,
} from "./refinement";
import { failValue, okValue, type QueryValueResult } from "./results";

/** Parameter families implemented by this release. */
export type QueryParamKind =
  | "boolean"
  | "choice"
  | "custom"
  | "date"
  | "datetime"
  | "integer"
  | "json"
  | "list"
  | "number"
  | "object"
  | "text"
  | "tuple";

/** How a parameter behaves when its key is absent from the external query. */
export type QueryParamPresence = "default" | "optional" | "required";

/** Non-generic surface shared by every parameter, used to describe model definitions. */
export interface QueryParamBase {
  readonly kind: QueryParamKind;
  readonly presence: QueryParamPresence;
  readonly consumesMultipleValues: boolean;
  readonly description: string | undefined;
  /**
   * The field parameters of an object, set only by `param.object`. A model reads each field from
   * its own query key, the object's key and the field name joined with a dot.
   */
  readonly fields?: QueryParamFields | undefined;
}

/** The field definitions of an object parameter. */
export type QueryParamFields = Readonly<Record<string, QueryParamBase>>;

/**
 * A value `param.json()` can hold: what JSON represents, with finite numbers only. Decoded
 * arrays and objects are frozen.
 */
export type QueryJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly QueryJsonValue[]
  | { readonly [key: string]: QueryJsonValue };

/** The value type a parameter decodes to. */
type ValueOf<TParam> = TParam extends { readonly codec: QueryCodec<infer TValue> } ? TValue : never;

/** The value of a tuple whose positions are the given parameters. */
export type QueryTupleValue<TItems extends readonly QueryParamBase[]> = {
  readonly [TIndex in keyof TItems]: ValueOf<TItems[TIndex]>;
};

/** The value of an object whose fields are the given parameters. */
export type QueryObjectValue<TFields extends QueryParamFields> = {
  readonly [TKey in keyof TFields]: ValueOf<TFields[TKey]>;
};

type RequiredFieldKey<TFields extends QueryParamFields> = {
  [TKey in keyof TFields]: TFields[TKey]["presence"] extends "required" ? TKey : never;
}[keyof TFields];

/**
 * An object with a required field has no complete default, so it is required. One whose fields
 * all have a default or are optional defaults to the record of those defaults.
 */
export type QueryObjectPresence<TFields extends QueryParamFields> = [
  RequiredFieldKey<TFields>,
] extends [never]
  ? "default"
  : "required";

/**
 * A named-value definition that owns both directions of translation.
 *
 * Parsers and serializers are never separate public abstractions: a parameter carries one codec.
 */
export interface QueryParam<
  TValue,
  TPresence extends QueryParamPresence = QueryParamPresence,
> extends QueryParamBase {
  readonly presence: TPresence;
  readonly codec: QueryCodec<TValue>;
  readonly defaultValue: TValue | undefined;
}

/** The part of a value type a refinement receives: absence and `null` are settled before it runs. */
type Decoded<TValue> = Exclude<TValue, null | undefined>;

/** The part of a value type a refinement never sees and therefore never changes. */
type Absent<TValue> = Extract<TValue, null | undefined>;

/** A parameter that can still be narrowed. `default()` closes the chain. */
export interface QueryParamBuilder<
  TValue,
  TPresence extends QueryParamPresence = QueryParamPresence,
> extends QueryParam<TValue, TPresence> {
  /**
   * Close the chain with a default. The value must be one the parameter's own codec accepts; an
   * unacceptable default throws here rather than producing a URL that cannot be read back.
   */
  default(value: Exclude<TValue, undefined>): QueryParam<Exclude<TValue, undefined>, "default">;
  describe(description: string): QueryParamBuilder<TValue, TPresence>;
  /** Map an explicit empty value to `null`. Not available on parameters that consume repeats. */
  nullable(): QueryParamBuilder<TValue | null, TPresence>;
  optional(): QueryParamBuilder<TValue | undefined, "optional">;
  /**
   * Validate the decoded value, optionally narrowing its type. A refinement never receives
   * `null` or `undefined`; those are settled before it runs, and stay in the value type.
   */
  refine<TOutput extends Decoded<TValue>>(
    refinement: QueryRefinement<Decoded<TValue>, TOutput>,
  ): QueryParamBuilder<TOutput | Absent<TValue>, TPresence>;
  /**
   * Transform the decoded value into another type. The transform must provide `encode`, the
   * inverse used when the value is written back to a URL.
   */
  refine<TOutput>(
    transform: QueryTransform<Decoded<TValue>, TOutput>,
  ): QueryParamBuilder<TOutput | Absent<TValue>, TPresence>;
}

/**
 * An object parameter. Presence belongs to its fields, so it offers neither `default()` nor
 * `nullable()`; `optional()` makes the whole object `undefined` when none of its keys is present.
 */
export interface QueryObjectParamBuilder<
  TValue,
  TPresence extends QueryParamPresence = QueryParamPresence,
> extends QueryParam<TValue, TPresence> {
  readonly fields: QueryParamFields;
  describe(description: string): QueryObjectParamBuilder<TValue, TPresence>;
  optional(): QueryObjectParamBuilder<TValue | undefined, "optional">;
  /** Validate the assembled object, optionally narrowing its type. */
  refine<TOutput extends Decoded<TValue>>(
    refinement: QueryRefinement<Decoded<TValue>, TOutput>,
  ): QueryObjectParamBuilder<TOutput | Absent<TValue>, TPresence>;
  /** Transform the assembled object into another type, with `encode` as the inverse. */
  refine<TOutput>(
    transform: QueryTransform<Decoded<TValue>, TOutput>,
  ): QueryObjectParamBuilder<TOutput | Absent<TValue>, TPresence>;
}

/** Options for `param.text()`. */
export interface TextParamOptions {
  readonly allowEmpty?: boolean | undefined;
  readonly maxLength?: number | undefined;
  readonly minLength?: number | undefined;
  readonly trim?: boolean | undefined;
}

/** Options for `param.integer()`. */
export interface IntegerParamOptions {
  readonly max?: number | undefined;
  readonly min?: number | undefined;
}

/** Options for `param.number()`. */
export interface NumberParamOptions {
  readonly max?: number | undefined;
  readonly min?: number | undefined;
}

/** Options for `param.date()`. Bounds are calendar dates written `YYYY-MM-DD`. */
export interface DateParamOptions {
  readonly max?: string | undefined;
  readonly min?: string | undefined;
}

/** Options for `param.datetime()`. Bounds are instants. */
export interface DatetimeParamOptions {
  readonly max?: Date | undefined;
  readonly min?: Date | undefined;
}

/** Options for `param.boolean()`. Spellings are matched case-insensitively. */
export interface BooleanParamOptions {
  readonly falsy?: readonly string[] | undefined;
  readonly truthy?: readonly string[] | undefined;
}

/** Options for `param.list()`. */
export interface ListParamOptions {
  readonly maxItems?: number | undefined;
  readonly minItems?: number | undefined;
}

/** Options for `param.custom()`. */
export interface CustomParamOptions {
  readonly consumesMultipleValues?: boolean | undefined;
  readonly kind?: QueryParamKind | undefined;
}

/** The parameter constructors exposed as `param`. */
export interface QueryParamFactory {
  boolean(options?: BooleanParamOptions): QueryParamBuilder<boolean, "required">;
  choice<const TChoice extends string>(
    choices: readonly TChoice[],
  ): QueryParamBuilder<TChoice, "required">;
  custom<TValue>(
    codec: QueryCodec<TValue>,
    options?: CustomParamOptions,
  ): QueryParamBuilder<TValue, "required">;
  /** A calendar date, kept as the `YYYY-MM-DD` string it is written as. */
  date(options?: DateParamOptions): QueryParamBuilder<string, "required">;
  /** An instant, written in UTC as `2026-09-24T10:00:00Z`. */
  datetime(options?: DatetimeParamOptions): QueryParamBuilder<Date, "required">;
  integer(options?: IntegerParamOptions): QueryParamBuilder<number, "required">;
  /** Any JSON value in one query value, written with sorted object keys. */
  json(): QueryParamBuilder<QueryJsonValue, "required">;
  list<TItem>(
    item: QueryParam<TItem>,
    options?: ListParamOptions,
  ): QueryParamBuilder<readonly TItem[], "required">;
  number(options?: NumberParamOptions): QueryParamBuilder<number, "required">;
  /** One query key per field, the object's key and the field name joined with a dot. */
  object<const TFields extends QueryParamFields>(
    fields: TFields,
  ): QueryObjectParamBuilder<QueryObjectValue<TFields>, QueryObjectPresence<TFields>>;
  text(options?: TextParamOptions): QueryParamBuilder<string, "required">;
  /** Fixed positions written as repeated values of one key, one per position. */
  tuple<const TItems extends readonly QueryParam<unknown, "required">[]>(
    items: TItems,
  ): QueryParamBuilder<QueryTupleValue<TItems>, "required">;
}

type UnknownRefinement = QueryRefinement<unknown, unknown>;

interface RawParamCodec {
  decode(input: readonly string[], context: QueryDecodeContext): QueryValueResult<unknown>;
  decodeAsync?(
    input: readonly string[],
    context: QueryDecodeContext,
  ): Promise<QueryValueResult<unknown>>;
  encode(value: unknown, context: QueryEncodeContext): readonly string[];
}

interface ParamState {
  readonly kind: QueryParamKind;
  readonly raw: RawParamCodec;
  readonly presence: QueryParamPresence;
  readonly defaultValue: unknown;
  readonly nullable: boolean;
  readonly allowEmpty: boolean;
  readonly consumesMultipleValues: boolean;
  readonly refinements: readonly UnknownRefinement[];
  readonly description: string | undefined;
  readonly fields: QueryParamFields | undefined;
  /** Set by `param.object` alone, so models without objects do not retain the object machinery. */
  readonly compose: ((state: ParamState) => Composite) | undefined;
  /** Rejects the modifiers an object does not offer; set by `param.object` alone. */
  readonly reject: ((modifier: "default" | "nullable") => void) | undefined;
}

type LooseParamBuilder = QueryParamBuilder<unknown>;

type Prepared =
  | { readonly settled: QueryValueResult<unknown> }
  | { readonly values: readonly string[]; readonly issues: readonly QueryIssue[] };

const ignore = (): void => undefined;

/**
 * The query key a context points at, for messages: the key followed by the field names of the
 * objects it sits in (`price.min`). Positions inside a list or a tuple are left to `path`.
 */
function labelOf(context: QueryDecodeContext | QueryEncodeContext): string {
  if (context.path[0] !== context.key) {
    return context.key;
  }
  const segments: string[] = [];
  for (const segment of context.path) {
    if (typeof segment !== "string") {
      break;
    }
    segments.push(segment);
  }
  return segments.join(".");
}

function holdsDate(value: unknown): boolean {
  return (
    value instanceof Date ||
    (Array.isArray(value)
      ? value.some((item: unknown) => holdsDate(item))
      : isPlainObject(value) && Object.values(value).some((item) => holdsDate(item)))
  );
}

/**
 * A stored default leaves the parameter through this. A `Date` stays mutable even when frozen,
 * so every caller gets its own copy, of a `Date` inside a list or an object too, and none can
 * change the next caller's default.
 */
function handOut(value: unknown): unknown {
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (!holdsDate(value)) {
    return value;
  }
  return Array.isArray(value)
    ? Object.freeze(value.map((item: unknown) => handOut(item)))
    : freezeRecord(Object.entries(value as object).map(([key, item]) => [key, handOut(item)]));
}

/**
 * Build a frozen plain object with defined properties, so a `__proto__` key stays an ordinary key
 * instead of replacing the prototype.
 */
function freezeRecord(
  entries: Iterable<readonly [string, unknown]>,
): Readonly<Record<string, unknown>> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(record, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
  return Object.freeze(record);
}

function recover(state: ParamState, issues: readonly QueryIssue[]): QueryValueResult<unknown> {
  if (state.presence === "default") {
    return okValue(handOut(state.defaultValue), issues);
  }
  if (state.presence === "optional") {
    return okValue(undefined, issues);
  }
  return failValue(issues);
}

function emptyIssue(context: QueryDecodeContext, input: readonly string[]): QueryIssue {
  return createQueryIssue({
    key: context.key,
    code: "empty",
    input,
    message: `"${labelOf(context)}" was present but empty.`,
    path: context.path,
  });
}

function missingIssue(context: QueryDecodeContext): QueryIssue {
  return createQueryIssue({
    key: context.key,
    code: "missing",
    message: `"${labelOf(context)}" is required but was absent.`,
    path: context.path,
  });
}

function asyncRequiredIssue(
  context: QueryDecodeContext,
  input: readonly string[] | undefined,
): QueryIssue {
  return createQueryIssue({
    key: context.key,
    code: "async_required",
    input,
    message: `"${labelOf(context)}" uses asynchronous validation; call the asynchronous decode instead.`,
    path: context.path,
  });
}

/** A codec or refinement that throws is reported like any other failure, never propagated. */
function thrownIssue(
  context: QueryDecodeContext,
  input: readonly string[] | undefined,
  code: "invalid" | "validation_failed",
  error: unknown,
): QueryIssue {
  const detail = error instanceof Error ? error.message : String(error);
  const verb = code === "invalid" ? "could not be decoded" : "failed validation";
  return createQueryIssue({
    key: context.key,
    code,
    input,
    message: `"${labelOf(context)}" ${verb}: ${detail}`,
    path: context.path,
  });
}

function toValidationIssues(
  context: QueryDecodeContext,
  result: QueryRefinementResult<unknown> & { ok: false },
): readonly QueryIssue[] {
  if (result.issues.length === 0) {
    return [
      createQueryIssue({
        key: context.key,
        code: "validation_failed",
        message: `"${labelOf(context)}" failed validation without an explanation.`,
        path: context.path,
      }),
    ];
  }
  return result.issues.map((issue) =>
    createQueryIssue({
      key: context.key,
      code: "validation_failed",
      message: issue.message,
      path: [...context.path, ...(issue.path ?? [])],
    }),
  );
}

/** A failure that names no issue would otherwise recover silently. */
function explained(
  result: QueryValueResult<unknown>,
  context: QueryDecodeContext,
  input: readonly string[],
): QueryValueResult<unknown> {
  if (result.ok || result.issues.length > 0) {
    return result;
  }
  return failValue([
    createQueryIssue({
      key: context.key,
      code: "invalid",
      input,
      message: `"${labelOf(context)}" was rejected without an explanation.`,
      path: context.path,
    }),
  ]);
}

/** Presence, repetition, and emptiness are settled before the codec sees a value. */
function prepare(
  state: ParamState,
  input: readonly string[],
  context: QueryDecodeContext,
): Prepared {
  if (input.length === 0) {
    if (state.presence === "default") {
      return { settled: okValue(handOut(state.defaultValue), []) };
    }
    if (state.presence === "optional") {
      return { settled: okValue(undefined, []) };
    }
    return { settled: failValue([missingIssue(context)]) };
  }

  const issues: QueryIssue[] = [];
  let values = input;

  if (!state.consumesMultipleValues && values.length > 1) {
    issues.push(
      createQueryIssue({
        key: context.key,
        code: "unexpected_multiple_values",
        input,
        message: `"${labelOf(context)}" accepts a single value; the first of ${String(input.length)} was used.`,
        path: context.path,
      }),
    );
    values = [values[0] ?? ""];
  }

  if (values.length === 1 && values[0] === "") {
    if (state.nullable) {
      return { settled: okValue(null, issues) };
    }
    if (!state.consumesMultipleValues && !state.allowEmpty) {
      issues.push(emptyIssue(context, input));
      return { settled: recover(state, issues) };
    }
  }

  return { values, issues };
}

function decodeRaw(
  state: ParamState,
  values: readonly string[],
  context: QueryDecodeContext,
): QueryValueResult<unknown> {
  try {
    return explained(state.raw.decode(values, context), context, values);
  } catch (error) {
    return failValue([thrownIssue(context, values, "invalid", error)]);
  }
}

async function decodeRawAsync(
  state: ParamState,
  values: readonly string[],
  context: QueryDecodeContext,
): Promise<QueryValueResult<unknown>> {
  try {
    const result =
      state.raw.decodeAsync === undefined
        ? state.raw.decode(values, context)
        : await state.raw.decodeAsync(values, context);
    return explained(result, context, values);
  } catch (error) {
    return failValue([thrownIssue(context, values, "invalid", error)]);
  }
}

/** Presence handling plus the codec, without refinements. */
function decodeWithoutRefinements(
  state: ParamState,
  input: readonly string[],
  context: QueryDecodeContext,
): QueryValueResult<unknown> {
  const prepared = prepare(state, input, context);
  if ("settled" in prepared) {
    return prepared.settled;
  }
  const decoded = decodeRaw(state, prepared.values, context);
  return decoded.ok
    ? okValue(decoded.value, [...prepared.issues, ...decoded.issues])
    : recover(state, [...prepared.issues, ...decoded.issues]);
}

/** Run the refinements synchronously on a decoded value; an asynchronous one cannot settle here. */
function refineValue(
  state: ParamState,
  value: unknown,
  issues: readonly QueryIssue[],
  context: QueryDecodeContext,
  input: readonly string[] | undefined,
): QueryValueResult<unknown> {
  // Refinements never see `null` or `undefined`, even when a codec decodes one (JSON `null`).
  if (value === null || value === undefined) {
    return okValue(value, issues);
  }
  let current: unknown = value;
  for (const refinement of state.refinements) {
    if (refinement.async === true) {
      return recover(state, [...issues, asyncRequiredIssue(context, input)]);
    }
    let outcome: QueryRefinementResult<unknown> | PromiseLike<QueryRefinementResult<unknown>>;
    try {
      outcome = refinement.refine(current, context);
    } catch (error) {
      return recover(state, [...issues, thrownIssue(context, input, "validation_failed", error)]);
    }
    if (isPromiseLike(outcome)) {
      // The promise cannot be used here; its eventual rejection must not become unhandled.
      outcome.then(ignore, ignore);
      return recover(state, [...issues, asyncRequiredIssue(context, input)]);
    }
    if (!outcome.ok) {
      return recover(state, [...issues, ...toValidationIssues(context, outcome)]);
    }
    current = outcome.value;
  }
  return okValue(current, issues);
}

async function refineValueAsync(
  state: ParamState,
  value: unknown,
  issues: readonly QueryIssue[],
  context: QueryDecodeContext,
  input: readonly string[] | undefined,
): Promise<QueryValueResult<unknown>> {
  if (value === null || value === undefined) {
    return okValue(value, issues);
  }
  let current: unknown = value;
  for (const refinement of state.refinements) {
    let outcome: QueryRefinementResult<unknown>;
    try {
      // Refinements form a pipeline: each one may transform the value the next one receives.
      // oxlint-disable-next-line no-await-in-loop
      outcome = await refinement.refine(current, context);
    } catch (error) {
      return recover(state, [...issues, thrownIssue(context, input, "validation_failed", error)]);
    }
    if (!outcome.ok) {
      return recover(state, [...issues, ...toValidationIssues(context, outcome)]);
    }
    current = outcome.value;
  }
  return okValue(current, issues);
}

function decodeWithState(
  state: ParamState,
  input: readonly string[],
  context: QueryDecodeContext,
): QueryValueResult<unknown> {
  const prepared = prepare(state, input, context);
  if ("settled" in prepared) {
    return prepared.settled;
  }
  const decoded = decodeRaw(state, prepared.values, context);
  const issues = [...prepared.issues, ...decoded.issues];
  if (!decoded.ok) {
    return recover(state, issues);
  }
  return refineValue(state, decoded.value, issues, context, input);
}

async function decodeWithStateAsync(
  state: ParamState,
  input: readonly string[],
  context: QueryDecodeContext,
): Promise<QueryValueResult<unknown>> {
  const prepared = prepare(state, input, context);
  if ("settled" in prepared) {
    return prepared.settled;
  }
  const decoded = await decodeRawAsync(state, prepared.values, context);
  const issues = [...prepared.issues, ...decoded.issues];
  if (!decoded.ok) {
    return recover(state, issues);
  }
  return refineValueAsync(state, decoded.value, issues, context, input);
}

/** Refinements run first-to-last when decoding, so their inverses run last-to-first. */
function unrefine(state: ParamState, value: unknown): unknown {
  let current: unknown = value;
  for (let index = state.refinements.length - 1; index >= 0; index -= 1) {
    const refinement = state.refinements[index];
    if (refinement?.encode !== undefined) {
      current = refinement.encode(current);
    }
  }
  return current;
}

function encodeWithState(
  state: ParamState,
  value: unknown,
  context: QueryEncodeContext,
): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (value === null) {
    return state.nullable ? [""] : [];
  }
  return state.raw.encode(unrefine(state, value), context);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Defaults are shared by every decode of every runtime that uses the model, so they are copied
 * and frozen. A transaction that tries to mutate one fails instead of corrupting the next request.
 */
function frozenCopy<TValue>(value: TValue): TValue {
  if (value instanceof Date) {
    return new Date(value.getTime()) as TValue;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item: unknown) => frozenCopy(item))) as TValue;
  }
  if (isPlainObject(value)) {
    return freezeRecord(
      Object.entries(value).map(([key, item]) => [key, frozenCopy(item)]),
    ) as TValue;
  }
  return value;
}

function assertDefaultDecodes(state: ParamState): void {
  const context = { key: "default", path: [] };
  const encoded = encodeWithState(state, state.defaultValue, context);
  const result = decodeWithoutRefinements(state, encoded, context);
  if (!result.ok || result.issues.length > 0) {
    const detail = result.issues.map((issue) => issue.message).join(" ");
    throw new TypeError(`A default value is not accepted by its own parameter: ${detail}`);
  }
}

function stringsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Reads the values of one query key. */
export type QueryKeySource = (queryKey: string) => readonly string[];

/** How a parameter spanning several query keys decodes and encodes; set for objects. */
interface Composite {
  decode(
    source: QueryKeySource,
    queryKey: string,
    context: QueryDecodeContext,
  ): QueryValueResult<unknown>;
  decodeAsync(
    source: QueryKeySource,
    queryKey: string,
    context: QueryDecodeContext,
  ): Promise<QueryValueResult<unknown>>;
  encode(value: unknown, queryKey: string, context: QueryEncodeContext, out: QueryEntry[]): void;
}

const composites = new WeakMap<QueryParamBase, Composite>();

function fieldContext(context: QueryDecodeContext, name: string): QueryDecodeContext {
  return { key: context.key, path: [...context.path, name] };
}

function fieldKey(queryKey: string, name: string): string {
  return `${queryKey}.${name}`;
}

/**
 * Every query key a parameter reads when it sits under `queryKey`. A model calls this when it is
 * defined, which is where a `fields` record that `param.object` did not create is rejected.
 */
export function paramQueryKeys(param: QueryParamBase, queryKey: string): readonly string[] {
  if (param.fields === undefined) {
    return [queryKey];
  }
  if (!composites.has(param)) {
    throw new TypeError(`"${queryKey}" has fields but was not created by param.object().`);
  }
  return Object.entries(param.fields).flatMap(([name, field]) =>
    paramQueryKeys(field, fieldKey(queryKey, name)),
  );
}

/** Decode a parameter from the query keys it owns under `queryKey`. */
export function decodeParam(
  param: QueryParamBase,
  source: QueryKeySource,
  queryKey: string,
  context: QueryDecodeContext,
): QueryValueResult<unknown> {
  const composite = composites.get(param);
  if (composite !== undefined) {
    return composite.decode(source, queryKey, context);
  }
  return (param as QueryParam<unknown>).codec.decode(source(queryKey), context);
}

/** The asynchronous counterpart of {@link decodeParam}. */
export async function decodeParamAsync(
  param: QueryParamBase,
  source: QueryKeySource,
  queryKey: string,
  context: QueryDecodeContext,
): Promise<QueryValueResult<unknown>> {
  const composite = composites.get(param);
  if (composite !== undefined) {
    return composite.decodeAsync(source, queryKey, context);
  }
  const { codec } = param as QueryParam<unknown>;
  const values = source(queryKey);
  return codec.decodeAsync === undefined
    ? codec.decode(values, context)
    : codec.decodeAsync(values, context);
}

/**
 * Append a parameter's canonical entries under `queryKey`. A value equal to the parameter's
 * default writes nothing; an object omits each field equal to its own default.
 */
export function encodeParam(
  param: QueryParamBase,
  value: unknown,
  queryKey: string,
  context: QueryEncodeContext,
  out: QueryEntry[],
): void {
  const composite = composites.get(param);
  if (composite !== undefined) {
    composite.encode(value, queryKey, context, out);
    return;
  }
  const { codec, defaultValue } = param as QueryParam<unknown>;
  const encoded = codec.encode(value, context);
  if (param.presence === "default" && stringsEqual(encoded, codec.encode(defaultValue, context))) {
    return;
  }
  for (const item of encoded) {
    out.push([queryKey, item]);
  }
}

function assembleObject(
  names: readonly string[],
  results: readonly QueryValueResult<unknown>[],
): QueryValueResult<unknown> {
  const issues: QueryIssue[] = [];
  const entries: (readonly [string, unknown])[] = [];
  let failed = false;
  for (const [index, name] of names.entries()) {
    const result = results[index];
    if (result === undefined) {
      continue;
    }
    issues.push(...result.issues);
    if (result.ok) {
      entries.push([name, result.value]);
    } else {
      failed = true;
    }
  }
  return failed ? failValue(issues) : okValue(freezeRecord(entries), issues);
}

function createComposite(state: ParamState): Composite {
  const fields = state.fields ?? {};
  const names = Object.keys(fields);
  const isAbsent = (source: QueryKeySource, queryKey: string): boolean =>
    state.presence === "optional" &&
    names.every((name) => {
      const field = fields[name];
      return (
        field === undefined ||
        paramQueryKeys(field, fieldKey(queryKey, name)).every((key) => source(key).length === 0)
      );
    });

  return {
    decode: (source, queryKey, context) => {
      if (isAbsent(source, queryKey)) {
        return okValue(undefined, []);
      }
      const results = names.map((name) =>
        decodeParam(fields[name]!, source, fieldKey(queryKey, name), fieldContext(context, name)),
      );
      const assembled = assembleObject(names, results);
      if (!assembled.ok) {
        return recover(state, assembled.issues);
      }
      return refineValue(state, assembled.value, assembled.issues, context, undefined);
    },
    decodeAsync: async (source, queryKey, context) => {
      if (isAbsent(source, queryKey)) {
        return okValue(undefined, []);
      }
      const results = await Promise.all(
        names.map(async (name) =>
          decodeParamAsync(
            fields[name]!,
            source,
            fieldKey(queryKey, name),
            fieldContext(context, name),
          ),
        ),
      );
      const assembled = assembleObject(names, results);
      if (!assembled.ok) {
        return recover(state, assembled.issues);
      }
      return refineValueAsync(state, assembled.value, assembled.issues, context, undefined);
    },
    encode: (value, queryKey, context, out) => {
      if (value === undefined) {
        return;
      }
      const raw = unrefine(state, value);
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new TypeError(`"${labelOf(context)}" can only be written from an object.`);
      }
      const record = raw as Readonly<Record<string, unknown>>;
      for (const name of names) {
        encodeParam(
          fields[name]!,
          Object.hasOwn(record, name) ? record[name] : undefined,
          fieldKey(queryKey, name),
          fieldContext(context, name),
          out,
        );
      }
    },
  };
}

/** An object spans several keys, so its single-key codec only explains where to decode it. */
const objectRawCodec: RawParamCodec = {
  decode: (input, context) =>
    invalid(
      context,
      input,
      `"${labelOf(context)}" is an object parameter; decode it through a query model, which reads one key per field.`,
    ),
  encode: (_value, context) => {
    throw new TypeError(
      `"${labelOf(context)}" is an object parameter; encode it through a query model, which writes one key per field.`,
    );
  },
};

function createParam(state: ParamState): LooseParamBuilder {
  const codec: QueryCodec<unknown> = {
    decode: (input, context) => decodeWithState(state, input, context),
    decodeAsync: async (input, context) => decodeWithStateAsync(state, input, context),
    encode: (value, context) => encodeWithState(state, value, context),
  };
  const built: LooseParamBuilder = {
    kind: state.kind,
    presence: state.presence,
    consumesMultipleValues: state.consumesMultipleValues,
    description: state.description,
    ...(state.fields === undefined ? {} : { fields: state.fields }),
    codec,
    get defaultValue() {
      return handOut(state.defaultValue);
    },
    default: (value) => {
      state.reject?.("default");
      const next: ParamState = { ...state, presence: "default", defaultValue: frozenCopy(value) };
      assertDefaultDecodes(next);
      return createParam(next) as QueryParam<unknown, "default">;
    },
    describe: (description) => createParam({ ...state, description }),
    nullable: () => {
      state.reject?.("nullable");
      if (state.consumesMultipleValues) {
        throw new TypeError(
          "nullable() is not available on a parameter that consumes repeated values; an empty value already means an empty list. Use optional() instead.",
        );
      }
      return createParam({ ...state, nullable: true });
    },
    optional: () =>
      createParam({
        ...state,
        presence: "optional",
        defaultValue: undefined,
      }) as QueryParamBuilder<unknown, "optional">,
    refine: <TOutput>(refinement: QueryRefinement<unknown, TOutput>) =>
      createParam({
        ...state,
        refinements: [...state.refinements, refinement],
      }) as QueryParamBuilder<TOutput>,
  };
  if (state.compose !== undefined) {
    composites.set(built, state.compose(state));
  }
  return built;
}

function baseState(
  kind: QueryParamKind,
  raw: RawParamCodec,
  overrides: Partial<ParamState> = {},
): ParamState {
  return {
    kind,
    raw,
    presence: "required",
    defaultValue: undefined,
    nullable: false,
    allowEmpty: false,
    consumesMultipleValues: false,
    refinements: [],
    description: undefined,
    fields: undefined,
    compose: undefined,
    reject: undefined,
    ...overrides,
  };
}

function assertOrderedBounds(
  family: string,
  lower: readonly [name: string, value: number | undefined],
  upper: readonly [name: string, value: number | undefined],
): void {
  if (lower[1] !== undefined && upper[1] !== undefined && lower[1] > upper[1]) {
    throw new TypeError(
      `param.${family}(): ${lower[0]} (${String(lower[1])}) must not exceed ${upper[0]} (${String(upper[1])}).`,
    );
  }
}

function outOfRange(
  context: QueryDecodeContext,
  input: readonly string[],
  message: string,
): QueryValueResult<unknown> {
  return failValue([
    createQueryIssue({
      key: context.key,
      code: "out_of_range",
      input,
      message,
      path: context.path,
    }),
  ]);
}

function invalid(
  context: QueryDecodeContext,
  input: readonly string[],
  message: string,
): QueryValueResult<unknown> {
  return failValue([
    createQueryIssue({
      key: context.key,
      code: "invalid",
      input,
      message,
      path: context.path,
    }),
  ]);
}

function createTextCodec(options: TextParamOptions): RawParamCodec {
  assertOrderedBounds("text", ["minLength", options.minLength], ["maxLength", options.maxLength]);
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      const value = options.trim === true ? raw.trim() : raw;
      // Trimming can produce an empty value after the presence rules already ran.
      if (value === "" && options.allowEmpty !== true) {
        return failValue([emptyIssue(context, input)]);
      }
      if (options.minLength !== undefined && value.length < options.minLength) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at least ${String(options.minLength)} characters.`,
        );
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at most ${String(options.maxLength)} characters.`,
        );
      }
      return okValue(value);
    },
    encode: (value) => [String(value)],
  };
}

const integerPattern = /^[+-]?\d+$/u;

function createIntegerCodec(options: IntegerParamOptions): RawParamCodec {
  assertOrderedBounds("integer", ["min", options.min], ["max", options.max]);
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      if (!integerPattern.test(raw)) {
        return invalid(context, input, `"${labelOf(context)}" must be an integer.`);
      }
      const value = Number(raw);
      if (!Number.isSafeInteger(value)) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" is outside the safe integer range.`,
        );
      }
      if (options.min !== undefined && value < options.min) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at least ${String(options.min)}.`,
        );
      }
      if (options.max !== undefined && value > options.max) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at most ${String(options.max)}.`,
        );
      }
      // "-0" would otherwise round-trip as "0" while comparing unequal.
      return okValue(value === 0 ? 0 : value);
    },
    encode: (value) => [String(value)],
  };
}

/** Plain decimal notation with an optional exponent; no hexadecimal, octal, or named values. */
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

function createNumberCodec(options: NumberParamOptions): RawParamCodec {
  assertOrderedBounds("number", ["min", options.min], ["max", options.max]);
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      if (!numberPattern.test(raw)) {
        return invalid(context, input, `"${labelOf(context)}" must be a decimal number.`);
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        return invalid(context, input, `"${labelOf(context)}" must be a finite number.`);
      }
      if (options.min !== undefined && value < options.min) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at least ${String(options.min)}.`,
        );
      }
      if (options.max !== undefined && value > options.max) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at most ${String(options.max)}.`,
        );
      }
      return okValue(value === 0 ? 0 : value);
    },
    encode: (value) => [String(value)],
  };
}

const defaultTruthy: readonly string[] = ["true", "1", "yes", "on"];
const defaultFalsy: readonly string[] = ["false", "0", "no", "off"];

function createBooleanCodec(options: BooleanParamOptions): RawParamCodec {
  const truthy = options.truthy ?? defaultTruthy;
  const falsy = options.falsy ?? defaultFalsy;
  if (truthy.length === 0 || falsy.length === 0) {
    throw new TypeError("param.boolean(): truthy and falsy each need at least one spelling.");
  }
  const truthySet = new Set(truthy.map((spelling) => spelling.toLowerCase()));
  const falsySet = new Set(falsy.map((spelling) => spelling.toLowerCase()));
  for (const spelling of truthySet) {
    if (falsySet.has(spelling)) {
      throw new TypeError(`param.boolean(): "${spelling}" is listed as both truthy and falsy.`);
    }
  }
  return {
    decode: (input, context) => {
      const raw = (input[0] ?? "").toLowerCase();
      if (truthySet.has(raw)) {
        return okValue(true);
      }
      if (falsySet.has(raw)) {
        return okValue(false);
      }
      return invalid(
        context,
        input,
        `"${labelOf(context)}" must be one of ${[...truthy, ...falsy].join(", ")}.`,
      );
    },
    encode: (value) => [value === true ? (truthy[0] ?? "true") : (falsy[0] ?? "false")],
  };
}

function createChoiceCodec(choices: readonly string[]): RawParamCodec {
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      if (choices.includes(raw)) {
        return okValue(raw);
      }
      return failValue([
        createQueryIssue({
          key: context.key,
          code: "unknown_choice",
          input,
          message: `"${labelOf(context)}" must be one of ${choices.join(", ")}.`,
          path: context.path,
        }),
      ]);
    },
    encode: (value) => [String(value)],
  };
}

const calendarDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** RFC 3339 with a `Z` or an offset; a space stands for a `+` that form decoding turned into one. */
const instantPattern =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:[Zz]|([+\- ])(\d{2}):(\d{2}))$/u;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isValidDay(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (lengths[month - 1] ?? 0);
}

function isCalendarDate(value: string): boolean {
  const match = calendarDatePattern.exec(value);
  return match !== null && isValidDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function padded(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

function isValidInstant(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

/** The years a four-digit canonical spelling can hold. */
function isWritableYear(value: Date): boolean {
  const year = value.getUTCFullYear();
  return year >= 1 && year <= 9999;
}

/** Seconds always, milliseconds only when they are not zero, always in UTC. */
function formatInstant(value: Date): string {
  const date = `${padded(value.getUTCFullYear(), 4)}-${padded(value.getUTCMonth() + 1)}-${padded(value.getUTCDate())}`;
  const time = `${padded(value.getUTCHours())}:${padded(value.getUTCMinutes())}:${padded(value.getUTCSeconds())}`;
  const milliseconds = value.getUTCMilliseconds();
  return `${date}T${time}${milliseconds === 0 ? "" : `.${padded(milliseconds, 3)}`}Z`;
}

function createDateCodec(options: DateParamOptions): RawParamCodec {
  const { min, max } = options;
  for (const [name, bound] of [
    ["min", min],
    ["max", max],
  ] as const) {
    if (bound !== undefined && !isCalendarDate(bound)) {
      throw new TypeError(
        `param.date(): ${name} ("${bound}") must be a calendar date written YYYY-MM-DD.`,
      );
    }
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new TypeError(`param.date(): min (${min}) must not exceed max (${max}).`);
  }
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      if (!isCalendarDate(raw)) {
        return invalid(
          context,
          input,
          `"${labelOf(context)}" must be a calendar date written YYYY-MM-DD.`,
        );
      }
      // Fixed-width dates sort as text, so the bounds compare as strings.
      if (min !== undefined && raw < min) {
        return outOfRange(context, input, `"${labelOf(context)}" must be on or after ${min}.`);
      }
      if (max !== undefined && raw > max) {
        return outOfRange(context, input, `"${labelOf(context)}" must be on or before ${max}.`);
      }
      return okValue(raw);
    },
    encode: (value) => [String(value)],
  };
}

/** Parse RFC 3339 into a Date, or `undefined` when a field is out of range. */
function parseInstant(match: RegExpExecArray): Date | undefined {
  const field = (index: number): number => Number(match[index] ?? "0");
  const [year, month, day, hours, minutes, seconds] = [1, 2, 3, 4, 5, 6].map(field);
  const hasOffset = match[8] !== undefined;
  if (
    !isValidDay(year ?? 0, month ?? 0, day ?? 0) ||
    (hours ?? 0) > 23 ||
    (minutes ?? 0) > 59 ||
    (seconds ?? 0) > 59 ||
    (hasOffset && (field(9) > 23 || field(10) > 59))
  ) {
    return undefined;
  }
  // Date.UTC maps the years 0 to 99 onto 1900 to 1999, so the year is set on its own.
  const instant = new Date(0);
  instant.setUTCFullYear(year ?? 0, (month ?? 1) - 1, day ?? 1);
  const milliseconds = match[7] === undefined ? 0 : Number(`${match[7]}00`.slice(0, 3));
  instant.setUTCHours(hours ?? 0, minutes ?? 0, seconds ?? 0, milliseconds);
  const offsetMinutes = hasOffset ? (match[8] === "-" ? -1 : 1) * (field(9) * 60 + field(10)) : 0;
  return new Date(instant.getTime() - offsetMinutes * 60_000);
}

function createDatetimeCodec(options: DatetimeParamOptions): RawParamCodec {
  const { min, max } = options;
  for (const [name, bound] of [
    ["min", min],
    ["max", max],
  ] as const) {
    if (bound !== undefined && !isValidInstant(bound)) {
      throw new TypeError(`param.datetime(): ${name} must be a valid Date.`);
    }
  }
  if (min !== undefined && max !== undefined && min.getTime() > max.getTime()) {
    throw new TypeError(
      `param.datetime(): min (${formatInstant(min)}) must not exceed max (${formatInstant(max)}).`,
    );
  }
  return {
    decode: (input, context) => {
      const raw = input[0] ?? "";
      const match = instantPattern.exec(raw);
      if (match === null) {
        return invalid(
          context,
          input,
          `"${labelOf(context)}" must be a date and time with Z or an offset, such as 2026-09-24T10:00:00Z.`,
        );
      }
      const value = parseInstant(match);
      if (value === undefined) {
        return invalid(context, input, `"${labelOf(context)}" is not a real date and time.`);
      }
      if (!isWritableYear(value)) {
        return invalid(
          context,
          input,
          `"${labelOf(context)}" falls outside the years 0001 to 9999 in UTC.`,
        );
      }
      if (min !== undefined && value.getTime() < min.getTime()) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at or after ${formatInstant(min)}.`,
        );
      }
      if (max !== undefined && value.getTime() > max.getTime()) {
        return outOfRange(
          context,
          input,
          `"${labelOf(context)}" must be at or before ${formatInstant(max)}.`,
        );
      }
      return okValue(value);
    },
    encode: (value, context) => {
      if (!isValidInstant(value)) {
        throw new TypeError(`"${labelOf(context)}" can only be written from a valid Date.`);
      }
      if (!isWritableYear(value)) {
        throw new RangeError(
          `"${labelOf(context)}" can only be written for the years 0001 to 9999 in UTC.`,
        );
      }
      return [formatInstant(value)];
    },
  };
}

interface ListPreparation {
  readonly kept: readonly string[];
  readonly dropped: boolean;
}

/** A single empty value is the canonical spelling of an empty list, so it is not an issue. */
function isExplicitlyEmptyList(input: readonly string[]): boolean {
  return input.length === 1 && input[0] === "";
}

function prepareListValues(input: readonly string[]): ListPreparation {
  const kept: string[] = [];
  let dropped = false;
  for (const value of input) {
    if (value === "") {
      dropped = true;
      continue;
    }
    kept.push(value);
  }
  return { kept, dropped };
}

function collectListItems(
  input: readonly string[],
  preparation: ListPreparation,
  itemResults: readonly QueryValueResult<unknown>[],
  context: QueryDecodeContext,
  options: ListParamOptions,
): QueryValueResult<unknown> {
  const issues: QueryIssue[] = [];
  const items: unknown[] = [];
  let failed = false;

  if (preparation.dropped) {
    issues.push(
      createQueryIssue({
        key: context.key,
        code: "empty",
        input,
        message: `"${labelOf(context)}" ignored empty list entries.`,
        path: context.path,
      }),
    );
  }

  for (const result of itemResults) {
    issues.push(...result.issues);
    if (result.ok) {
      items.push(result.value);
    } else {
      failed = true;
    }
  }

  if (failed) {
    return failValue(issues);
  }
  if (options.minItems !== undefined && items.length < options.minItems) {
    issues.push(
      createQueryIssue({
        key: context.key,
        code: "out_of_range",
        input,
        message: `"${labelOf(context)}" needs at least ${String(options.minItems)} entries.`,
        path: context.path,
      }),
    );
    return failValue(issues);
  }
  if (options.maxItems !== undefined && items.length > options.maxItems) {
    issues.push(
      createQueryIssue({
        key: context.key,
        code: "out_of_range",
        input,
        message: `"${labelOf(context)}" allows at most ${String(options.maxItems)} entries.`,
        path: context.path,
      }),
    );
    return failValue(issues);
  }

  return okValue(items as readonly unknown[], issues);
}

function createListCodec(item: QueryParam<unknown>, options: ListParamOptions): RawParamCodec {
  assertOrderedBounds("list", ["minItems", options.minItems], ["maxItems", options.maxItems]);
  const itemContext = (context: QueryDecodeContext, index: number): QueryDecodeContext => ({
    key: context.key,
    path: [...context.path, index],
  });

  return {
    decode: (input, context) => {
      if (isExplicitlyEmptyList(input)) {
        return okValue([]);
      }
      const preparation = prepareListValues(input);
      const results = preparation.kept.map((value, index) =>
        item.codec.decode([value], itemContext(context, index)),
      );
      return collectListItems(input, preparation, results, context, options);
    },
    decodeAsync: async (input, context) => {
      if (isExplicitlyEmptyList(input)) {
        return okValue([]);
      }
      const preparation = prepareListValues(input);
      const results = await Promise.all(
        preparation.kept.map(async (value, index) => {
          const scoped = itemContext(context, index);
          return item.codec.decodeAsync === undefined
            ? item.codec.decode([value], scoped)
            : item.codec.decodeAsync([value], scoped);
        }),
      );
      return collectListItems(input, preparation, results, context, options);
    },
    encode: (value, context) => {
      const items = value as readonly unknown[];
      if (items.length === 0) {
        return [""];
      }
      const values: string[] = [];
      for (const [index, entry] of items.entries()) {
        values.push(
          ...item.codec.encode(entry, { key: context.key, path: [...context.path, index] }),
        );
      }
      return values;
    },
  };
}

function positionContext(context: QueryDecodeContext, index: number): QueryDecodeContext {
  return { key: context.key, path: [...context.path, index] };
}

/** Too few values fails every missing position; too many keeps the tuple and drops the extras. */
function collectTuple(
  input: readonly string[],
  length: number,
  results: readonly (QueryValueResult<unknown> | undefined)[],
  context: QueryDecodeContext,
): QueryValueResult<unknown> {
  const issues: QueryIssue[] = [];
  const values: unknown[] = [];
  let failed = false;

  for (const [index, result] of results.entries()) {
    if (result === undefined) {
      failed = true;
      const position = positionContext(context, index);
      issues.push(
        createQueryIssue({
          key: context.key,
          code: "missing",
          input,
          message: `"${labelOf(context)}" needs ${String(length)} values; position ${String(index)} is missing.`,
          path: position.path,
        }),
      );
      continue;
    }
    issues.push(...result.issues);
    if (result.ok) {
      values.push(result.value);
    } else {
      failed = true;
    }
  }

  if (input.length > length) {
    issues.push(
      createQueryIssue({
        key: context.key,
        code: "unexpected_multiple_values",
        input: input.slice(length),
        message: `"${labelOf(context)}" has ${String(length)} positions; ${String(input.length - length)} extra values were ignored.`,
        path: positionContext(context, length).path,
      }),
    );
  }

  return failed ? failValue(issues) : okValue(values as readonly unknown[], issues);
}

function createTupleCodec(items: readonly QueryParam<unknown>[]): RawParamCodec {
  return {
    decode: (input, context) => {
      const results = items.map((item, index) =>
        index < input.length
          ? item.codec.decode([input[index] ?? ""], positionContext(context, index))
          : undefined,
      );
      return collectTuple(input, items.length, results, context);
    },
    decodeAsync: async (input, context) => {
      const results = await Promise.all(
        items.map(async (item, index) => {
          if (index >= input.length) {
            return undefined;
          }
          const values = [input[index] ?? ""];
          const scoped = positionContext(context, index);
          return item.codec.decodeAsync === undefined
            ? item.codec.decode(values, scoped)
            : item.codec.decodeAsync(values, scoped);
        }),
      );
      return collectTuple(input, items.length, results, context);
    },
    encode: (value, context) => {
      if (!Array.isArray(value) || value.length !== items.length) {
        throw new TypeError(
          `"${labelOf(context)}" can only be written from a tuple of ${String(items.length)} values.`,
        );
      }
      return items.map((item, index) => {
        const encoded = item.codec.encode(value[index], {
          key: context.key,
          path: [...context.path, index],
        });
        if (encoded.length !== 1) {
          throw new TypeError(
            `"${labelOf(context)}" position ${String(index)} must write exactly one value.`,
          );
        }
        return encoded[0] ?? "";
      });
    },
  };
}

/** Code-unit order, the order `Array.prototype.sort` uses for strings. */
function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Copy parsed JSON into frozen arrays and plain objects with sorted keys, so two spellings of one
 * value decode to identical structures. A number JSON cannot write back, such as `1e400`, throws.
 */
function freezeJson(value: unknown): QueryJsonValue {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("it holds a number too large to write back");
    }
    return value === 0 ? 0 : value;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item: unknown) => freezeJson(item)));
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Readonly<Record<string, unknown>>;
    return freezeRecord(
      Object.keys(record)
        .toSorted(compareCodeUnits)
        .map((key) => [key, freezeJson(record[key])]),
    ) as QueryJsonValue;
  }
  return value as QueryJsonValue;
}

function describeNonJson(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "number") {
    return "a non-finite number";
  }
  if (typeof value === "object" && value !== null) {
    return `a ${value.constructor?.name ?? "non-plain"} object`;
  }
  return `a ${typeof value}`;
}

/** JSON with object keys sorted by code unit and no whitespace: one spelling per value. */
function writeJson(value: unknown, context: QueryEncodeContext, ancestors: Set<object>): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value === 0 ? "0" : JSON.stringify(value);
  }
  if (Array.isArray(value) || isPlainObject(value)) {
    if (ancestors.has(value)) {
      throw new TypeError(`"${labelOf(context)}" holds a circular structure JSON cannot write.`);
    }
    ancestors.add(value);
    let written: string;
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        items.push(writeJson(value[index], context, ancestors));
      }
      written = `[${items.join(",")}]`;
    } else {
      const record = value;
      const members = Object.keys(record)
        .toSorted(compareCodeUnits)
        .map((key) => `${JSON.stringify(key)}:${writeJson(record[key], context, ancestors)}`);
      written = `{${members.join(",")}}`;
    }
    ancestors.delete(value);
    return written;
  }
  throw new TypeError(
    `"${labelOf(context)}" holds ${describeNonJson(value)}, which JSON cannot represent.`,
  );
}

function createJsonCodec(): RawParamCodec {
  return {
    decode: (input, context) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(input[0] ?? "");
      } catch {
        return invalid(context, input, `"${labelOf(context)}" must be valid JSON.`);
      }
      try {
        return okValue(freezeJson(parsed));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return invalid(context, input, `"${labelOf(context)}" is not usable JSON: ${detail}.`);
      }
    },
    encode: (value, context) => [writeJson(value, context, new Set())],
  };
}

function toRawCodec(codec: QueryCodec<unknown>): RawParamCodec {
  const raw: RawParamCodec = {
    decode: (input, context) => codec.decode(input, context),
    encode: (value, context) => codec.encode(value, context),
  };
  if (codec.decodeAsync === undefined) {
    return raw;
  }
  return { ...raw, decodeAsync: (input, context) => codec.decodeAsync!(input, context) };
}

/** Create a boolean query parameter without retaining unrelated built-in codecs. */
export function booleanParam(
  options: BooleanParamOptions = {},
): QueryParamBuilder<boolean, "required"> {
  return createParam(baseState("boolean", createBooleanCodec(options))) as QueryParamBuilder<
    boolean,
    "required"
  >;
}

/** Create a choice query parameter without retaining unrelated built-in codecs. */
export function choiceParam<const TChoice extends string>(
  choices: readonly TChoice[],
): QueryParamBuilder<TChoice, "required"> {
  return createParam(baseState("choice", createChoiceCodec(choices))) as QueryParamBuilder<
    TChoice,
    "required"
  >;
}

/** Create a custom query parameter without retaining unrelated built-in codecs. */
export function customParam<TValue>(
  codec: QueryCodec<TValue>,
  options: CustomParamOptions = {},
): QueryParamBuilder<TValue, "required"> {
  return createParam(
    baseState(options.kind ?? "custom", toRawCodec(codec), {
      consumesMultipleValues: options.consumesMultipleValues ?? false,
    }),
  ) as QueryParamBuilder<TValue, "required">;
}

/** Create a calendar-date query parameter without retaining unrelated built-in codecs. */
export function dateParam(options: DateParamOptions = {}): QueryParamBuilder<string, "required"> {
  return createParam(baseState("date", createDateCodec(options))) as QueryParamBuilder<
    string,
    "required"
  >;
}

/** Create an instant query parameter without retaining unrelated built-in codecs. */
export function datetimeParam(
  options: DatetimeParamOptions = {},
): QueryParamBuilder<Date, "required"> {
  return createParam(baseState("datetime", createDatetimeCodec(options))) as QueryParamBuilder<
    Date,
    "required"
  >;
}

/** Create an integer query parameter without retaining unrelated built-in codecs. */
export function integerParam(
  options: IntegerParamOptions = {},
): QueryParamBuilder<number, "required"> {
  return createParam(baseState("integer", createIntegerCodec(options))) as QueryParamBuilder<
    number,
    "required"
  >;
}

/**
 * Create a list query parameter without retaining unrelated built-in codecs.
 *
 * The item parameter must consume a single value each; a list of lists has no representation in
 * a query string and is rejected here.
 */
export function listParam<TItem>(
  item: QueryParam<TItem>,
  options: ListParamOptions = {},
): QueryParamBuilder<readonly TItem[], "required"> {
  if (item.consumesMultipleValues) {
    throw new TypeError(
      "param.list(): the item parameter already consumes repeated values, so a list of it cannot be represented in a query string.",
    );
  }
  if (item.fields !== undefined) {
    throw new TypeError(
      "param.list(): an object cannot sit inside a list, because its fields would need positional keys. Use param.json() for a list of objects.",
    );
  }
  return createParam(
    baseState("list", createListCodec(item, options), {
      consumesMultipleValues: true,
    }),
  ) as QueryParamBuilder<readonly TItem[], "required">;
}

/** Create a JSON query parameter without retaining unrelated built-in codecs. */
export function jsonParam(): QueryParamBuilder<QueryJsonValue, "required"> {
  return createParam(baseState("json", createJsonCodec())) as QueryParamBuilder<
    QueryJsonValue,
    "required"
  >;
}

const reservedFieldName = "$";

function rejectObjectModifier(modifier: "default" | "nullable"): void {
  throw new TypeError(
    modifier === "default"
      ? "default() is not available on an object parameter; give its fields defaults instead."
      : "nullable() is not available on an object parameter.",
  );
}

/**
 * Create an object query parameter without retaining unrelated built-in codecs.
 *
 * Each field reads its own query key, the object's key and the field name joined with a dot. An
 * object whose fields all have defaults or are optional defaults to the record of those defaults.
 */
export function objectParam<const TFields extends QueryParamFields>(
  fields: TFields,
): QueryObjectParamBuilder<QueryObjectValue<TFields>, QueryObjectPresence<TFields>> {
  const entries = Object.entries(fields);
  if (entries.length === 0) {
    throw new TypeError("param.object(): an object needs at least one field.");
  }
  for (const [name] of entries) {
    if (name === "" || name.includes(".") || name === reservedFieldName) {
      throw new TypeError(
        `param.object(): "${name}" cannot name a field; a field name must be non-empty, contain no ".", and not be "${reservedFieldName}".`,
      );
    }
  }
  const required = entries.some(([, field]) => field.presence === "required");
  const defaultValue = required
    ? undefined
    : freezeRecord(
        entries.map(([name, field]) => [
          name,
          field.presence === "default"
            ? frozenCopy((field as QueryParam<unknown>).defaultValue)
            : undefined,
        ]),
      );
  return createParam(
    baseState("object", objectRawCodec, {
      presence: required ? "required" : "default",
      defaultValue,
      fields: freezeRecord(entries) as QueryParamFields,
      compose: createComposite,
      reject: rejectObjectModifier,
    }),
  ) as unknown as QueryObjectParamBuilder<QueryObjectValue<TFields>, QueryObjectPresence<TFields>>;
}

/** Create a finite-number query parameter without retaining unrelated built-in codecs. */
export function numberParam(
  options: NumberParamOptions = {},
): QueryParamBuilder<number, "required"> {
  return createParam(baseState("number", createNumberCodec(options))) as QueryParamBuilder<
    number,
    "required"
  >;
}

/** Create a text query parameter without retaining unrelated built-in codecs. */
export function textParam(options: TextParamOptions = {}): QueryParamBuilder<string, "required"> {
  return createParam(
    baseState("text", createTextCodec(options), { allowEmpty: options.allowEmpty ?? false }),
  ) as QueryParamBuilder<string, "required">;
}

/**
 * Create a tuple query parameter without retaining unrelated built-in codecs.
 *
 * Each position is a required parameter that reads one value. A list, a tuple, or an object
 * cannot be a position, because repeated values could not be assigned to positions.
 */
export function tupleParam<const TItems extends readonly QueryParam<unknown, "required">[]>(
  items: TItems,
): QueryParamBuilder<QueryTupleValue<TItems>, "required"> {
  if (items.length === 0) {
    throw new TypeError("param.tuple(): a tuple needs at least one position.");
  }
  for (const [index, item] of items.entries()) {
    if (item.consumesMultipleValues || item.fields !== undefined) {
      throw new TypeError(
        `param.tuple(): position ${String(index)} reads several values or keys; a list, a tuple, or an object cannot sit inside a tuple.`,
      );
    }
    if (item.presence !== "required") {
      throw new TypeError(
        `param.tuple(): position ${String(index)} is ${item.presence === "optional" ? "optional" : "defaulted"}; tuple positions are always present. Use param.object() for a shape whose parts can be absent.`,
      );
    }
  }
  return createParam(
    baseState("tuple", createTupleCodec(items), { consumesMultipleValues: true }),
  ) as QueryParamBuilder<QueryTupleValue<TItems>, "required">;
}

/**
 * The parameter constructors. Each is also exported on its own (`textParam`, `dateParam`, and so
 * on), so a bundler can drop the families an application does not use.
 */
export const param: QueryParamFactory = {
  boolean: booleanParam,
  choice: choiceParam,
  custom: customParam,
  date: dateParam,
  datetime: datetimeParam,
  integer: integerParam,
  json: jsonParam,
  list: listParam,
  number: numberParam,
  object: objectParam,
  text: textParam,
  tuple: tupleParam,
};
