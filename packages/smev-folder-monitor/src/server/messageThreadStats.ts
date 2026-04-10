import { smevTransportStatusRuDescription } from '@vitacore/smev-response-handler';
import type { JournalEntry } from './processFile.js';
import { isLikelyMessageUuid } from './messageIdUtils.js';

function packageStatusLine(p: {
  rawStatus?: string;
  status: string;
  asyncStatusCategory?: string;
  asyncStatusDetails?: string;
}): string {
  const raw = p.rawStatus ?? p.status;
  const desc = smevTransportStatusRuDescription(p.rawStatus);
  const base = desc ? `${raw} — ${desc}` : raw;
  return [base, p.asyncStatusDetails, p.asyncStatusCategory].filter(Boolean).join(' / ');
}

export interface ThreadDetailLine {
  entryId: string;
  at: string;
  fileName: string;
  fileKind: string;
  role: 'sent' | 'delivered' | 'response' | 'related';
  summary: string;
}

export interface MessageThreadRow {
  /** Идентификатор исходящего сообщения (MessageID в SendRequest / OriginalMessageId в ответах). */
  messageId: string;
  /** Namespace взаимодействия, если удалось определить. */
  namespaceUri?: string;
  /** Подсказка по типу взаимодействия (URI селектора GetResponse или namespace GetRequest). */
  typeHint?: string;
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

function entryTimestamp(entry: JournalEntry): string {
  return entry.fileCreatedAt ?? entry.at;
}

function bodyRoots(entry: JournalEntry): string[] {
  return entry.smev?.bodyRootLocalNames ?? entry.transportSummary?.smevBodyRoots ?? [];
}

function hasGetResponseResponse(entry: JournalEntry): boolean {
  return bodyRoots(entry).some((n) => /^(getresponseresponse|responsemessage)$/i.test(n));
}

function hasSendRequestResponse(entry: JournalEntry): boolean {
  return bodyRoots(entry).some((n) => /^sendrequestresponse$/i.test(n));
}

function packageReferencesId(entry: JournalEntry, id: string): boolean {
  const ids = entry.transportSummary?.originalMessageIds ?? [];
  if (ids.includes(id)) {
    return true;
  }
  for (const p of entry.smev?.packages ?? []) {
    if (p.originalMessageId === id) {
      return true;
    }
  }
  return false;
}

function firstInteractionNamespace(entry: JournalEntry): string | undefined {
  const u = entry.transportSummary?.interactionNamespaceUris?.find((x) => x && x.trim());
  return u?.trim();
}

function entryIndicatesDelivered(entry: JournalEntry): boolean {
  for (const p of entry.smev?.packages ?? []) {
    const raw = (p.rawStatus ?? '').toLowerCase();
    const cat = (p.asyncStatusCategory ?? '').toLowerCase();
    if (raw.includes('delivered') || cat.includes('delivered')) {
      return true;
    }
    if (raw === 'messageisdelivered' || raw === 'responseisdelivered') {
      return true;
    }
  }
  return false;
}

function entryIsBusinessResponse(entry: JournalEntry): boolean {
  if (entry.fileKind !== 'reply') {
    return false;
  }
  const hasBusinessData = (entry.transportSummary?.messageDataSamples?.length ?? 0) > 0;
  if (!hasGetResponseResponse(entry) && !hasBusinessData) {
    return false;
  }
  if (entry.smev?.emptyQueue) {
    return false;
  }
  const pk = entry.smev?.packages?.length ?? 0;
  return pk > 0;
}

function shortDetail(entry: JournalEntry): string {
  if (entry.smev?.fault) {
    return `Fault ${entry.smev.fault.faultCode}`;
  }
  if (entry.smev?.emptyQueue) {
    return 'Пустая очередь';
  }
  if (entry.smev?.packages?.length) {
    const base = entry.smev.packages.map((p) => packageStatusLine(p)).join('; ');
    const md = entry.transportSummary?.messageDataSamples?.[0];
    if (md) {
      const shortMd = md.length > 140 ? `${md.slice(0, 137)}...` : md;
      return `${base} | messageData: ${shortMd}`;
    }
    return base;
  }
  if (entry.requestInfo) {
    const r = entry.requestInfo;
    return [r.urn, r.messageId, r.ackTargetMessageId].filter(Boolean).join(' ');
  }
  return entry.note ?? entry.fileName;
}

function typeHintForId(entries: JournalEntry[], id: string): string | undefined {
  for (const e of entries) {
    if (e.requestInfo?.messageId === id && e.requestInfo.namespaceUri) {
      return e.requestInfo.namespaceUri;
    }
    if (e.requestInfo?.messageId === id && e.requestInfo.rootElementLocalName) {
      return e.requestInfo.rootElementLocalName;
    }
  }
  for (const e of entries) {
    if (!packageReferencesId(e, id)) continue;
    if (e.requestInfo?.namespaceUri) {
      return e.requestInfo.namespaceUri;
    }
    const fromReply = firstInteractionNamespace(e);
    if (fromReply) {
      return fromReply;
    }
  }
  return undefined;
}

function namespaceForId(entries: JournalEntry[], id: string): string | undefined {
  for (const e of entries) {
    if (e.requestInfo?.messageId === id && e.requestInfo.namespaceUri) {
      return e.requestInfo.namespaceUri;
    }
  }
  for (const e of entries) {
    if (!packageReferencesId(e, id)) continue;
    if (e.requestInfo?.namespaceUri) {
      return e.requestInfo.namespaceUri;
    }
    const fromReply = firstInteractionNamespace(e);
    if (fromReply) {
      return fromReply;
    }
  }
  return undefined;
}

/**
 * MessageId в MessageMetadata (идентификатор сообщения в СМЭВ) → OriginalMessageId исходящего запроса.
 * Нужно, чтобы AckRequest с AckTargetMessage = MessageId СМЭВ попадал в цепочку по исходящему MessageID.
 */
function buildSmevMessageIdToOriginalIds(entries: JournalEntry[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const e of entries) {
    for (const p of e.smev?.packages ?? []) {
      const mid = p.messageId?.trim();
      const orig = p.originalMessageId?.trim();
      if (!mid || !orig || !isLikelyMessageUuid(mid) || !isLikelyMessageUuid(orig)) {
        continue;
      }
      let set = map.get(mid);
      if (!set) {
        set = new Set<string>();
        map.set(mid, set);
      }
      set.add(orig);
    }
  }
  return map;
}

function ackMatchesOutboundThreadId(
  ackTargetMessageId: string | undefined,
  threadOutboundId: string,
  smevMessageIdToOriginal: Map<string, Set<string>>,
): boolean {
  if (ackTargetMessageId == null || ackTargetMessageId.trim() === '') {
    return false;
  }
  const t = ackTargetMessageId.trim();
  if (t === threadOutboundId) {
    return true;
  }
  return smevMessageIdToOriginal.get(t)?.has(threadOutboundId) ?? false;
}

function collectAllCandidateIds(entries: JournalEntry[]): Set<string> {
  const s = new Set<string>();
  for (const e of entries) {
    const ts = e.transportSummary;
    if (ts?.outboundSendMessageId && isLikelyMessageUuid(ts.outboundSendMessageId)) {
      s.add(ts.outboundSendMessageId);
    }
    for (const x of ts?.originalMessageIds ?? []) {
      if (isLikelyMessageUuid(x)) {
        s.add(x);
      }
    }
    for (const x of ts?.ackTargetMessageIds ?? []) {
      if (isLikelyMessageUuid(x)) {
        s.add(x);
      }
    }
    if (e.requestInfo?.messageId && isLikelyMessageUuid(e.requestInfo.messageId)) {
      s.add(e.requestInfo.messageId);
    }
    if (e.requestInfo?.ackTargetMessageId && isLikelyMessageUuid(e.requestInfo.ackTargetMessageId)) {
      s.add(e.requestInfo.ackTargetMessageId);
    }
    for (const p of e.smev?.packages ?? []) {
      if (p.originalMessageId && isLikelyMessageUuid(p.originalMessageId)) {
        s.add(p.originalMessageId);
      }
    }
  }
  return s;
}

function parseIsoMs(s?: string): number | undefined {
  if (!s) return undefined;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : undefined;
}

function diffSec(from?: number, to?: number): number | undefined {
  if (from == null || to == null) return undefined;
  if (to < from) return undefined;
  return Math.round((to - from) / 1000);
}

export function computeMessageThreads(entries: JournalEntry[]): MessageThreadRow[] {
  const ids = [...collectAllCandidateIds(entries)].sort();
  const rows: MessageThreadRow[] = [];
  const smevMessageIdToOriginal = buildSmevMessageIdToOriginalIds(entries);

  for (const id of ids) {
    let sent = 0;
    let delivered = 0;
    let responsesTransport = 0;
    let responsesBusiness = 0;
    let responses = 0;
    const deliveredEventKeys = new Set<string>();
    const responseEventKeys = new Set<string>();
    const sendTimes: number[] = [];
    const deliveredTimes: number[] = [];
    const responseTimes: number[] = [];
    const details: ThreadDetailLine[] = [];

    for (const e of entries) {
      const isSend =
        e.fileKind === 'request' &&
        e.requestInfo?.urn === 'urn:SendRequest' &&
        e.requestInfo.messageId === id;
      if (isSend) {
        sent += 1;
        const ts = parseIsoMs(entryTimestamp(e));
        if (ts != null) sendTimes.push(ts);
        details.push({
          entryId: e.id,
          at: entryTimestamp(e),
          fileName: e.fileName,
          fileKind: e.fileKind,
          role: 'sent',
          summary: shortDetail(e),
        });
      }

      const ref = packageReferencesId(e, id);
      if (e.fileKind === 'reply' && ref) {
        let tagged = false;
        if (entryIndicatesDelivered(e)) {
          delivered += 1;
          const keyFromPkg = (e.smev?.packages ?? [])
            .filter((p) => p.originalMessageId === id)
            .map((p) => [p.originalMessageId ?? id, p.messageId ?? '', p.rawStatus ?? p.status ?? ''].join('|'))
            .sort()
            .join(';');
          const eventKey = keyFromPkg || `entry:${e.id}:delivered`;
          deliveredEventKeys.add(eventKey);
          const ts = parseIsoMs(entryTimestamp(e));
          if (ts != null) deliveredTimes.push(ts);
          details.push({
            entryId: e.id,
            at: entryTimestamp(e),
            fileName: e.fileName,
            fileKind: e.fileKind,
            role: 'delivered',
            summary: `Доставка: ${shortDetail(e)}`,
          });
          tagged = true;
        }
        if (entryIsBusinessResponse(e)) {
          responsesBusiness += 1;
          responses += 1;
          const keyFromPkg = (e.smev?.packages ?? [])
            .filter((p) => p.originalMessageId === id)
            .map((p) => [p.originalMessageId ?? id, p.messageId ?? '', p.rawStatus ?? p.status ?? ''].join('|'))
            .sort()
            .join(';');
          const eventKey = keyFromPkg || `entry:${e.id}:response`;
          responseEventKeys.add(eventKey);
          const ts = parseIsoMs(entryTimestamp(e));
          if (ts != null) responseTimes.push(ts);
          details.push({
            entryId: e.id,
            at: entryTimestamp(e),
            fileName: e.fileName,
            fileKind: e.fileKind,
            role: 'response',
            summary: `Ответ GetResponse: ${shortDetail(e)}`,
          });
          tagged = true;
        } else if (hasSendRequestResponse(e)) {
          responsesTransport += 1;
          responses += 1;
          const eventKey = `entry:${e.id}:sendResponse`;
          responseEventKeys.add(eventKey);
          const ts = parseIsoMs(entryTimestamp(e));
          if (ts != null) responseTimes.push(ts);
          details.push({
            entryId: e.id,
            at: entryTimestamp(e),
            fileName: e.fileName,
            fileKind: e.fileKind,
            role: 'response',
            summary: `Ответ SendRequest (транспорт): ${shortDetail(e)}`,
          });
          tagged = true;
        }
        if (!tagged) {
          details.push({
            entryId: e.id,
            at: entryTimestamp(e),
            fileName: e.fileName,
            fileKind: e.fileKind,
            role: 'related',
            summary: shortDetail(e),
          });
        }
      }

      const ri = e.requestInfo;
      const isAck =
        e.fileKind === 'request' &&
        ri?.urn === 'urn:Ack' &&
        ackMatchesOutboundThreadId(ri.ackTargetMessageId, id, smevMessageIdToOriginal);
      if (isAck && ri) {
        const ackLabel =
          ri.ackAccepted === true ? 'принят' : ri.ackAccepted === false ? 'отклонён' : '';
        const target = ri.ackTargetMessageId?.trim();
        const viaSmev =
          target && target !== id && (smevMessageIdToOriginal.get(target)?.has(id) ?? false);
        const base = `Ack ${ackLabel}`.trim();
        const summary = viaSmev ? `${base} (AckTargetMessage = MessageId СМЭВ)`.trim() : base;
        details.push({
          entryId: e.id,
          at: entryTimestamp(e),
          fileName: e.fileName,
          fileKind: e.fileKind,
          role: 'related',
          summary: summary || 'Ack',
        });
      }
    }

    const dedupe = new Map<string, ThreadDetailLine>();
    for (const d of details) {
      const key = `${d.role}|${d.entryId}|${d.summary}`;
      if (!dedupe.has(key)) {
        dedupe.set(key, d);
      }
    }
    const cleanDetails = [...dedupe.values()].sort((a, b) => a.at.localeCompare(b.at));
    const duplicateDelivered = Math.max(0, delivered - deliveredEventKeys.size);
    const duplicateResponses = Math.max(0, responses - responseEventKeys.size);
    const firstSend = sendTimes.length ? Math.min(...sendTimes) : undefined;
    const firstDelivered = deliveredTimes.length ? Math.min(...deliveredTimes) : undefined;
    const firstResponse = responseTimes.length ? Math.min(...responseTimes) : undefined;
    const lastEventCandidates = [...sendTimes, ...deliveredTimes, ...responseTimes];
    const lastEvent = lastEventCandidates.length ? Math.max(...lastEventCandidates) : undefined;
    const anomalies: string[] = [];
    if (delivered > sent && sent > 0) {
      anomalies.push('Доставлено больше, чем отправлено');
    }
    if (responses > 0 && delivered === 0) {
      anomalies.push('Есть ответы без доставки');
    }
    if (duplicateDelivered > 0) {
      anomalies.push(`Повтор доставки: ${duplicateDelivered}`);
    }
    if (duplicateResponses > 0) {
      anomalies.push(`Повтор ответа: ${duplicateResponses}`);
    }

    if (sent + delivered + responses > 0 || cleanDetails.length > 0) {
      rows.push({
        messageId: id,
        namespaceUri: namespaceForId(entries, id),
        typeHint: typeHintForId(entries, id),
        sent,
        delivered,
        responsesTransport,
        responsesBusiness,
        responses,
        duplicateDelivered,
        duplicateResponses,
        sla: {
          sendToDeliveredSec: diffSec(firstSend, firstDelivered),
          sendToFirstResponseSec: diffSec(firstSend, firstResponse),
          sendToLastEventSec: diffSec(firstSend, lastEvent),
        },
        anomalies,
        details: cleanDetails,
      });
    }
  }

  const latest = (r: MessageThreadRow): string =>
    r.details.reduce((m, d) => (d.at > m ? d.at : m), '');
  return rows.sort((a, b) => latest(b).localeCompare(latest(a)));
}
