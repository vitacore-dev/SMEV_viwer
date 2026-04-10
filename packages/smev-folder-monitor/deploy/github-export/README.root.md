# SMEV_viwer

Веб-просмотр и мониторинг XML-файлов СМЭВ из каталога: журнал, статистика, цепочки по `MessageID`.

Репозиторий: [vitacore-dev/SMEV_viwer](https://github.com/vitacore-dev/SMEV_viwer)

## Структура

| Каталог | Назначение |
|--------|------------|
| `packages/smev-response-handler` | Разбор SOAP/XML ответов СМЭВ |
| `packages/smev-folder-monitor` | Backend (Express) + frontend (Vite) |

## Требования

- Node.js 18+
- npm

## Установка и запуск (dev)

```bash
cd packages/smev-folder-monitor
npm install --no-workspaces
npm run dev
```

- API: `http://127.0.0.1:3847`
- UI (HTTPS): `https://localhost:5178` (или IP машины, см. `vite.config.ts`)

## Конфигурация

1. **`adapter-config.json`** в репозиторий **не входит**. Скопируйте пример:

   ```bash
   cp packages/smev-folder-monitor/data/adapter-config.json.example \
      packages/smev-folder-monitor/data/adapter-config.json
   ```

2. Папки сканирования — `packages/smev-folder-monitor/data/monitor-config.json` (пример: `monitor-config.json.example`) или UI / `.env`. См. `packages/smev-folder-monitor/.env.example`.

## Сборка (production)

```bash
cd packages/smev-folder-monitor
npm install --no-workspaces
npm run build
node dist/server/index.js
```

Подробнее: `packages/smev-folder-monitor/README.md`, `packages/smev-folder-monitor/docs/USER_GUIDE_RU.md`.

## Публикация на GitHub

```bash
cd SMEV_viwer
git init
git add .
git commit -m "Initial import: SMEV folder monitor + response handler"
git branch -M main
git remote add origin https://github.com/vitacore-dev/SMEV_viwer.git
git push -u origin main
```

Повторный экспорт из дерева разработки:

```bash
cd packages/smev-folder-monitor
./deploy/prepare-github-export.sh
```
