#!/usr/bin/env bash
# Выгрузка smev-folder-monitor + smev-response-handler в отдельный каталог для GitHub.
# По умолчанию: SMEV_viwer рядом с каталогом phms (родитель packages → родитель phms).
# Переопределение: GITHUB_EXPORT_DEST=/path/to/SMEV_viwer ./deploy/prepare-github-export.sh
set -euo pipefail

MONITOR_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACKAGES_DIR="$(cd "${MONITOR_ROOT}/.." && pwd)"
PHMS_ROOT="$(cd "${PACKAGES_DIR}/.." && pwd)"
DEFAULT_DEST="$(cd "${PHMS_ROOT}/.." && pwd)/SMEV_viwer"
DEST="${GITHUB_EXPORT_DEST:-$DEFAULT_DEST}"
TEMPLATE_DIR="${MONITOR_ROOT}/deploy/github-export"

echo "Export destination: ${DEST}"

mkdir -p "${DEST}/packages"

rsync -a --delete \
  --exclude node_modules \
  --exclude dist \
  --exclude .venv \
  --exclude release \
  --exclude data/adapter-config.json \
  --exclude data/journal.json \
  --exclude data/monitor-config.json \
  --include 'data/inbox/.gitkeep' \
  --exclude 'data/inbox/*' \
  "${PACKAGES_DIR}/smev-folder-monitor/" \
  "${DEST}/packages/smev-folder-monitor/"

rsync -a --delete \
  --exclude node_modules \
  --exclude dist \
  "${PACKAGES_DIR}/smev-response-handler/" \
  "${DEST}/packages/smev-response-handler/"

cp "${TEMPLATE_DIR}/adapter-config.json.example" \
  "${DEST}/packages/smev-folder-monitor/data/adapter-config.json.example"
cp "${TEMPLATE_DIR}/monitor-config.json.example" \
  "${DEST}/packages/smev-folder-monitor/data/monitor-config.json.example"
mkdir -p "${DEST}/packages/smev-folder-monitor/data/inbox"
touch "${DEST}/packages/smev-folder-monitor/data/inbox/.gitkeep"

cp "${TEMPLATE_DIR}/README.root.md" "${DEST}/README.md"
cp "${TEMPLATE_DIR}/gitignore.root" "${DEST}/.gitignore"

echo "Done. Next:"
echo "  cd \"${DEST}\""
echo "  git init && git add . && git commit -m \"Import SMEV_viwer\""
echo "  git remote add origin https://github.com/vitacore-dev/SMEV_viwer.git"
echo "  git push -u origin main"
