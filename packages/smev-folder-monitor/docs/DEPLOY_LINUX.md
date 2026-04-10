# Развертывание в Linux (production)

Инструкция для Ubuntu/Debian-подобных систем. На RHEL/CentOS шаги аналогичны (dnf/yum, пути systemd/nginx те же по смыслу).

## 1) Требования

- Linux server
- Node.js 20+
- npm 10+
- systemd
- (рекомендуется) Nginx для HTTPS

Проверка:

```bash
node -v
npm -v
```

## 2) Подготовка каталога приложения

Пример целевого пути:

`/opt/smev-folder-monitor`

Скопируйте собранный пакет или весь исходный каталог `phms/packages/smev-folder-monitor` на сервер.

Если разворачиваете из исходников:

```bash
cd /opt/smev-folder-monitor
npm install --workspaces=false
npm run build
```

## 3) Создайте пользователя сервиса

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin smev || true
sudo chown -R smev:smev /opt/smev-folder-monitor
```

## 4) Создайте рабочие каталоги

```bash
sudo mkdir -p /opt/smev-folder-monitor/data
sudo mkdir -p /opt/SMEVService/Exchange/RDS/EGISSO/import
sudo mkdir -p /opt/SMEVService/Exchange/RDS/EGISSO/exportinfo
sudo chown -R smev:smev /opt/smev-folder-monitor/data
```

## 5) Подготовьте `.env`

Создайте файл `/opt/smev-folder-monitor/.env` по примеру `.env.example`.

Пример:

```bash
SMEV_MONITOR_PORT=3847
SMEV_MONITOR_DATA=/opt/smev-folder-monitor/data
SMEV_WATCH_DIRS=/opt/SMEVService/Exchange/RDS/EGISSO/import:/opt/SMEVService/Exchange/RDS/EGISSO/exportinfo
SMEV_SCAN_INTERVAL_MS=45000
SMEV_ADAPTER_CONFIG=/opt/smev-folder-monitor/data/adapter-config.json
```

Скопируйте актуальный `adapter-config.json` в:

`/opt/smev-folder-monitor/data/adapter-config.json`

## 6) Запуск через systemd

1. Скопируйте unit:

```bash
sudo cp deploy/systemd/smev-folder-monitor.service /etc/systemd/system/
```

2. Активируйте:

```bash
sudo systemctl daemon-reload
sudo systemctl enable smev-folder-monitor
sudo systemctl start smev-folder-monitor
```

3. Проверка:

```bash
sudo systemctl status smev-folder-monitor
journalctl -u smev-folder-monitor -f
```

API health:

```bash
curl -s http://127.0.0.1:3847/api/health
```

## 7) HTTPS через Nginx (рекомендуется)

1. Скопируйте конфиг:

```bash
sudo cp deploy/nginx/smev-folder-monitor.conf /etc/nginx/sites-available/smev-folder-monitor.conf
sudo ln -sf /etc/nginx/sites-available/smev-folder-monitor.conf /etc/nginx/sites-enabled/smev-folder-monitor.conf
```

2. Укажите реальные сертификаты в конфиге (`ssl_certificate`, `ssl_certificate_key`).

3. Проверка и перезапуск:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

После этого UI/API доступны через HTTPS хост Nginx.

## 8) Обновление версии

```bash
cd /opt/smev-folder-monitor
# обновите код/файлы
npm install --workspaces=false
npm run build
sudo systemctl restart smev-folder-monitor
```

## 9) Резервное копирование

Минимально сохраняйте:

- `/opt/smev-folder-monitor/data/journal.json`
- `/opt/smev-folder-monitor/data/monitor-config.json`
- `/opt/smev-folder-monitor/data/adapter-config.json`
- `/opt/smev-folder-monitor/.env`

## 10) Типовые проблемы

- **Пустой экран UI**: проверьте `GET /api/health` и `systemctl status`.
- **Не видит файлы**: проверьте `SMEV_WATCH_DIRS`, права пользователя `smev`.
- **Нет направления нам/от нас**: проверьте корректность `adapter-config.json` и `NamespaceURI`.
- **Порт занят**: измените `SMEV_MONITOR_PORT`.

