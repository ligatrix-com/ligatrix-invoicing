// A small JSON Schema (2020-12) checker for the keywords the journal-entry schema
// uses, so every entry is checked against the ledger's own published schema
// before it leaves this package, with no dependency. A keyword it does not know
// is refused rather than ignored: a schema it cannot fully check is an error.

import { isDate } from "./dates.mjs";

const ANNOTATIONS = new Set(["$schema", "$id", "title", "description"]);
const CHECKED = new Set(["type", "required", "properties", "additionalProperties", "items", "minItems", "maxItems",
  "minLength", "maxLength", "pattern", "format", "minimum", "maximum", "enum", "oneOf"]);

const TYPES = {
  object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
  array: Array.isArray,
  string: (v) => typeof v === "string",
  integer: Number.isSafeInteger,
  number: (v) => typeof v === "number" && Number.isFinite(v),
  boolean: (v) => typeof v === "boolean",
};

const FORMATS = { date: isDate };

/** Every place `value` breaks `schema`, as { path, message } (empty when it conforms). */
export function validate(schema, value, path = "") {
  for (const key of Object.keys(schema)) {
    if (!ANNOTATIONS.has(key) && !CHECKED.has(key)) throw new Error(`schema keyword "${key}" at ${path || "/"} is not supported`);
  }
  const errors = [];
  const fail = (message, at = path) => errors.push({ path: at || "/", message });

  if (schema.type !== undefined) {
    const check = TYPES[schema.type];
    if (!check) throw new Error(`schema type "${schema.type}" is not supported`);
    if (!check(value)) {
      fail(`must be ${schema.type === "integer" ? "an" : "a"} ${schema.type}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) fail(`must be at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && length > schema.maxLength) fail(`must be at most ${schema.maxLength} characters`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) fail(`must match ${schema.pattern}`);
    if (schema.format !== undefined) {
      if (!FORMATS[schema.format]) throw new Error(`schema format "${schema.format}" is not supported`);
      if (!FORMATS[schema.format](value)) fail(`must be a valid ${schema.format}`);
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`must have at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`must have at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(schema.items, item, `${path}/${i}`)));
  }
  if (TYPES.object(value)) {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail(`is required`, `${path}/${key}`);
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(value, key)) errors.push(...validate(sub, value[key], `${path}/${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!Object.hasOwn(schema.properties ?? {}, key)) fail("is not allowed", `${path}/${key}`);
    }
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((sub) => validate(sub, value, path).length === 0).length;
    if (passing !== 1) fail(`must match exactly one of ${schema.oneOf.length} forms (matches ${passing})`);
  }
  return errors;
}
