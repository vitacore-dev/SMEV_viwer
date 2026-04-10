import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import type { JournalEntry } from './processFile.js';

export class JournalStore {
  private readonly filePath: string;
  private entries: JournalEntry[] = [];
  private readonly maxEntries: number;

  constructor(dataDir: string, maxEntries = 8000) {
    this.filePath = join(dataDir, 'journal.json');
    this.maxEntries = maxEntries;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      this.entries = [];
      return;
    }
    try {
      const raw = readFileSync(this.filePath, 'utf-8');
      this.entries = JSON.parse(raw) as JournalEntry[];
      if (!Array.isArray(this.entries)) {
        this.entries = [];
      }
    } catch {
      this.entries = [];
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.entries, null, 2), 'utf-8');
  }

  /** Не дублируем ту же версию файла (по хэшу содержимого). */
  isDuplicate(entry: JournalEntry): boolean {
    return this.entries.some((e) => e.filePath === entry.filePath && e.contentHash === entry.contentHash);
  }

  append(entry: JournalEntry): void {
    this.entries.unshift(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
    this.persist();
  }

  /** Удалить запись по `id`. Возвращает `true`, если запись была найдена. */
  removeById(id: string): boolean {
    const i = this.entries.findIndex((e) => e.id === id);
    if (i === -1) {
      return false;
    }
    this.entries.splice(i, 1);
    this.persist();
    return true;
  }

  /** Удалить все записи и перезаписать файл журнала. */
  clearAll(): number {
    const n = this.entries.length;
    this.entries = [];
    this.persist();
    return n;
  }

  getSlice(limit: number, offset = 0): JournalEntry[] {
    return this.entries.slice(offset, offset + limit);
  }

  get all(): JournalEntry[] {
    return this.entries;
  }
}
