#!/usr/bin/env bash
# Cài (hoặc cập nhật) app Trợ lý Pancake trên VPS Ubuntu/Debian. Chạy bằng root sau khi đã chép code vào /opt/pancake-app:
#   bash /opt/pancake-app/vps-app/deploy/install.sh
# Chạy lại bao nhiêu lần cũng được: giữ nguyên dữ liệu, cài đặt và mật khẩu cũ.
#
# App chạy hoàn toàn riêng: user Linux riêng, thư mục riêng, dịch vụ systemd riêng, chỉ nghe ở 127.0.0.1
# (Caddy đứng trước lo HTTPS). Không cài/nâng cấp Node hệ thống, không cài gói npm toàn cục.
set -euo pipefail

APP_DIR=/opt/pancake-app
DATA_DIR="$APP_DIR/data"
CLAUDE_DIR="$APP_DIR/claude-code"
ENV_FILE=/etc/pancake-app.env
SERVICE=pancake-app
SERVICE_USER=pancake
PORT="${PORT:-8793}"
CLAUDE_CODE_VERSION=2.1.312

if [ "$(id -u)" != 0 ]; then echo "Cần chạy bằng root (hoặc sudo)."; exit 1; fi

echo "==> Node.js (dùng bản có sẵn trên máy, không cài đè)"
NODE_BIN=$(command -v node || true)
node_major=0
[ -n "$NODE_BIN" ] && node_major=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')
if [ "$node_major" -lt 20 ]; then echo "Cần Node.js 20 trở lên trên máy chủ."; exit 1; fi
NODE_DIR=$(dirname "$NODE_BIN")
"$NODE_BIN" --version

# python3 dùng để chạy lệnh đăng nhập Claude trong terminal ảo (nút "Đăng nhập Claude" trong app).
command -v python3 >/dev/null || { echo "Cần python3 trên máy chủ."; exit 1; }

echo "==> Claude Code $CLAUDE_CODE_VERSION (cài riêng trong $CLAUDE_DIR)"
mkdir -p "$CLAUDE_DIR"
PATH="$NODE_DIR:$PATH" npm install --prefix "$CLAUDE_DIR" "@anthropic-ai/claude-code@$CLAUDE_CODE_VERSION" --no-fund --no-audit --loglevel=error
CLAUDE_BIN="$CLAUDE_DIR/node_modules/.bin/claude"
"$CLAUDE_BIN" --version

echo "==> Người dùng hệ thống và thư mục dữ liệu"
id -u "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
mkdir -p "$DATA_DIR"
chown -R "$SERVICE_USER:$SERVICE_USER" "$DATA_DIR"
chmod 700 "$DATA_DIR"

NEW_PASSWORD=""
if [ ! -f "$ENV_FILE" ]; then
  NEW_PASSWORD=$("$NODE_BIN" -e 'console.log(require("crypto").randomBytes(12).toString("base64url"))')
  cat > "$ENV_FILE" <<EOF
APP_PASSWORD=$NEW_PASSWORD
HOST=127.0.0.1
PORT=$PORT
SECURE_COOKIE=1
DATA_DIR=$DATA_DIR
HOME=$DATA_DIR
PATH=$NODE_DIR:/usr/local/bin:/usr/bin:/bin
CLAUDE_BIN=$CLAUDE_BIN
DISABLE_AUTOUPDATER=1
CLAUDE_CONCURRENCY=12
PAGE_CONCURRENCY=10
CLAUDE_MIN_FREE_MB=400
EOF
  chmod 600 "$ENV_FILE"
else
  sed -i "s#^CLAUDE_BIN=.*#CLAUDE_BIN=$CLAUDE_BIN#" "$ENV_FILE"
  PORT=$(grep -E '^PORT=' "$ENV_FILE" | cut -d= -f2)
fi

# Giới hạn RAM theo cỡ máy: quá ~68% RAM thì chính app này bị đẩy sang swap trước, quá ~77% thì chỉ
# tiến trình của app này bị dừng; phần còn lại luôn dành cho các app khác trên VPS.
TOTAL_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
MEM_HIGH=$(( TOTAL_MB * 68 / 100 )); [ "$MEM_HIGH" -lt 900 ] && MEM_HIGH=900
MEM_MAX=$(( TOTAL_MB * 77 / 100 )); [ "$MEM_MAX" -lt 1200 ] && MEM_MAX=1200

echo "==> Dịch vụ systemd $SERVICE (cổng nội bộ 127.0.0.1:$PORT, RAM ${MEM_HIGH}M/${MEM_MAX}M)"
# Ưu tiên CPU thấp hơn các app khác.
cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=Tro ly Pancake (tong hop hoi thoai khach hang)
After=network-online.target
Wants=network-online.target

[Service]
User=$SERVICE_USER
EnvironmentFile=$ENV_FILE
WorkingDirectory=$APP_DIR/vps-app
ExecStart=$NODE_BIN src/main.js
Restart=always
RestartSec=5
Nice=10
CPUWeight=50
MemoryHigh=${MEM_HIGH}M
MemoryMax=${MEM_MAX}M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
EOF
# Không khởi động lại giữa lúc đang tổng hợp: app ghi "runningSince":<giờ bắt đầu> vào state.json khi chạy.
dang_tong_hop() {
  systemctl is-active --quiet "$SERVICE" && grep -q '"runningSince":[0-9]' "$DATA_DIR/state.json" 2>/dev/null
}
if dang_tong_hop; then
  echo "==> App đang tổng hợp báo cáo, đợi chạy xong (tối đa 20 phút) rồi mới khởi động lại..."
  for _ in $(seq 120); do
    dang_tong_hop || break
    sleep 10
  done
  if dang_tong_hop; then
    echo "==> Vẫn đang tổng hợp, chưa khởi động lại. Code mới đã chép lên; chạy lại script này sau."
    exit 1
  fi
fi

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"

sleep 2
if systemctl is-active --quiet "$SERVICE" && curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "==> Xong. App đang chạy ở 127.0.0.1:$PORT."
else
  echo "==> App chưa chạy được, xem lỗi:"
  journalctl -u "$SERVICE" -n 30 --no-pager
  exit 1
fi
if [ -n "$NEW_PASSWORD" ]; then
  echo "MAT_KHAU_DANG_NHAP=$NEW_PASSWORD"
fi
