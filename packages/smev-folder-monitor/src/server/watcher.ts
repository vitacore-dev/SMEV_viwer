import { readFileSync, existsSync, statSync } from 'fs';
import chokidar from 'chokidar';
import fg from 'fast-glob';
import { buildJournalEntry } from './processFile.js';
import type { JournalStore } from './journal.js';

export interface WatcherState {
  watchDirs: string[];
  scanIntervalMs: number;
  lastFullScanAt: string | null;
  filesSeen: number;
  lastError: string | null;
}

export function createFolderWatcher(
  journal: JournalStore,
  watchDirs: string[],
  options: { scanIntervalMs?: number } = {},
): {
  state: WatcherState;
  close: () => Promise<void>;
  scanNow: () => Promise<void>;
  setWatchDirs: (dirs: string[]) => Promise<void>;
} {
  const scanIntervalMs = options.scanIntervalMs ?? 45_000;
  const state: WatcherState = {
    watchDirs: [...watchDirs],
    scanIntervalMs,
    lastFullScanAt: null,
    filesSeen: 0,
    lastError: null,
  };

  const processPath = (absolutePath: string): void => {
    if (!absolutePath.toLowerCase().endsWith('.xml')) {
      return;
    }
    if (!existsSync(absolutePath)) {
      return;
    }
    try {
      const xml = readFileSync(absolutePath, 'utf-8');
      const st = statSync(absolutePath);
      const createdAt =
        st.birthtime instanceof Date && !Number.isNaN(st.birthtime.getTime())
          ? st.birthtime.toISOString()
          : undefined;
      const entry = buildJournalEntry(absolutePath, xml, createdAt);
      if (journal.isDuplicate(entry)) {
        return;
      }
      journal.append(entry);
      state.filesSeen += 1;
    } catch (e) {
      state.lastError = e instanceof Error ? e.message : String(e);
    }
  };

  const fullScan = async (): Promise<void> => {
    state.lastFullScanAt = new Date().toISOString();
    state.lastError = null;
    for (const dir of state.watchDirs) {
      if (!existsSync(dir)) {
        continue;
      }
      const pattern = `${dir.replace(/\\/g, '/')}/**/*.xml`;
      try {
        const files = await fg(pattern, { dot: false, onlyFiles: true, unique: true });
        for (const f of files) {
          processPath(f);
        }
      } catch (e) {
        state.lastError =
          e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      }
    }
  };

  let watchers: chokidar.FSWatcher[] = [];

  const closeWatchers = async (): Promise<void> => {
    const current = watchers;
    watchers = [];
    await Promise.all(current.map((w) => w.close()));
  };

  const startWatchers = (): void => {
    for (const dir of state.watchDirs) {
      if (!existsSync(dir)) {
        continue;
      }
      const w = chokidar.watch(`${dir}/**/*.xml`, {
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
        depth: 20,
      });
      w.on('add', processPath);
      w.on('change', processPath);
      w.on('error', (err: unknown) => {
        state.lastError = err instanceof Error ? err.message : String(err);
      });
      watchers.push(w);
    }
  }

  startWatchers();
  void fullScan();
  const interval = setInterval(() => {
    void fullScan();
  }, scanIntervalMs);

  return {
    state,
    scanNow: fullScan,
    setWatchDirs: async (dirs: string[]) => {
      state.watchDirs = [...dirs];
      await closeWatchers();
      startWatchers();
      await fullScan();
    },
    close: async () => {
      clearInterval(interval);
      await closeWatchers();
    },
  };
}
