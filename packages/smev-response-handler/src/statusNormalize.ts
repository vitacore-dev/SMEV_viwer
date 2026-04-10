import { SmevNormalizedStatus } from './types';

const MAP: Array<{ match: RegExp; n: SmevNormalizedStatus }> = [
  { match: /^messageIsDelivered$/i, n: 'COMPLETED' },
  { match: /^requestIsDelivered$/i, n: 'COMPLETED' },
  { match: /^equestIsQueued$/i, n: 'IN_QUEUE' },
  { match: /^requestIsQueued$/i, n: 'IN_QUEUE' },
  { match: /^requestIsAcceptedBySmev$/i, n: 'ACCEPTED' },
  { match: /^responseIsDelivered$/i, n: 'COMPLETED' },
  { match: /^requestIsArchived$/i, n: 'ARCHIVED' },
  { match: /^responseIsArchived$/i, n: 'ARCHIVED' },
  { match: /^requestIsRejected$/i, n: 'REJECTED' },
  { match: /^responseIsRejected$/i, n: 'REJECTED' },
  { match: /request.*Rejected/i, n: 'REJECTED' },
  { match: /request.*Queued/i, n: 'IN_QUEUE' },
  { match: /request.*Accepted.*Smev/i, n: 'ACCEPTED' },
  { match: /response.*Delivered/i, n: 'COMPLETED' },
  { match: /message.*Delivered/i, n: 'COMPLETED' },
  { match: /^(ACCEPTED|ПРИНЯТ|REQUEST_REGISTERED|REGISTERED)$/i, n: 'ACCEPTED' },
  { match: /^(PENDING|WAIT|WAITING|ОЖИДА)/i, n: 'PENDING' },
  { match: /^(IN_QUEUE|QUEUED|QUEUE|В_ОЧЕРЕДИ)$/i, n: 'IN_QUEUE' },
  { match: /^(PROCESSING|IN_PROGRESS|PROCESS|EXECUTING|ОБРАБОТК)/i, n: 'PROCESSING' },
  {
    match: /^(COMPLETED|COMPLETE|DONE|SUCCESS|FINISHED|RESPONSE|PROCESSED|ИСПОЛНЕН|ОТВЕТ)$/i,
    n: 'COMPLETED',
  },
  { match: /^(REJECTED|DENIED|REFUSED|ОТКАЗ|НЕ_ПРИНЯТ)$/i, n: 'REJECTED' },
  { match: /^(CANCELLED|CANCELED|ОТМЕНЕН)/i, n: 'CANCELLED' },
  { match: /^(ERROR|ERR|FAULT|INVALID|FAILED|СБОЙ|ОШИБКА)/i, n: 'ERROR' },
];

export function normalizeSmevStatus(raw: string | undefined): SmevNormalizedStatus {
  if (raw == null || raw.trim() === '') {
    return 'UNKNOWN';
  }
  const t = raw.trim();
  for (const row of MAP) {
    if (row.match.test(t)) {
      return row.n;
    }
  }
  return 'UNKNOWN';
}

/**
 * Официальная формулировка для значения MessageMetadata.Status в ответе GetResponse (транспорт СМЭВ).
 * Возвращает undefined, если код не из перечня транспортных статусов.
 */
export function smevTransportStatusRuDescription(raw: string | undefined): string | undefined {
  if (raw == null || raw.trim() === '') {
    return undefined;
  }
  let code = raw.trim();
  if (/^equestIsQueued$/i.test(code)) {
    code = 'requestIsQueued';
  }
  const key = code.toLowerCase();
  return TRANSPORT_STATUS_RU[key];
}

const TRANSPORT_STATUS_RU: Record<string, string> = {
  requestisqueued:
    'Запрос успешно помещен в очередь ИС получателя после проверок.',
  requestisacceptedbysmev: 'Запрос принят СМЭВ, в процессе асинхронных проверок.',
  responseisdelivered: 'Ответ доставлен в очередь ИС инициатора.',
  messageisdelivered: 'Сообщение (запрос/ответ) доставлено получателю.',
  requestisarchived: 'Запрос заархивирован (срок хранения истек без обработки).',
  responseisarchived: 'Ответ заархивирован.',
};

/** Человекочитаемая подпись к нормализованному статусу (UI / логи). */
export function smevStatusRuLabel(s: SmevNormalizedStatus): string {
  switch (s) {
    case 'ACCEPTED':
      return 'Принято';
    case 'PENDING':
      return 'Ожидание';
    case 'IN_QUEUE':
      return 'В очереди';
    case 'PROCESSING':
      return 'Обработка';
    case 'COMPLETED':
      return 'Исполнено / ответ получен';
    case 'ARCHIVED':
      return 'Заархивировано';
    case 'REJECTED':
      return 'Отклонено';
    case 'CANCELLED':
      return 'Отменено';
    case 'ERROR':
      return 'Ошибка';
    default:
      return 'Неизвестный статус';
  }
}
