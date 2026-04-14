import express from 'express';
import cors from 'cors';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, existsSync, readFileSync } from 'fs';
import archiver from 'archiver';
import { JournalStore } from './journal.js';
import { createFolderWatcher } from './watcher.js';
import { smevStatusRuLabel } from '@vitacore/smev-response-handler';
import { computeMessageThreads } from './messageThreadStats.js';
import { findRouteByNamespace, loadAdapterRoutes } from './adapterRoutes.js';
import { loadMonitorConfig, saveMonitorConfig } from './monitorConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = Number(process.env.SMEV_MONITOR_PORT) || 3847;
const DATA_DIR = process.env.SMEV_MONITOR_DATA ?? join(process.cwd(), 'data');
/** 0.0.0.0 — слушать на всех IPv4-интерфейсах (основной и доп. LAN-IP, напр. 192.168.20.161). */
const BIND_HOST = process.env.SMEV_MONITOR_BIND_HOST?.trim() || '0.0.0.0';
/** Подсказка в логе: URL для доступа из сети (второй IP и т.д.). */
const PUBLIC_HOST = process.env.SMEV_PUBLIC_HOST?.trim();

function resolveWatchDirs(): string[] {
  const cfg = loadMonitorConfig(DATA_DIR);
  if (Array.isArray(cfg.watchDirs) && cfg.watchDirs.length > 0) {
    return cfg.watchDirs.map((s) => String(s).trim()).filter(Boolean);
  }
  const raw = process.env.SMEV_WATCH_DIRS;
  if (raw && raw.trim()) {
    return raw
      .split(/[:;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const def = join(process.cwd(), 'data', 'inbox');
  mkdirSync(def, { recursive: true });
  return [def];
}

mkdirSync(DATA_DIR, { recursive: true });

const journal = new JournalStore(DATA_DIR);
const adapterRoutes = loadAdapterRoutes(DATA_DIR);
const watchDirs = resolveWatchDirs().map((d) => d.replace(/[/\\]+$/, ''));
for (const d of watchDirs) {
  if (!existsSync(d)) {
    console.warn(`Папка недоступна (создайте или задайте SMEV_WATCH_DIRS): ${d}`);
  }
}
const { state: watcherState, close: closeWatcher, scanNow, setWatchDirs } = createFolderWatcher(
  journal,
  watchDirs,
  {
    scanIntervalMs: Number(process.env.SMEV_SCAN_INTERVAL_MS) || 45_000,
  },
);

const app = express();
app.use(cors());
app.use(express.json());

function safeArchiveBaseName(messageId: string): string {
  return messageId.replace(/[^A-Za-z0-9._-]/g, '_');
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, watchDirs, dataDir: DATA_DIR });
});

app.get('/api/status', (_req, res) => {
  res.json({
    watchDirs: watcherState.watchDirs,
    lastFullScanAt: watcherState.lastFullScanAt,
    scanIntervalMs: watcherState.scanIntervalMs,
    lastError: watcherState.lastError,
    journalSize: journal.all.length,
  });
});

app.post('/api/scan', async (_req, res) => {
  try {
    await scanNow();
    res.json({ ok: true, lastFullScanAt: watcherState.lastFullScanAt });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

app.put('/api/watch-dirs', async (req, res) => {
  const raw = req.body?.watchDirs;
  if (!Array.isArray(raw)) {
    res.status(400).json({ ok: false, error: 'watchDirs должен быть массивом' });
    return;
  }
  const dirs = raw
    .map((x: unknown) => String(x).trim())
    .filter(Boolean)
    .map((d: string) => d.replace(/[/\\]+$/, ''));
  if (dirs.length === 0) {
    res.status(400).json({ ok: false, error: 'Нужно указать хотя бы один путь' });
    return;
  }
  for (const d of dirs) {
    mkdirSync(d, { recursive: true });
  }
  await setWatchDirs(dirs);
  saveMonitorConfig(DATA_DIR, { watchDirs: dirs });
  res.json({ ok: true, watchDirs: watcherState.watchDirs, lastFullScanAt: watcherState.lastFullScanAt });
});

app.get('/api/journal', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  const offset = Number(req.query.offset) || 0;
  res.json({ entries: journal.getSlice(limit, offset), total: journal.all.length });
});

app.delete('/api/journal/entries/:id', (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ ok: false, error: 'Не указан id' });
    return;
  }
  const removed = journal.removeById(id);
  if (!removed) {
    res.status(404).json({ ok: false, error: 'Запись не найдена' });
    return;
  }
  res.json({ ok: true, total: journal.all.length });
});

