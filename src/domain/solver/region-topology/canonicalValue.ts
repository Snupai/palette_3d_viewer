function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalJsonValue);
  }
  if (typeof value !== "object" || value === null) return value;

  const record = value as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    Object.keys(record)
      .sort(compareStrings)
      .map((key) => [key, canonicalJsonValue(record[key])]),
  );
}

/** Object literals list integer-like keys first, whatever the sort order. */
const INTEGER_LIKE_KEY = /^\d/;

/**
 * Writes the same text as `JSON.stringify(canonicalJsonValue(value))` without
 * building the intermediate copy. `undefined` means "not serializable".
 */
function canonicalJson(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    let text = "[";
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) text += ",";
      text += canonicalJson(value[index]) ?? "null";
    }
    return `${text}]`;
  }
  if (typeof value !== "object" || value === null) return JSON.stringify(value);

  const record = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(record).sort(compareStrings);
  if (keys.some((key) => INTEGER_LIKE_KEY.test(key))) {
    return JSON.stringify(canonicalJsonValue(value));
  }
  let text = "";
  for (const key of keys) {
    const serialized = canonicalJson(record[key]);
    if (serialized === undefined) continue;
    text += `${text === "" ? "" : ","}${JSON.stringify(key)}:${serialized}`;
  }
  return `{${text}}`;
}

export function stableRegionTopologyValue(value: unknown): string {
  const serialized = canonicalJson(value);
  if (serialized === undefined) {
    throw new TypeError("Region topology value is not JSON-serializable.");
  }
  return serialized;
}
