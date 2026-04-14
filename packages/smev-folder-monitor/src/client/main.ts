import { smevTransportStatusRuDescription } from '../../../smev-response-handler/src/statusNormalize';

interface JournalEntry {
  id: string;
  at: string;
  fileCreatedAt?: string;
  filePath: string;
  fileName: string;
  fileKind: string;
  soapAction?: string;
  smev?: {
    ok: boolean;
    emptyQueue?: boolean;
    fault?: { faultCode: string; faultString: string };
    packages: Array<{
      status: string;
      rawStatus?: string;
      messageId?: string;
      originalMessageId?: string;
      asyncStatusCategory?: string;
      asyncStatusDetails?: string;
    }>;
  };
  requestInfo?: {
    urn: string;
    messageId?: string;
    namespaceUri?: string;
    rootElementLocalName?: string;
    ackTargetMessageId?: string;
    ackAccepted?: boolean;
  };
  transportSummary?: {
    messageDataSamples?: string[];
  };
  note?: string;
}

interface StatsPayload {
  byKind: Record<string, number>;
  byNormalized: Record<string, number>;
  labels: Record<string, string>;
  timelineSlice: { at: string; key: string }[];
}

interface ThreadDetailLine {
  entryId: string;
  at: string;
  fileName: string;
  fileKind: string;
  role: string;
  summary: string;
}

interface EntryContentPayload {
  ok: boolean;
  entry: {
    id: string;
    fileName: string;
    filePath: string;
    fileKind: string;
    createdAt: string;
  };
  messageData: string[];
  xml: string;
}

interface MessageThreadRow {
  messageId: string;
  namespaceUri?: string;
  typeHint?: string;
  route?: {
    namespaceUri: string;
    name: string;
    direction: 'incoming' | 'outgoing';
  };
  sent: number;
  delivered: number;
  responsesTransport: number;
  responsesBusiness: number;
  responses: number;
  duplicateDelivered: number;
  duplicateResponses: number;
  sla?: {
    sendToDeliveredSec?: number;
    sendToFirstResponseSec?: number;
    sendToLastEventSec?: number;
  };
  anomalies: string[];
  details: ThreadDetailLine[];
}

let allThreads: MessageThreadRow[] = [];
const expandedThreadIds = new Set<string>();
const collapsedTypeGroupKeys = new Set<string>();
const seenTypeGroupKeys = new Set<string>();

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function threadRoleClass(role: string): string {
  if (role === 'sent' || role === 'delivered' || role === 'response' || role === 'related') {
    return role;
  }
  return 'related';
}

