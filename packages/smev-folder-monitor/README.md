# SMEV Folder Monitor

Мониторинг XML-файлов СМЭВ из каталога, журналирование, агрегация по `MessageID` и веб-интерфейс.

## Что умеет

- Отслеживает входящие XML (watch + периодический full scan)
- Ведет `journal.json` с метаданными файлов и разобранными статусами СМЭВ
- Показывает статистику и цепочки по `MessageID`:
  - отправлено / доставлено
  - ответы транспортные / бизнес
  - SLA и аномалии
  - фильтры по направлению и ролям
- Позволяет открыть полный контент XML прямо из UI

## Быстрый запуск (dev)

```bash
cd phms/packages/smev-folder-monitor
npm install --workspaces=false
npm run dev
```

Адреса:

- API: `http://127.0.0.1:3847`
- UI (dev Vite HTTPS): `https://127.0.0.1:5178`

## Прод запуск (без Vite dev)

```bash
cd phms/packages/smev-folder-monitor
npm install --workspaces=false
npm run build
SMEV_MONITOR_PORT=3847 node dist/server/index.js
```

## Переменные окружения

См. `.env.example`:

- `SMEV_MONITOR_PORT`
- `SMEV_MONITOR_DATA`
- `SMEV_WATCH_DIRS`
- `SMEV_SCAN_INTERVAL_MS`
- `SMEV_ADAPTER_CONFIG`

## Документация

- Linux deployment: `docs/DEPLOY_LINUX.md`
- Инструкция пользователя: `docs/USER_GUIDE_RU.md`
- Автономный пакет (offline bundle): `docs/AUTONOMOUS_PACKAGE_RU.md`

