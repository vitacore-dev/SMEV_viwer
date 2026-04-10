#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/release"
STAMP="$(date +%Y%m%d-%H%M%S)"
BUNDLE_DIR="${OUT_DIR}/smev-folder-monitor-${STAMP}"
ARCHIVE="${OUT_DIR}/smev-folder-monitor-${STAMP}.tar.gz"

echo "[1/5] Build project"
cd "${ROOT_DIR}"
npm run build

echo "[2/5] Prepare bundle directory"
rm -rf "${BUNDLE_DIR}"
mkdir -p "${BUNDLE_DIR}"

echo "[3/5] Copy runtime files"
cp -R "${ROOT_DIR}/dist" "${BUNDLE_DIR}/dist"
cp -R "${ROOT_DIR}/node_modules" "${BUNDLE_DIR}/node_modules"
cp "${ROOT_DIR}/package.json" "${BUNDLE_DIR}/package.json"
cp "${ROOT_DIR}/package-lock.json" "${BUNDLE_DIR}/package-lock.json"
cp "${ROOT_DIR}/.env.example" "${BUNDLE_DIR}/.env.example"
cp -R "${ROOT_DIR}/docs" "${BUNDLE_DIR}/docs"
mkdir -p "${BUNDLE_DIR}/deploy/systemd" "${BUNDLE_DIR}/deploy/nginx"
cp "${ROOT_DIR}/deploy/systemd/smev-folder-monitor.service" "${BUNDLE_DIR}/deploy/systemd/smev-folder-monitor.service"
cp "${ROOT_DIR}/deploy/nginx/smev-folder-monitor.conf" "${BUNDLE_DIR}/deploy/nginx/smev-folder-monitor.conf"
cp "${ROOT_DIR}/README.md" "${BUNDLE_DIR}/README.md"

echo "[4/5] Add install script"
cat > "${BUNDLE_DIR}/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/smev-folder-monitor}"
SERVICE_USER="${SERVICE_USER:-smev}"
SERVICE_GROUP="${SERVICE_GROUP:-smev}"

echo "Installing to ${APP_DIR}"
sudo mkdir -p "${APP_DIR}"
sudo cp -R dist node_modules docs deploy package.json package-lock.json README.md .env.example "${APP_DIR}/"
if [[ -f .env ]]; then
  sudo cp .env "${APP_DIR}/.env"
fi

if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin "${SERVICE_USER}"
fi
sudo chown -R "${SERVICE_USER}:${SERVICE_GROUP}" "${APP_DIR}"
sudo mkdir -p "${APP_DIR}/data"
sudo chown -R "${SERVICE_USER}:${SERVICE_GROUP}" "${APP_DIR}/data"

echo "Install complete."
echo "Next:"
echo "  1) Copy/adjust ${APP_DIR}/.env"
echo "  2) sudo cp ${APP_DIR}/deploy/systemd/smev-folder-monitor.service /etc/systemd/system/"
echo "  3) sudo systemctl daemon-reload && sudo systemctl enable --now smev-folder-monitor"
EOF
chmod +x "${BUNDLE_DIR}/install.sh"

echo "[5/5] Create tar.gz archive"
mkdir -p "${OUT_DIR}"
tar -C "${OUT_DIR}" -czf "${ARCHIVE}" "$(basename "${BUNDLE_DIR}")"

echo "Done:"
echo "  Directory: ${BUNDLE_DIR}"
echo "  Archive:   ${ARCHIVE}"