function formatDurationRu(totalSec?: number): string {
  if (totalSec == null || !Number.isFinite(totalSec)) return '—';
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ч`);
  if (m > 0) parts.push(`${m} м`);
  if (s > 0 || parts.length === 0) parts.push(`${s} с`);
  return parts.join(' ');
}

/** Ключ группы: namespace из маршрута или журнала, иначе typeHint; без данных — один общий бакет. */
function threadTypeGroupKey(t: MessageThreadRow): string {
  const k = (t.route?.namespaceUri ?? t.namespaceUri ?? t.typeHint ?? '').trim();
  return k || '__unknown__';
}

/** Подпись группы для заголовка (имя из adapter-config или URI / подсказка). */
function threadTypeGroupLabel(t: MessageThreadRow): string {
  if (t.route?.name?.trim()) {
    return t.route.name.trim();
  }
  const u = t.namespaceUri?.trim();
  if (u) {
    return u;
  }
  const h = t.typeHint?.trim();
  if (h) {
    return h;
  }
  return 'Неизвестный тип';
}

function groupThreadsByDataType(threads: MessageThreadRow[]): { key: string; label: string; items: MessageThreadRow[] }[] {
  const map = new Map<string, { key: string; label: string; items: MessageThreadRow[] }>();
  for (const t of threads) {
    const key = threadTypeGroupKey(t);
    let g = map.get(key);
    if (!g) {
      g = { key, label: threadTypeGroupLabel(t), items: [] };
      map.set(key, g);
    }
    g.items.push(t);
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
}

function renderOneThreadBlock(
  t: MessageThreadRow,
  roleFilter: 'all' | 'sent' | 'delivered' | 'response' | 'related',
  hideRelated: boolean,
  hideDelivered: boolean,
  groupKey?: string,
  groupHidden?: boolean,
): string {
  const hint = escHtml(t.typeHint ?? '—');
  const mid = escHtml(t.messageId);
  const archiveTitle = `Скачать архив цепочки ${mid}`;
  const routeBadge = t.route
    ? `<span class="badge route-${t.route.direction}">${t.route.direction === 'incoming' ? 'нам' : 'от нас'}</span>`
    : '';
  const routeText = t.route
    ? `<div class="thread-route muted">${routeBadge} ${escHtml(t.route.name)}</div>`
    : '';
  const sla = t.sla ?? {};
  const slaText = [
    sla.sendToDeliveredSec != null ? `S→D: ${formatDurationRu(sla.sendToDeliveredSec)}` : '',
    sla.sendToFirstResponseSec != null ? `S→R: ${formatDurationRu(sla.sendToFirstResponseSec)}` : '',
    sla.sendToLastEventSec != null ? `S→Last: ${formatDurationRu(sla.sendToLastEventSec)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const dupText =
    t.duplicateDelivered > 0 || t.duplicateResponses > 0
      ? `${t.duplicateDelivered}/${t.duplicateResponses}`
      : '0/0';
  const shownDetails = t.details.filter((d) => {
    if (hideRelated && d.role === 'related') return false;
    if (hideDelivered && d.role === 'delivered') return false;
    if (roleFilter !== 'all' && d.role !== roleFilter) return false;
    return true;
  });
  const inner = shownDetails
    .map((d) => {
      const dt = new Date(d.at).toLocaleString('ru-RU');
      const rc = threadRoleClass(d.role);
      return `<tr>
            <td class="muted">${escHtml(dt)}</td>
            <td><code>${escHtml(d.fileName)}</code></td>
            <td><span class="badge role-${rc}">${escHtml(d.role)}</span></td>
            <td class="detail-compact">${escHtml(d.summary)}
              <button type="button" class="btn-icon info btn-open-content" data-entry-id="${escHtml(d.entryId)}" title="Открыть XML">xml</button>
            </td>
          </tr>`;
    })
    .join('');
  const innerBody =
    inner || '<tr><td colspan="4" class="muted">Нет событий по выбранной роли.</td></tr>';
  const groupAttr = groupKey ? ` data-group-key="${escHtml(groupKey)}"` : '';
  const hiddenAttr = groupHidden ? ' hidden' : '';
  return `<tbody class="thread-block"${groupAttr}${hiddenAttr}>
      <tr class="thread-summary">
        <td><button type="button" class="expand-btn" aria-expanded="${expandedThreadIds.has(t.messageId) ? 'true' : 'false'}" title="Детализация по файлам">${expandedThreadIds.has(t.messageId) ? '▾' : '▸'}</button></td>
        <td>
          <div class="thread-mid-cell">
            <code>${mid}</code>
            <button type="button" class="btn-icon archive btn-download-thread" data-message-id="${mid}" title="${archiveTitle}" aria-label="${archiveTitle}">🗜</button>
          </div>
        </td>
        <td class="muted">${hint}${routeText}</td>
        <td>${t.sent}</td>
        <td>${t.delivered}</td>
        <td>${t.responsesTransport}</td>
        <td>${t.responsesBusiness}</td>
        <td>${dupText}</td>
        <td class="muted">${escHtml(slaText || '—')}</td>
      </tr>
      <tr class="thread-detail-row" ${expandedThreadIds.has(t.messageId) ? '' : 'hidden'}>
        <td colspan="9">
          <table class="inner-table">
            <thead>
              <tr>
                <th>Время</th>
                <th>Файл</th>
                <th>Роль</th>
                <th>Событие</th>
              </tr>
            </thead>
            <tbody>${innerBody}</tbody>
          </table>
        </td>
      </tr>
    </tbody>`;
}

function renderThreadsTable(threads: MessageThreadRow[]): string {
  if (threads.length === 0) {
    return '<p class="muted">Нет цепочек по UUID. Выполните обход или добавьте файлы — для старых записей журнала без поля transportSummary пересканируйте папку после обновления.</p>';
  }
  const roleFilter = selectedThreadRole();
  const hideRelated = (
    document.getElementById('hideRelatedToggle') as HTMLInputElement | null
  )?.checked;
  const hideDelivered = (
    document.getElementById('hideDeliveredToggle') as HTMLInputElement | null
  )?.checked;
  const groupByType = (document.getElementById('groupByTypeToggle') as HTMLInputElement | null)?.checked ?? true;

  let bodies: string;
  if (groupByType) {
    const groups = groupThreadsByDataType(threads);
    // Новые группы при первом появлении показываем свернутыми по умолчанию.
    for (const g of groups) {
      if (!seenTypeGroupKeys.has(g.key)) {
        seenTypeGroupKeys.add(g.key);
        collapsedTypeGroupKeys.add(g.key);
      }
    }
    bodies = groups
      .map((g) => {
        const n = g.items.length;
        const title = escHtml(g.label);
        const groupKeyAttr = escHtml(g.key);
        const isExpanded = !collapsedTypeGroupKeys.has(g.key);
        const header = `<tbody class="thread-type-group">
      <tr class="thread-type-header">
        <td colspan="9">
          <div class="thread-type-header-content">
            <button type="button" class="expand-btn group-expand-btn" data-group-key="${groupKeyAttr}" aria-expanded="${isExpanded ? 'true' : 'false'}" title="Свернуть/развернуть группу">${isExpanded ? '▾' : '▸'}</button>
            <span class="thread-type-title">${title}</span>
            <span class="muted thread-type-count">· ${n} MessageID</span>
          </div>
        </td>
      </tr>
    </tbody>`;
        const blocks = g.items
          .map((t) => renderOneThreadBlock(t, roleFilter, hideRelated, hideDelivered, g.key, !isExpanded))
          .join('');
        return `${header}${blocks}`;
      })
      .join('');
  } else {
    bodies = threads.map((t) => renderOneThreadBlock(t, roleFilter, hideRelated, hideDelivered)).join('');
  }

  return `<table class="journal-table threads-table" id="threadsTable">
    <thead>
      <tr>
        <th class="col-expand"></th>
        <th>MessageID</th>
        <th>Тип данных</th>
        <th>Отправлено</th>
        <th>Доставлено</th>
        <th>Ответов (транспорт)</th>
        <th>Ответов (бизнес)</th>
        <th>Дубли D/R</th>
        <th>SLA</th>
      </tr>
    </thead>
    ${bodies}
  </table>`;
}

function selectedThreadDirection(): 'all' | 'incoming' | 'outgoing' {
  const v = (document.getElementById('threadDirectionFilter') as HTMLSelectElement | null)?.value;
  if (v === 'incoming' || v === 'outgoing') {
    return v;
  }
  return 'all';
}

function selectedThreadRole(): 'all' | 'sent' | 'delivered' | 'response' | 'related' {
  const v = (document.getElementById('threadRoleFilter') as HTMLSelectElement | null)?.value;
  if (v === 'sent' || v === 'delivered' || v === 'response' || v === 'related') {
    return v;
  }
  return 'all';
}

function applyThreadFilterAndRender(): void {
  const dir = selectedThreadDirection();
  const role = selectedThreadRole();
  const hideRelated = (
    document.getElementById('hideRelatedToggle') as HTMLInputElement | null
  )?.checked;
  let filtered = dir === 'all' ? allThreads : allThreads.filter((t) => t.route?.direction === dir);
  if (role !== 'all') {
    filtered = filtered.filter((t) => t.details.some((d) => d.role === role));
  }
  if (hideRelated) {
    filtered = filtered.filter((t) => !t.details.some((d) => d.role === 'related'));
  }
  const threadsEl = document.getElementById('threadsWrap');
  if (threadsEl) {
    threadsEl.innerHTML = renderThreadsTable(filtered);
  }
  const anEl = document.getElementById('threadsAnomalies');
  if (anEl) {
    const items = filtered.filter((t) => t.anomalies && t.anomalies.length > 0);
    if (items.length === 0) {
      anEl.textContent = 'Аномалии не обнаружены.';
    } else {
      anEl.innerHTML = items
        .slice(0, 12)
        .map((t) => `<div>• <code>${escHtml(t.messageId)}</code>: ${escHtml(t.anomalies.join('; '))}</div>`)
        .join('');
    }
  }
}

async function fetchJson<T>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json() as Promise<T>;
}

