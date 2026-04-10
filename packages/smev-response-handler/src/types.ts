/**
 * Унифицированный статус сообщения/пакета после разбора ответа транспорта СМЭВ (в т.ч. 1.1 types/1.1).
 * Не дублирует прикладные коды ведомства — только укрупнённая классификация для маршрутизации в приложении.
 */
export type SmevNormalizedStatus =
  | 'ACCEPTED'
  | 'PENDING'
  | 'IN_QUEUE'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'ARCHIVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'ERROR'
  | 'UNKNOWN';

/** Собранная по одному сообщению (или фрагменту метаданных) информация */
export interface SmevPackageStatusItem {
  /** Нормализованный статус */
  status: SmevNormalizedStatus;
  /** Как пришло в XML (если удалось извлечь) */
  rawStatus?: string;
  /** Ссылка на исходный запрос клиента, при наличии */
  clientId?: string;
  /** Идентификатор сообщения СМЭВ */
  messageId?: string;
  /**
   * MessageId исходного запроса (поле OriginalMessageId в ответе GetResponse / в блоке асинхронного статуса).
   */
  originalMessageId?: string;
  /** StatusCategory из AsyncProcessingStatus (асинхронная схема СМЭВ 1.1) */
  asyncStatusCategory?: string;
  /** StatusDetails из AsyncProcessingStatus */
  asyncStatusDetails?: string;
  /** Идентификатор пакета очереди (поле может называться по-разному в схемах поставщика) */
  replyToQueue?: string;
  /** Произвольные дополнительные поля метаданных (без вложенных деревьев) */
  metadata?: Record<string, string>;
}

export interface SmevSoapFault {
  faultCode: string;
  faultString: string;
  detail?: string;
}

/**
 * Результат обработки тела SOAP-ответа адаптера СМЭВ (GetResponse / SendResponse / Ack и т.п.).
 */
export interface SmevResponseHandlingResult {
  ok: boolean;
  /** Сообщения не найдены — типичный вариант для пустой очереди GetResponse */
  emptyQueue?: boolean;
  fault?: SmevSoapFault;
  /** Распознанные статусы по сообщениям/фрагментам ответа */
  packages: SmevPackageStatusItem[];
  /** Сырые имена локальных элементов корня Body (для отладки маршрутизации) */
  bodyRootLocalNames?: string[];
}

export interface ParseSmevXmlOptions {
  /**
   * Если true — при отсутствии MessageMetadata пытается вытащить статус из типичных корневых элементов Ack.
   * По умолчанию true.
   */
  inferAckRootStatus?: boolean;
}
