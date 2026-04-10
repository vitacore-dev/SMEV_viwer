# Автономный пакет развёртывания (offline bundle)

Можно собрать архив, который уже содержит:

- `dist/` (собранный сервер+клиент)
- `node_modules/` (зависимости)
- `.env.example`
- systemd/nginx шаблоны
- документацию
- `install.sh` для установки в `/opt/smev-folder-monitor`

## 1) Сборка пакета

```bash
cd phms/packages/smev-folder-monitor
chmod +x deploy/create-offline-bundle.sh
./deploy/create-offline-bundle.sh
```

Результат:

- каталог: `release/smev-folder-monitor-YYYYMMDD-HHMMSS/`
- архив: `release/smev-folder-monitor-YYYYMMDD-HHMMSS.tar.gz`

## 2) Перенос на целевой Linux

Скопируйте архив на сервер (scp/rsync/WinSCP).

```bash
scp release/smev-folder-monitor-*.tar.gz user@server:/tmp/
```

## 3) Установка на сервере

```bash
cd /tmp
tar -xzf smev-folder-monitor-*.tar.gz
cd smev-folder-monitor-*
chmod +x install.sh
./install.sh
```

По умолчанию ставится в `/opt/smev-folder-monitor`.

## 4) Настройка и запуск сервиса

1. Создайте `/opt/smev-folder-monitor/.env` на базе `.env.example`
2. Скопируйте unit:

```bash
sudo cp /opt/smev-folder-monitor/deploy/systemd/smev-folder-monitor.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now smev-folder-monitor
```

3. Проверьте:

```bash
sudo systemctl status smev-folder-monitor
curl -s http://127.0.0.1:3847/api/health
```

## 5) Важно

- Требуется Node.js на целевом сервере (желательно та же major-версия, что на сборке).
- Так как `node_modules` включены в архив, `npm install` на целевой машине не нужен.
- Если меняете архитектуру/OS (например, сборка на macOS, запуск на Linux), пересоберите пакет на Linux-сборщике.

