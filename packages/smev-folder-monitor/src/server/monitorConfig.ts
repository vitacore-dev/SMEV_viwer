import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface MonitorConfig {
  watchDirs?: string[];
}

function configPath(dataDir: string): string {
  return join(dataDir, 'monitor-config.json');
}

export function loadMonitorConfig(dataDir: string): MonitorConfig {
  const p = configPath(dataDir);
  if (!existsSync(p)) {
    return {};
  }
  try {
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as MonitorConfig;
    if (!raw || typeof raw !== 'object') {
      return {};
    }
    return raw;
  } catch {
    return {};
  }
}

export function saveMonitorConfig(dataDir: string, cfg: MonitorConfig): void {
  const p = configPath(dataDir);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf-8');
}
