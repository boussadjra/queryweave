/** Arrays and objects whose prototype is `Object.prototype` or `null`: data, not a class instance. */
export function isPlainData(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

/** An empty array of the same length, holes included, or an empty object with the same prototype. */
function emptyCopy(value: object): object {
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copy.length = value.length;
    return copy;
  }
  return Object.create(Object.getPrototypeOf(value) as object | null) as object;
}

/**
 * Give `copy` each own property of `value`, symbol-keyed and non-enumerable ones included, as the
 * value `mapItem` makes of it. An accessor is read once and kept as a value.
 */
function fillCopy(
  value: object,
  copy: object,
  mapItem: (item: unknown) => unknown,
  writable: boolean,
): object {
  const descriptors: Record<PropertyKey, PropertyDescriptor> =
    Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = descriptors[key];
    if (descriptor !== undefined && (key !== "length" || !Array.isArray(value))) {
      Object.defineProperty(copy, key, {
        configurable: writable,
        enumerable: descriptor.enumerable === true,
        value: mapItem("value" in descriptor ? descriptor.value : Reflect.get(value, key)),
        writable,
      });
    }
  }
  return copy;
}

/** A writable copy of plain data, with `mapItem` applied to each own property. */
export function copyPlainData(value: object, mapItem: (item: unknown) => unknown): object {
  return fillCopy(value, emptyCopy(value), mapItem, true);
}

/** Copy and freeze plain data without freezing values owned by a codec or its caller. */
export function frozenCopy<TValue>(value: TValue, copies?: Map<object, object>): TValue {
  if (value instanceof Date) {
    return new Date(value) as TValue;
  }
  if (!isPlainData(value)) {
    return value;
  }
  copies ??= new Map<object, object>();
  const existing = copies.get(value);
  if (existing) {
    return existing as TValue;
  }
  // Registered before its contents, so a value that refers back to itself gets this same copy.
  const copy = emptyCopy(value);
  copies.set(value, copy);
  fillCopy(value, copy, (item) => frozenCopy(item, copies), false);
  return Object.freeze(copy) as TValue;
}

/**
 * Read a state field. A name that `Object.prototype` defines (`__proto__`, `toString`, ...)
 * counts only as an own property, so a missing field is never read from the prototype; every
 * other name is an ordinary property read, getters included.
 */
export function ownValue(source: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(source, key) || !(key in Object.prototype) ? source[key] : undefined;
}