async function downloadThreadArchive(messageId: string): Promise<void> {
  const response = await fetch(`/api/threads/${encodeURIComponent(messageId)}/archive`);
  if (!response.ok) {
    throw new Error(`archive ${response.status}`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${messageId}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

function renderBars(container: HTMLElement, data: Record<string, number>, labels?: Record<string, string>): void {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  container.innerHTML = entries
    .map(([key, count]) => {
      const pct = Math.round((count / max) * 100);
      const label = labels?.[key] ?? key;
      return `<div class="bar-row">
        <span class="bar-label" title="${key}">${label}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="bar-count">${count}</span>
      </div>`;
    })
    .join('');
}

function renderTimeline(container: HTMLElement, slice: { at: string; key: string }[]): void {
  const rev = [...slice].reverse();
  container.innerHTML = rev
    .map(
      (s) =>
        `<span class="t-dot ${s.key}" title="${s.at} — ${s.key}"></span>`,
    )
    .join('');
}

function formatDetail(e: JournalEntry): string {
  if (e.smev?.fault) {
    return `Fault: ${e.smev.fault.faultCode} — ${e.smev.fault.faultString}`;
  }
  if (e.smev?.emptyQueue) {
    return 'Пустая очередь GetResponse';
  }
  if (e.smev?.packages?.length) {
    return e.smev.packages
      .map((p) => {
        const raw = p.rawStatus ?? p.status;
        const desc = smevTransportStatusRuDescription(p.rawStatus);
        const transport = desc ? `${raw} — ${desc}` : [p.status, p.rawStatus && `(${p.rawStatus})`].filter(Boolean).join(' ');
        const parts = [
          transport,
          p.messageId && `msg ${p.messageId}`,
          p.originalMessageId && `orig ${p.originalMessageId}`,
          p.asyncStatusDetails,
          p.asyncStatusCategory && `async ${p.asyncStatusCategory}`,
        ];
        return parts.filter(Boolean).join(' ');
      })
      .join('; ');
  }
  if (e.requestInfo) {
    const r = e.requestInfo;
    return [
      r.urn,
      r.messageId && `msg ${r.messageId}`,
      r.namespaceUri,
      r.rootElementLocalName,
      r.ackTargetMessageId && `ack ${r.ackTargetMessageId}`,
      r.ackAccepted != null && `accepted=${r.ackAccepted}`,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return e.note ?? '—';
}

function formatAction(e: JournalEntry): string {
  if (e.soapAction) return e.soapAction;
  if (e.smev?.packages?.[0]) return e.smev.packages[0].status;
  if (e.requestInfo?.urn) return e.requestInfo.urn;
  return '—';
}

function closeContentModal(): void {
  const modal = document.getElementById('contentModal');
  if (modal) modal.setAttribute('hidden', 'true');
}

async function openContentModal(entryId: string): Promise<void> {
  const modal = document.getElementById('contentModal');
  const titleEl = document.getElementById('modalTitle');
  const metaEl = document.getElementById('modalMeta');
  const mdEl = document.getElementById('modalMessageData');
  const xmlEl = document.getElementById('modalXml');
  if (!modal || !titleEl || !metaEl || !mdEl || !xmlEl) return;
  try {
    const payload = await fetchJson<EntryContentPayload>(
      `/api/journal/entries/${encodeURIComponent(entryId)}/content`,
    );
    titleEl.textContent = payload.entry.fileName;
    metaEl.textContent = `${payload.entry.fileKind} · ${new Date(payload.entry.createdAt).toLocaleString('ru-RU')} · ${payload.entry.filePath}`;
    mdEl.innerHTML =
      payload.messageData.length > 0
        ? `messageData: ${escHtml(payload.messageData.join(' | '))}`
        : 'messageData: —';
    xmlEl.textContent = payload.xml;
    modal.removeAttribute('hidden');
  } catch (e) {
    console.error(e);
    window.alert('Не удалось загрузить контент файла.');
  }
}

function showBootError(message: string): void {
  const el = document.getElementById('bootError');
  if (!el) return;
  el.removeAttribute('hidden');
  el.innerHTML = message;
}

function clearBootError(): void {
  const el = document.getElementById('bootError');
  if (!el) return;
  el.setAttribute('hidden', 'true');
  el.textContent = '';
}

async function refresh(): Promise<void> {
  clearBootError();

  let status: {
    watchDirs: string[];
    lastFullScanAt: string | null;
    scanIntervalMs: number;
    lastError: string | null;
    journalSize: number;
  };
  let stats: StatsPayload;
  let journal: { entries: JournalEntry[]; total: number };
  let threadsPayload: { threads: MessageThreadRow[] };

  try {
    [status, stats, journal] = await Promise.all([
      fetchJson<{
        watchDirs: string[];
        lastFullScanAt: string | null;
        scanIntervalMs: number;
        lastError: string | null;
        journalSize: number;
      }>('/api/status'),
      fetchJson<StatsPayload>('/api/stats'),
      fetchJson<{ entries: JournalEntry[]; total: number }>('/api/journal?limit=150'),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    showBootError(
      `<strong>Нет связи с API.</strong> Запустите сервер: <code>npm run dev</code> (нужны оба процесса) или откройте собранный UI с порта бэкенда.<br>
      <span class="muted">Ошибка: ${escHtml(msg)}</span><br>
      <span class="muted">По сети: тот же порт, что в адресной строке (<code>https://&lt;IP&gt;:5178/</code> или при <code>VITE_USE_HTTP=true</code> — <code>http://</code>). Проверьте файрвол (5178, 3847).</span>`,
    );
    throw e;
  }

  try {
    threadsPayload = await fetchJson<{ threads: MessageThreadRow[] }>('/api/threads');
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    threadsPayload = { threads: [] };
    showBootError(
      `<strong>Цепочки MessageID не загрузились</strong> (журнал и статистика ниже могут быть в порядке).<br>
      <span class="muted">${escHtml(msg)}</span>`,
    );
  }

  const statusEl = document.getElementById('statusBar')!;
  statusEl.innerHTML = `
    <strong>Папки:</strong> ${status.watchDirs.map((d) => `<code>${d}</code>`).join(' · ')}
    &nbsp;|&nbsp; <strong>Записей:</strong> ${status.journalSize}
    &nbsp;|&nbsp; <strong>Последний обход:</strong> ${status.lastFullScanAt ?? '—'}
    &nbsp;|&nbsp; <strong>Интервал:</strong> ${Math.round(status.scanIntervalMs / 1000)} с
    ${status.lastError ? `<br><span class="muted">Ошибка: ${status.lastError}</span>` : ''}
  `;
  const watchDirInput = document.getElementById('watchDirInput') as HTMLInputElement | null;
  if (watchDirInput && status.watchDirs.length > 0 && !watchDirInput.value.trim()) {
    watchDirInput.value = status.watchDirs[0];
  }

  renderBars(document.getElementById('barsKind')!, stats.byKind);
  renderBars(document.getElementById('barsStatus')!, stats.byNormalized, stats.labels);
  renderTimeline(document.getElementById('timeline')!, stats.timelineSlice);

  const threadsEl = document.getElementById('threadsWrap');
  allThreads = threadsPayload.threads;
  if (threadsEl) {
    applyThreadFilterAndRender();
  }

  const tbody = document.getElementById('journalBody')!;
  tbody.innerHTML = journal.entries
    .map((e) => {
      const dt = new Date(e.fileCreatedAt ?? e.at).toLocaleString('ru-RU');
      const idAttr = escHtml(e.id);
      return `<tr>
        <td class="col-actions">
          <button type="button" class="btn-icon btn-delete-entry" data-id="${idAttr}" title="Удалить запись из журнала" aria-label="Удалить запись">×</button>
          <button type="button" class="btn-icon info btn-open-content" data-entry-id="${idAttr}" title="Открыть XML">xml</button>
        </td>
        <td class="muted">${dt}</td>
        <td title="${escHtml(e.filePath)}"><code>${escHtml(e.fileName)}</code></td>
        <td><span class="badge ${escHtml(e.fileKind)}">${escHtml(e.fileKind)}</span></td>
        <td>${escHtml(formatAction(e))}</td>
        <td class="detail-compact">${escHtml(formatDetail(e))}</td>
      </tr>`;
    })
    .join('');
}

document.getElementById('btnScan')?.addEventListener('click', () => {
  fetch('/api/scan', { method: 'POST' })
    .then(() => refresh())
    .catch(console.error);
});

document.getElementById('btnSetWatchDir')?.addEventListener('click', () => {
  const input = document.getElementById('watchDirInput') as HTMLInputElement | null;
  const path = input?.value.trim();
  if (!path) {
    window.alert('Укажите путь к каталогу сообщений.');
    return;
  }
  fetch('/api/watch-dirs', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ watchDirs: [path] }),
  })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return refresh();
    })
    .catch((e) => {
      console.error(e);
      window.alert('Не удалось применить путь. Проверьте права и корректность пути.');
    });
});

document.getElementById('btnClearJournal')?.addEventListener('click', () => {
  if (
    !window.confirm(
      'Удалить все записи журнала? Файлы в папке не трогаются; при следующем обходе записи появятся снова.',
    )
  ) {
    return;
  }
  fetch('/api/journal/clear', { method: 'POST' })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return refresh();
    })
    .catch(console.error);
});

