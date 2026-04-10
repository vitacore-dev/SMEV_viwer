export function walkObjects(node: unknown, visit: (o: Record<string, unknown>) => void): void {
  if (node == null || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((n) => walkObjects(n, visit));
    return;
  }
  const o = node as Record<string, unknown>;
  visit(o);
  for (const v of Object.values(o)) {
    walkObjects(v, visit);
  }
}

export function asXmlText(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string' || typeof value === 'number') {
    const t = String(value).trim();
    return t === '' ? undefined : t;
  }
  if (typeof value === 'object' && '#text' in (value as object)) {
    return asXmlText((value as { '#text': unknown })['#text']);
  }
  return undefined;
}

/** Собирает текстовые значения узлов с локальным именем (после removeNSPrefix). */
export function collectElementTexts(xmlParsed: unknown, localNames: string[]): string[] {
  const want = new Set(localNames.map((n) => n.toLowerCase()));
  const out: string[] = [];
  walkObjects(xmlParsed, (o) => {
    for (const [key, val] of Object.entries(o)) {
      if (key === ':@') continue;
      if (want.has(key.toLowerCase())) {
        const t = asXmlText(val);
        if (t) {
          out.push(t);
        }
      }
    }
  });
  return out;
}

/** Локальные имена прямых дочерних элементов Body (после removeNSPrefix). */
export function getBodyChildTagNames(parsed: Record<string, unknown>): string[] {
  const env = parsed.Envelope as Record<string, unknown> | undefined;
  const body = env?.Body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object') {
    return [];
  }
  return Object.keys(body).filter((k) => k !== ':@');
}
