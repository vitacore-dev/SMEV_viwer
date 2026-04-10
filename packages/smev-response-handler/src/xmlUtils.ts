export function asText(value: unknown): string | undefined {
  if (value == null) {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const s = String(value).trim();
    return s === '' ? undefined : s;
  }
  if (typeof value === 'object') {
    const any = value as Record<string, unknown>;
    if ('#text' in any) {
      return asText(any['#text']);
    }
  }
  return undefined;
}

/** Нормализация одиночного узла или массива узлов в массив. */
export function asArray<T>(value: T | T[] | undefined): T[] {
  if (value == null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export function collectStringFields(
  node: Record<string, unknown>,
  keys: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    if (key in node) {
      const t = asText(node[key]);
      if (t !== undefined) {
        out[key] = t;
      }
    }
  }
  return out;
}