document.getElementById('journalBody')?.addEventListener('click', (e) => {
  const openBtn = (e.target as HTMLElement).closest('.btn-open-content');
  if (openBtn) {
    const entryId = openBtn.getAttribute('data-entry-id');
    if (entryId) {
      void openContentModal(entryId);
    }
    return;
  }
  const btn = (e.target as HTMLElement).closest('.btn-delete-entry');
  if (!btn) return;
  const id = btn.getAttribute('data-id');
  if (!id) return;
  if (!window.confirm('Удалить эту запись из журнала?')) return;
  fetch(`/api/journal/entries/${encodeURIComponent(id)}`, { method: 'DELETE' })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return refresh();
    })
    .catch(console.error);
});

document.getElementById('threadDirectionFilter')?.addEventListener('change', () => {
  applyThreadFilterAndRender();
});

document.getElementById('threadRoleFilter')?.addEventListener('change', () => {
  applyThreadFilterAndRender();
});

document.getElementById('hideRelatedToggle')?.addEventListener('change', () => {
  applyThreadFilterAndRender();
});

document.getElementById('hideDeliveredToggle')?.addEventListener('change', () => {
  applyThreadFilterAndRender();
});

document.getElementById('groupByTypeToggle')?.addEventListener('change', () => {
  applyThreadFilterAndRender();
});

