import { createHash } from 'crypto';
import { basename } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { XMLParser } from 'fast-xml-parser';
import { parseSmevSoapResponseXml } from '@vitacore/smev-response-handler';
import type { SmevResponseHandlingResult } from '@vitacore/smev-response-handler';
import { collectElementTexts, getBodyChildTagNames, walkObjects } from './xmlWalk.js';
import { isLikelyMessageUuid, uniqStrings } from './messageIdUtils.js';

const quickParser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

export interface JournalEntry {
  id: string;
  at: string;
  fileCreatedAt?: string;
  filePath: string;
  fileName: string;
  fileKind: 'reply' | 'request' | 'unknown';
  soapAction?: string;
  smev?: SmevResponseHandlingResult;
  requestInfo?: {
    urn: string;
    messageId?: string;
    namespaceUri?: string;
    rootElementLocalName?: string;
    ackTargetMessageId?: string;
    ackAccepted?: boolean;
  };
  /** Поля для связки исходящего MessageID с ответами (OriginalMessageId, Ack, корни Body). */
  transportSummary?: {
    originalMessageIds: string[];
    ackTargetMessageIds: string[];
    outboundSendMessageId?: string;
    smevBodyRoots: string[];
    messageDataSamples?: string[];
    /** Namespace из ответов: MessageTypeSelector, xmlns в MPC, Base64-JSON в To (поле ns). */
    interactionNamespaceUris?: string[];
  };
  contentHash: string;
  note?: string;
}

function hashContent(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 24);
}

function detectSoapAction(xml: string): string | undefined {
  const m = xml.match(/Action[^>]*>([^<]+)</);
  return m?.[1]?.trim();
}

function asText(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string' || typeof value === 'number') {
    const t = String(value).trim();
    return t === '' ? undefined : t;
  }
  if (typeof value === 'object' && '#text' in (value as object)) {
    return asText((value as { '#text': unknown })['#text']);
  }
  return undefined;
}

function extractPayloadNamespaceFromRawXml(xml: string): string | undefined {
  const mpcOpen = /<([A-Za-z0-9_:-]+:)?MessagePrimaryContent\b[^>]*>/i.exec(xml);
  if (!mpcOpen) return undefined;
  const from = mpcOpen.index + mpcOpen[0].length;
  const tail = xml.slice(from);
  const firstTag = /<([A-Za-z0-9_:-]+)\b([^>]*)>/m.exec(tail);
  if (!firstTag) return undefined;
  const attrs = firstTag[2] ?? '';
  const nsMatch = /\bxmlns(?:\:[A-Za-z0-9_-]+)?\s*=\s*["']([^"']+)["']/i.exec(attrs);
  return nsMatch?.[1]?.trim() || undefined;
}

function getBody(parsed: Record<string, unknown>): Record<string, unknown> | undefined {
  const env = parsed.Envelope as Record<string, unknown> | undefined;
  const body = env?.Body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  return undefined;
}

function unwrapBodyContent(body: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(body).filter((k) => k !== ':@');
  if (keys.length === 1 && keys[0] !== 'Fault') {
    const inner = body[keys[0]];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return inner as Record<string, unknown>;
    }
  }
  return body;
}

/** NamespaceURI из всех MessageTypeSelector в документе (в т.ч. внутри GetResponseResponse). */
function collectNamespaceUrisFromSelectors(node: unknown): string[] {
  const out: string[] = [];
  walkObjects(node, (o) => {
    for (const key of ['MessageTypeSelector', 'messageTypeSelector'] as const) {
      const raw = o[key];
      if (raw == null) continue;
      const arr = Array.isArray(raw) ? raw : [raw];
      for (const mts of arr) {
        if (mts && typeof mts === 'object' && !Array.isArray(mts)) {
          const s = mts as Record<string, unknown>;
          const u = asText(s.NamespaceURI ?? s.namespaceURI);
          if (u) out.push(u);
        }
      }
    }
  });
  return out;
}

/**
 * В ответах GetResponse без MessagePrimaryContent тип часто в Base64-JSON внутри SenderProvidedResponseData/To (поле ns).
 */