app.get('/api/journal/entries/:id/content', (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ ok: false, error: 'Не указан id' });
    return;
  }
  const entry = journal.all.find((e) => e.id === id);
  if (!entry) {
    res.status(404).json({ ok: false, error: 'Запись не найдена' });
    return;
  }
  try {
    const xml = readFileSync(entry.filePath, 'utf-8');
    const messageData = entry.transportSummary?.messageDataSamples ?? [];
    res.json({
      ok: true,
      entry: {
        id: entry.id,
        fileName: entry.fileName,
        filePath: entry.filePath,
        fileKind: entry.fileKind,
        createdAt: entry.fileCreatedAt ?? entry.at,
      },
      messageData,
      xml,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

app.post('/api/journal/clear', (_req, res) => {
  const removed = journal.clearAll();
  res.json({ ok: true, removed, total: 0 });
});

app.get('/api/threads', (req, res) => {
  const filter =
    typeof req.query.messageId === 'string' ? req.query.messageId.trim().toLowerCase() : '';
  let threads = computeMessageThreads(journal.all).map((t) => {
    const route = findRouteByNamespace(adapterRoutes, t.namespaceUri ?? t.typeHint);
    return {
      ...t,
      route: route
        ? {
            namespaceUri: route.namespaceUri,
            name: route.name,
            direction: route.direction,
          }
        : undefined,
    };
  });
  if (filter) {
    threads = threads.filter((t) => t.messageId.toLowerCase() === filter);
  }
  res.json({ threads });
});

app.get('/api/threads/:messageId/archive', async (req, res) => {
  const messageId = String(req.params.messageId ?? '').trim();
  if (!messageId) {
    res.status(400).json({ ok: false, error: 'Не указан MessageID' });
    return;
  }
  const thread = computeMessageThreads(journal.all).find((t) => t.messageId === messageId);
  if (!thread) {
    res.status(404).json({ ok: false, error: 'Цепочка MessageID не найдена' });
    return;
  }
  const uniqueEntryIds = [...new Set(thread.details.map((d) => d.entryId))];
  const files = uniqueEntryIds
    .map((entryId) => journal.all.find((e) => e.id === entryId))
    .filter((e): e is NonNullable<typeof e> => Boolean(e))
    .filter((e) => existsSync(e.filePath))
    .map((e) => ({
      sourcePath: e.filePath,
      fileName: e.fileName?.trim() ? e.fileName : basename(e.filePath),
    }));
  if (files.length === 0) {
    res.status(404).json({ ok: false, error: 'Для цепочки нет доступных файлов' });
    return;
  }

  const archiveBaseName = safeArchiveBaseName(messageId) || 'thread';
  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${archiveBaseName}.zip"; filename*=UTF-8''${encodeURIComponent(
      `${archiveBaseName}.zip`,
    )}`,
  );

  const zip = archiver('zip', { zlib: { level: 9 } });
  zip.on('error', (err: Error) => {
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: err.message });
      return;
    }
    res.end();
  });
  zip.pipe(res);
  for (const f of files) {
    zip.file(f.sourcePath, { name: f.fileName });
  }
  await zip.finalize();
});

app.get('/api/stats', (_req, res) => {
  const entries = journal.all;
  const byKind: Record<string, number> = { reply: 0, request: 0, unknown: 0 };
  const byNormalized: Record<string, number> = {};
  const timeline: { at: string; key: string }[] = [];

  for (const e of entries) {
    byKind[e.fileKind] = (byKind[e.fileKind] ?? 0) + 1;
    if (e.smev?.packages?.length) {
      for (const pkg of e.smev.packages) {
        const k = pkg.status;
        byNormalized[k] = (byNormalized[k] ?? 0) + 1;
        timeline.push({ at: e.at, key: k });
      }
    } else if (e.smev?.fault) {
      const k = 'FAULT';
      byNormalized[k] = (byNormalized[k] ?? 0) + 1;
      timeline.push({ at: e.at, key: k });
    } else if (e.smev?.emptyQueue) {
      const k = 'EMPTY_QUEUE';
      byNormalized[k] = (byNormalized[k] ?? 0) + 1;
    }
  }

  const labels: Record<string, string> = {};
  for (const k of Object.keys(byNormalized)) {
    if (k === 'FAULT' || k === 'EMPTY_QUEUE') {
      labels[k] = k === 'FAULT' ? 'SOAP Fault' : 'Пустая очередь';
    } else {
      labels[k] = smevStatusRuLabel(k as import('@vitacore/smev-response-handler').SmevNormalizedStatus);
    }
  }

  res.json({ byKind, byNormalized, labels, timelineSlice: timeline.slice(0, 400) });
});

const clientDist = join(__dirname, '../../client');
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => {
    res.sendFile(join(clientDist, 'index.html'));
  });
}

const server = app.listen(PORT, BIND_HOST, () => {
  const localHint = BIND_HOST === '0.0.0.0' ? `127.0.0.1` : BIND_HOST;
  console.log(`СМЭВ монитор API: http://${localHint}:${PORT}`);
  if (BIND_HOST === '0.0.0.0') {
    console.log(`  (слушает все интерфейсы — доступен и по доп. IP, напр. второй сетевой карте)`);
  }
  if (PUBLIC_HOST) {
    console.log(`  из сети: http://${PUBLIC_HOST}:${PORT}`);
  }
  console.log(`Папки: ${watchDirs.join(' ; ')}`);
  console.log(`Журнал: ${join(DATA_DIR, 'journal.json')}`);
});

process.on('SIGINT', async () => {
  await closeWatcher();
  server.close();
  process.exit(0);
});