document.getElementById('threadsWrap')?.addEventListener('click', (e) => {
  const archiveBtn = (e.target as HTMLElement).closest('.btn-download-thread') as HTMLButtonElement | null;
  if (archiveBtn) {
    const messageId = archiveBtn.getAttribute('data-message-id');
    if (!messageId) return;
    archiveBtn.disabled = true;
    const prev = archiveBtn.textContent;
    archiveBtn.textContent = '…';
    void downloadThreadArchive(messageId)
      .catch((err) => {
        console.error(err);
        window.alert('Не удалось собрать архив цепочки.');
      })
      .finally(() => {
        archiveBtn.disabled = false;
        archiveBtn.textContent = prev;
      });
    return;
  }
  const openBtn = (e.target as HTMLElement).closest('.btn-open-content');
  if (openBtn) {
    const entryId = openBtn.getAttribute('data-entry-id');
    if (entryId) {
      void openContentModal(entryId);
    }
    return;
  }
  const groupBtn = (e.target as HTMLElement).closest('.group-expand-btn') as HTMLButtonElement | null;
  if (groupBtn) {
    const key = groupBtn.getAttribute('data-group-key');
    if (!key) return;
    const willExpand = collapsedTypeGroupKeys.has(key);
    if (willExpand) {
      collapsedTypeGroupKeys.delete(key);
    } else {
      collapsedTypeGroupKeys.add(key);
    }
    groupBtn.textContent = willExpand ? '▾' : '▸';
    groupBtn.setAttribute('aria-expanded', String(willExpand));
    const rows = document.querySelectorAll(
      `.thread-block[data-group-key="${CSS.escape(key)}"]`,
    ) as NodeListOf<HTMLTableSectionElement>;
    rows.forEach((row) => {
      row.hidden = !willExpand;
    });
    return;
  }
  const btn = (e.target as HTMLElement).closest('.expand-btn');
  if (!btn) return;
  const tbody = btn.closest('.thread-block');
  const detail = tbody?.querySelector('.thread-detail-row') as HTMLTableRowElement | undefined;
  const idEl = tbody?.querySelector('tr.thread-summary td:nth-child(2) code');
  const messageId = idEl?.textContent?.trim();
  if (!detail) return;
  detail.hidden = !detail.hidden;
  btn.textContent = detail.hidden ? '▸' : '▾';
  btn.setAttribute('aria-expanded', String(!detail.hidden));
  if (messageId) {
    if (detail.hidden) {
      expandedThreadIds.delete(messageId);
    } else {
      expandedThreadIds.add(messageId);
    }
  }
});

document.getElementById('btnCloseModal')?.addEventListener('click', () => closeContentModal());
document.getElementById('contentModal')?.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-close-modal="1"]')) {
    closeContentModal();
  }
});

refresh().catch(console.error);
setInterval(() => {
  refresh().catch(console.error);
}, 12_000);
