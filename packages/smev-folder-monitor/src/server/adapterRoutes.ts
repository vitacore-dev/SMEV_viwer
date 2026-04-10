import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

export interface AdapterRoute {
  namespaceUri: string;
  name: string;
  direction: 'incoming' | 'outgoing';
}

interface AdapterConfigItem {
  Name?: unknown;
  NamespaceURI?: unknown;
}

interface AdapterConfig {
  ProvidersList?: unknown;
  ConsumersList?: unknown;
  Configuration?: {
    ProvidersList?: unknown;
    ConsumersList?: unknown;
  };
}

function asItems(v: unknown): AdapterConfigItem[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x && typeof x === 'object') as AdapterConfigItem[];
}

function toRoute(
  raw: AdapterConfigItem,
  direction: 'incoming' | 'outgoing',
): AdapterRoute | undefined {
  const ns = typeof raw.NamespaceURI === 'string' ? raw.NamespaceURI.trim() : '';
  const name = typeof raw.Name === 'string' ? raw.Name.trim() : '';
  if (!ns) return undefined;
  return { namespaceUri: ns, name: name || ns, direction };
}

export function loadAdapterRoutes(dataDir: string): AdapterRoute[] {
  const envPath = process.env.SMEV_ADAPTER_CONFIG?.trim();
  const fallback = join(dataDir, 'adapter-config.json');
  const path = envPath || fallback;
  if (!existsSync(path)) {
    return [];
  }
  try {
    const text = readFileSync(path, 'utf-8');
    // В боевых конфигах часто используется JSONC (комментарии // ...).
    const jsonLike = text.replace(/^\s*\/\/.*$/gm, '');
    const raw = JSON.parse(jsonLike) as AdapterConfig;
    const section = raw.Configuration ?? raw;
    const routes: AdapterRoute[] = [];
    for (const p of asItems(section.ProvidersList)) {
      const r = toRoute(p, 'incoming');
      if (r) routes.push(r);
    }
    for (const c of asItems(section.ConsumersList)) {
      const r = toRoute(c, 'outgoing');
      if (r) routes.push(r);
    }
    return routes;
  } catch {
    return [];
  }
}

export function findRouteByNamespace(
  routes: AdapterRoute[],
  namespaceUri?: string,
): AdapterRoute | undefined {
  if (!namespaceUri) return undefined;
  return routes.find((r) => r.namespaceUri.toLowerCase() === namespaceUri.toLowerCase());
}
