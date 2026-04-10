import { XMLParser } from 'fast-xml-parser';
import { normalizeSmevStatus } from './statusNormalize';
import {
  ParseSmevXmlOptions,
  SmevPackageStatusItem,
  SmevResponseHandlingResult,
  SmevSoapFault,
} from './types';
import { asArray, asText, collectStringFields } from './xmlUtils';

function getBodyRoot(parsed: unknown): Record<string, unknown> | undefined {
  if (!parsed || typeof parsed !== 'object') {
    return undefined;
  }
  const envelope = parsed as Record<string, unknown>;
  const body =
    (envelope.Envelope as Record<string, unknown> | undefined)?.Body ??
    (envelope.envelope as Record<string, unknown> | undefined)?.Body ??
    (envelope['SOAP-ENV:Envelope'] as Record<string, unknown> | undefined)?.Body;
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  return body as Record<string, unknown>;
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

function parseFault(body: Record<string, unknown>): SmevSoapFault | undefined {
  const fault = body.Fault;
  if (!fault || typeof fault !== 'object') {
    return undefined;
  }
  const f = fault as Record<string, unknown>;
  return {
    faultCode: asText(f.faultcode ?? f.FaultCode) ?? 'SOAP_FAULT',
    faultString: asText(f.faultstring ?? f.FaultString) ?? '',
    detail: asText(f.detail ?? f.Detail),
  };
}

function walkObjects(node: unknown, visit: (o: Record<string, unknown>) => void): void {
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

function collectMessageMetadataNodes(root: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<Record<string, unknown>>();
  walkObjects(root, (o) => {
    if ('MessageMetadata' in o) {
      for (const m of asArray(o.MessageMetadata)) {
        if (m && typeof m === 'object') {
          const rec = m as Record<string, unknown>;
          if (!seen.has(rec)) {
            seen.add(rec);
            out.push(rec);
          }
        }
      }
    }
  });
  return out;
}

function looksLikeMetadataLeaf(o: Record<string, unknown>): boolean {
  const hasStatus = 'Status' in o;
  const hasId = 'MessageId' in o || 'ClientId' in o;
  return hasStatus && hasId && !('MessageMetadata' in o);
}

function collectMetadataLeafNodes(root: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<Record<string, unknown>>();
  walkObjects(root, (o) => {
    if (looksLikeMetadataLeaf(o) && !seen.has(o)) {
      seen.add(o);
      out.push(o);
    }
  });
  return out;
}

function isEmptyGetResponse(bodyInner: Record<string, unknown>): boolean {
  const gr =
    bodyInner.GetResponseResponse ??
    bodyInner.getResponseResponse ??
    bodyInner.GetResponseResult ??
    bodyInner.getResponseResult;
  if (gr && typeof gr === 'object') {
    const g = gr as Record<string, unknown>;
    if (!('ResponseMessage' in g) && !('responseMessage' in g)) {
      return true;
    }
    const rm = g.ResponseMessage ?? g.responseMessage;
    if (rm == null) {
      return true;
    }
    if (Array.isArray(rm) && rm.length === 0) {
      return true;
    }
    return false;
  }
  if ('ResponseMessage' in bodyInner || 'responseMessage' in bodyInner) {
    const rm = bodyInner.ResponseMessage ?? bodyInner.responseMessage;
    if (rm == null) {
      return true;
    }
    if (Array.isArray(rm) && rm.length === 0) {
      return true;
    }
  }
  return false;
}

function isEmptyGetRequestResponse(bodyInner: Record<string, unknown>): boolean {
  const gr = bodyInner.GetRequestResponse ?? bodyInner.getRequestResponse;
  if (gr != null && typeof gr !== 'object') {
    return true;
  }
  if (gr && typeof gr === 'object') {
    const g = gr as Record<string, unknown>;
    if (!('RequestMessage' in g) && !('requestMessage' in g)) {
      return true;
    }
    const rm = g.RequestMessage ?? g.requestMessage;
    if (rm == null) {
      return true;
    }
    if (Array.isArray(rm) && rm.length === 0) {
      return true;
    }
    return false;
  }
  if ('GetRequestResponse' in bodyInner || 'getRequestResponse' in bodyInner) {
    return true;
  }
  if ('RequestMessage' in bodyInner || 'requestMessage' in bodyInner) {
    const rm = bodyInner.RequestMessage ?? bodyInner.requestMessage;
    if (rm == null) {
      return true;
    }
    if (Array.isArray(rm) && rm.length === 0) {
      return true;
    }
  }
  return false;
}

function bodyRootLocalNames(bodyInner: Record<string, unknown>): string[] {
  return Object.keys(bodyInner).filter((k) => k !== ':@');
}

function toPackageItem(meta: Record<string, unknown>): SmevPackageStatusItem {
  const rawStatus = asText(meta.Status ?? meta.status);
  const status = normalizeSmevStatus(rawStatus);
  const clientId = asText(meta.ClientId ?? meta.clientId);
  const messageId = asText(meta.MessageId ?? meta.messageId);
  const replyToQueue = asText(meta.ReplyToQueue ?? meta.replyToQueue);
  const metadata = collectStringFields(meta, [
    'NodeId',
    'Sender',
    'Recipient',
    'SendingTimestamp',
    'DeliveryTimestamp',
    'MessageType',
    'Status',
  ]);
  return {
    status,
    rawStatus,
    clientId,
    messageId,
    replyToQueue,
    metadata: Object.keys(metadata).length ? metadata : undefined,
  };
}

/**
 * Узел Response в GetResponseResponse: OriginalMessageId + MessageMetadata + AsyncProcessingStatus.
 */
function hasMessagePrimaryContentInSenderProvided(spdRec: Record<string, unknown>): boolean {
  const mpc = spdRec.MessagePrimaryContent ?? spdRec.messagePrimaryContent;
  if (mpc == null) {
    return false;
  }
  if (typeof mpc === 'object') {
    return true;
  }
  return asText(mpc) !== undefined;
}

/**
 * Текст StatusDetails (ns2:StatusDetails и т.п. снимаются removeNSPrefix → StatusDetails).
 */
function asyncStatusDetailsText(ap: Record<string, unknown>): string | undefined {
  const raw = ap.StatusDetails ?? ap.statusDetails;
  const direct = asText(raw);
  if (direct !== undefined) {
    return direct;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const nested = asText((raw as Record<string, unknown>)['#text']);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
}

function packageFromResponseNode(o: Record<string, unknown>): SmevPackageStatusItem | undefined {
  const metaRaw = o.MessageMetadata;
  if (metaRaw == null) {
    return undefined;
  }
  const meta = (Array.isArray(metaRaw) ? metaRaw[0] : metaRaw) as Record<string, unknown>;
  const item = toPackageItem(meta);
  item.originalMessageId = asText(o.OriginalMessageId);
  const spd = o.SenderProvidedResponseData;
  if (spd && typeof spd === 'object') {
    const spdRec = spd as Record<string, unknown>;
    const aps = spdRec.AsyncProcessingStatus;
    if (aps && typeof aps === 'object') {
      const ap = aps as Record<string, unknown>;
      item.asyncStatusCategory = asText(ap.StatusCategory);
      let details = asyncStatusDetailsText(ap);
      if (details === undefined && hasMessagePrimaryContentInSenderProvided(spdRec)) {
        details = 'MessagePrimaryContent';
      }
      item.asyncStatusDetails = details;
      if (item.originalMessageId == null) {
        item.originalMessageId = asText(ap.OriginalMessageId);
      }
    }
  }
  if (item.status === 'UNKNOWN' && item.asyncStatusCategory) {
    item.status = normalizeSmevStatus(item.asyncStatusCategory);
  }
  return item;
}

function collectResponseMessagePackages(root: unknown): SmevPackageStatusItem[] {
  const out: SmevPackageStatusItem[] = [];
  const seen = new Set<string>();
  walkObjects(root, (o) => {
    if (!('MessageMetadata' in o) || !('OriginalMessageId' in o)) {
      return;
    }
    const item = packageFromResponseNode(o);
    if (!item) {
      return;
    }
    const key = [item.messageId, item.originalMessageId].filter(Boolean).join('|');
    if (key && seen.has(key)) {
      return;
    }
    if (key) {
      seen.add(key);
    }
    out.push(item);
  });
  return out;
}

function inferAckStatus(
  bodyInner: Record<string, unknown>,
  infer: boolean | undefined,
): SmevPackageStatusItem[] {
  if (infer === false) {
    return [];
  }
  const statusVal = asText(bodyInner.Status ?? (bodyInner as { status?: unknown }).status);
  if (statusVal === undefined) {
    return [];
  }
  return [
    {
      status: normalizeSmevStatus(statusVal),
      rawStatus: statusVal,
    },
  ];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
});

/**
 * Разбирает XML SOAP-ответа адаптера СМЭВ и возвращает нормализованные статусы сообщений.
 * Учитывает ответы types/1.1: SendRequestResponse (MessageMetadata), GetResponseResponse (Response + AsyncProcessingStatus).
 */
export function parseSmevSoapResponseXml(
  xml: string,
  options: ParseSmevXmlOptions = {},
): SmevResponseHandlingResult {
  const empty: SmevResponseHandlingResult = { ok: true, packages: [] };
  if (xml == null || xml.trim() === '') {
    return { ...empty, ok: false, packages: [] };
  }

  let parsed: unknown;
  try {
    parsed = parser.parse(xml);
  } catch {
    return { ok: false, packages: [] };
  }

  const body = getBodyRoot(parsed);
  if (!body) {
    return { ok: false, packages: [] };
  }

  const fault = parseFault(body);
  if (fault) {
    return { ok: false, fault, packages: [] };
  }

  const bodyInner = unwrapBodyContent(body);
  const names = bodyRootLocalNames(bodyInner);

  const fromResponse = collectResponseMessagePackages(bodyInner);

  let packages: SmevPackageStatusItem[];
  if (fromResponse.length > 0) {
    packages = fromResponse;
  } else {
    const fromMeta = collectMessageMetadataNodes(bodyInner);
    const fromLeaves = collectMetadataLeafNodes(bodyInner);
    const mergedMeta =
      fromMeta.length > 0
        ? fromMeta
        : fromLeaves.filter((m) => !fromMeta.includes(m));
    packages = mergedMeta.map(toPackageItem);
  }

  if (packages.length === 0) {
    packages = inferAckStatus(bodyInner, options.inferAckRootStatus !== false);
  }

  const emptyQueue = isEmptyGetResponse(bodyInner) || isEmptyGetRequestResponse(bodyInner);

  return {
    ok: true,
    emptyQueue: emptyQueue || undefined,
    packages,
    bodyRootLocalNames: names.length ? names : undefined,
  };
}