function tryNamespaceFromSmevToField(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (t.length === 0) return undefined;
  if (/^urn:/i.test(t) && t.length < 512) {
    return t;
  }
  try {
    const buf = Buffer.from(t, 'base64');
    if (buf.length === 0) return undefined;
    const json = JSON.parse(buf.toString('utf-8')) as Record<string, unknown>;
    const ns = json.ns ?? json.NS;
    if (typeof ns === 'string' && /^urn:/i.test(ns.trim())) {
      return ns.trim();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function collectNamespaceUrisFromToElements(node: unknown): string[] {
  const out: string[] = [];
  walkObjects(node, (o) => {
    for (const key of ['To', 'to'] as const) {
      const v = o[key];
      const text = asText(v);
      const ns = tryNamespaceFromSmevToField(text);
      if (ns) out.push(ns);
    }
  });
  return out;
}

function parseRequestEnvelope(xml: string): JournalEntry['requestInfo'] | undefined {
  try {
    const parsed = quickParser.parse(xml) as Record<string, unknown>;
    const body = getBody(parsed);
    if (!body) return undefined;
    const inner = unwrapBodyContent(body);
    const sendReq =
      inner.SendRequestRequest ??
      inner.sendRequestRequest ??
      (inner.SenderProvidedRequestData || inner.senderProvidedRequestData ? inner : undefined);
    if (sendReq && typeof sendReq === 'object') {
      const sp = sendReq as Record<string, unknown>;
      const spd = sp.SenderProvidedRequestData ?? sp.senderProvidedRequestData;
      let mid: string | undefined;
      let namespaceUri: string | undefined;
      let rootElementLocalName: string | undefined;
      if (spd && typeof spd === 'object') {
        const d = spd as Record<string, unknown>;
        mid = asText(d.MessageID ?? d.messageID);
        const mpc = d.MessagePrimaryContent ?? d.messagePrimaryContent;
        if (mpc && typeof mpc === 'object') {
          const mpcObj = mpc as Record<string, unknown>;
          const keys = Object.keys(mpcObj).filter((k) => k !== ':@');
          if (keys.length > 0) {
            rootElementLocalName = keys[0];
            const payload = mpcObj[keys[0]];
            if (payload && typeof payload === 'object') {
              const po = payload as Record<string, unknown>;
              namespaceUri = asText(po['@_xmlns']);
            }
          }
        }
      }
      if (!namespaceUri) {
        namespaceUri = extractPayloadNamespaceFromRawXml(xml);
      }
      return { urn: 'urn:SendRequest', messageId: mid, namespaceUri, rootElementLocalName };
    }
    const getRes =
      inner.GetResponseRequest ??
      inner.getResponseRequest ??
      (inner.MessageTypeSelector || inner.messageTypeSelector ? inner : undefined);
    if (getRes && typeof getRes === 'object') {
      const gr = getRes as Record<string, unknown>;
      const sel = gr.MessageTypeSelector ?? gr.messageTypeSelector;
      if (sel && typeof sel === 'object') {
        const s = sel as Record<string, unknown>;
        return {
          urn: 'urn:GetResponse',
          namespaceUri: asText(s.NamespaceURI ?? s.namespaceURI),
          rootElementLocalName: asText(s.RootElementLocalName ?? s.rootElementLocalName),
        };
      }
      return { urn: 'urn:GetResponse' };
    }
    const getReq =
      inner.GetRequestRequest ??
      inner.getRequestRequest ??
      (inner.MessageTypeSelector || inner.messageTypeSelector ? inner : undefined);
    if (getReq && typeof getReq === 'object') {
      const gq = getReq as Record<string, unknown>;
      const sel = gq.MessageTypeSelector ?? gq.messageTypeSelector;
      if (sel && typeof sel === 'object') {
        const s = sel as Record<string, unknown>;
        return {
          urn: 'urn:GetRequest',
          namespaceUri: asText(s.NamespaceURI ?? s.namespaceURI),
          rootElementLocalName: asText(s.RootElementLocalName ?? s.rootElementLocalName),
        };
      }
      return { urn: 'urn:GetRequest' };
    }
    const ackReq =
      inner.AckRequest ??
      inner.ackRequest ??
      (inner.AckTargetMessage || inner.ackTargetMessage ? inner : undefined);
    if (ackReq && typeof ackReq === 'object') {
      const ar = ackReq as Record<string, unknown>;
      const target = ar.AckTargetMessage ?? ar.ackTargetMessage;
      if (target && typeof target === 'object') {
        const t = target as Record<string, unknown>;
        const acceptedRaw = asText(t['@_accepted'] ?? t.accepted);
        return {
          urn: 'urn:Ack',
          ackTargetMessageId: asText(t['#text']) ?? asText(target),
          ackAccepted:
            acceptedRaw === undefined
              ? undefined
              : acceptedRaw.toLowerCase() === 'true',
        };
      }
      return {
        urn: 'urn:Ack',
        ackTargetMessageId: asText(target),
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function buildTransportSummary(
  xml: string,
  smev: SmevResponseHandlingResult,
): JournalEntry['transportSummary'] {
  try {
    const parsed = quickParser.parse(xml) as Record<string, unknown>;
    const om = collectElementTexts(parsed, ['OriginalMessageId', 'originalMessageId']);
    const ackT = collectElementTexts(parsed, ['AckTargetMessage', 'ackTargetMessage']);
    const messageData = collectElementTexts(parsed, ['messageData', 'MessageData']);
    let outbound: string | undefined;
    /** В SendRequestResponse идентификатор исходящего запроса часто в MessageId, а не в OriginalMessageId. */
    let sendRequestResponseMessageIds: string[] = [];
    const body = getBody(parsed);
    if (body) {
      const inner = unwrapBodyContent(body);
      const srr = inner.SendRequestResponse ?? inner.sendRequestResponse;
      if (srr && typeof srr === 'object') {
        sendRequestResponseMessageIds = collectElementTexts(srr, ['MessageId', 'messageId']).filter(
          isLikelyMessageUuid,
        );
      }
      const sendReq = inner.SendRequestRequest ?? inner.sendRequestRequest;
      if (sendReq && typeof sendReq === 'object') {
        const sp = sendReq as Record<string, unknown>;
        const spd = sp.SenderProvidedRequestData ?? sp.senderProvidedRequestData;
        if (spd && typeof spd === 'object') {
          const d = spd as Record<string, unknown>;
          outbound = asText(d.MessageID ?? d.messageID);
        }
      }
    }
    const roots = uniqStrings([
      ...getBodyChildTagNames(parsed),
      ...(smev.bodyRootLocalNames ?? []),
    ]);
    const mpcNs = extractPayloadNamespaceFromRawXml(xml);
    const selectorNs = collectNamespaceUrisFromSelectors(parsed);
    const toNs = collectNamespaceUrisFromToElements(parsed);
    const interactionNamespaceUris = uniqStrings(
      [...(mpcNs ? [mpcNs] : []), ...selectorNs, ...toNs].map((s) => s.trim()).filter(Boolean),
    );
    return {
      originalMessageIds: uniqStrings([...om, ...sendRequestResponseMessageIds]).filter(
        isLikelyMessageUuid,
      ),
      ackTargetMessageIds: uniqStrings(ackT).filter(isLikelyMessageUuid),
      outboundSendMessageId: outbound,
      smevBodyRoots: roots,
      messageDataSamples: uniqStrings(messageData).slice(0, 5),
      interactionNamespaceUris,
    };
  } catch {
    return {
      originalMessageIds: [],
      ackTargetMessageIds: [],
      smevBodyRoots: uniqStrings([...(smev.bodyRootLocalNames ?? [])]),
      messageDataSamples: [],
      interactionNamespaceUris: [],
    };
  }
}

export function buildJournalEntry(
  filePath: string,
  xml: string,
  fileCreatedAt?: string,
): JournalEntry {
  const contentHash = hashContent(xml);
  const fileName = basename(filePath);
  const soapAction = detectSoapAction(xml);
  const smev = parseSmevSoapResponseXml(xml);

  const isRequest =
    /SendRequestRequest/i.test(xml) ||
    (/urn:SendRequest/i.test(xml) && /SenderProvidedRequestData/i.test(xml));
  const isRequestGet =
    /GetResponseRequest/i.test(xml) ||
    (/urn:GetResponse/i.test(xml) && /MessageTypeSelector/i.test(xml));
  const isRequestPull =
    /GetRequestRequest/i.test(xml) ||
    (/urn:GetRequest/i.test(xml) && /MessageTypeSelector/i.test(xml));
  const isRequestAck =
    /AckRequest/i.test(xml) ||
    (/urn:Ack/i.test(xml) && /AckTargetMessage/i.test(xml));

  const looksLikeReply =
    smev.packages.length > 0 ||
    smev.fault != null ||
    smev.emptyQueue === true ||
    xml.includes('GetResponseResponse') ||
    xml.includes('SendRequestResponse') ||
    xml.includes('GetRequestResponse') ||
    xml.includes('AckResponse');

  let fileKind: JournalEntry['fileKind'] = 'unknown';
  let note: string | undefined;

  if (looksLikeReply && (smev.packages.length > 0 || smev.fault != null || smev.emptyQueue === true)) {
    fileKind = 'reply';
  } else if (isRequest || isRequestGet || isRequestPull || isRequestAck) {
    fileKind = 'request';
  } else if (looksLikeReply) {
    fileKind = 'reply';
    note = 'Ответ без извлечённых пакетов';
  }

  const requestInfo =
    fileKind === 'request'
      ? parseRequestEnvelope(xml) ??
        {
          urn: isRequestAck
            ? 'urn:Ack'
            : isRequestPull
              ? 'urn:GetRequest'
              : isRequestGet
                ? 'urn:GetResponse'
                : 'urn:SendRequest',
        }
      : undefined;

  let smevPayload: SmevResponseHandlingResult | undefined;
  if (fileKind === 'reply') {
    smevPayload = smev;
  }

  const transportSummary = buildTransportSummary(xml, smev);

  return {
    id: uuidv4(),
    at: new Date().toISOString(),
    fileCreatedAt,
    filePath,
    fileName,
    fileKind,
    soapAction,
    smev: smevPayload,
    requestInfo,
    transportSummary,
    contentHash,
    note,
  };
}
