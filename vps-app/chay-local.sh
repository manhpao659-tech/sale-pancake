#!/usr/bin/env bash
# Chạy app ngay trên máy này để xem thử (dữ liệu thật), mở http://localhost:8686
#   bash vps-app/chay-local.sh
# Dữ liệu lưu trong vps-app/data (không bị đưa lên VPS). Mật khẩu nằm trong vps-app/data/local-password.
set -euo pipefail
cd "$(dirname "$0")"

# Tìm lệnh claude trước khi đổi HOME.
CLAUDE_BIN="${CLAUDE_BIN:-$(command -v claude || ls ~/.npm/_npx/*/node_modules/.bin/claude 2>/dev/null | head -1 || true)}"
if [ -z "$CLAUDE_BIN" ]; then
  echo "Chưa có Claude Code. Chạy: npx -y @anthropic-ai/claude-code --version  rồi chạy lại script này."
  exit 1
fi

mkdir -p data/home
chmod 700 data
[ -f data/local-password ] || node -e 'console.log(require("crypto").randomBytes(6).toString("hex"))' > data/local-password

export APP_PASSWORD="$(cat data/local-password)"
export PORT=8686 HOST=127.0.0.1 DATA_DIR="$PWD/data" CLAUDE_BIN DISABLE_AUTOUPDATER=1
# HOME riêng để Claude Code không đọc cài đặt/hook cá nhân trên máy này.
export HOME="$PWD/data/home"

echo "Mở http://localhost:$PORT  —  mật khẩu: $APP_PASSWORD"
exec node src/main.js
