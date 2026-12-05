#!/usr/bin/env bash
# Chép code từ máy này lên VPS rồi chạy script cài đặt. Dữ liệu trên VPS (/opt/pancake-app/data) không bị đụng tới.
#   bash vps-app/deploy/deploy.sh root@IP_VPS [~/.ssh/ten_khoa]
set -euo pipefail

TARGET="${1:?Cách dùng: deploy.sh root@IP_VPS [đường_dẫn_ssh_key]}"
KEY="${2:-}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

SSH=(ssh -o StrictHostKeyChecking=accept-new)
[ -n "$KEY" ] && SSH+=(-i "$KEY")

# Không cập nhật giữa lúc app đang tổng hợp báo cáo: khởi động lại sẽ cắt ngang lần chạy đó.
if "${SSH[@]}" "$TARGET" "systemctl is-active --quiet pancake-app && grep -q '\"runningSince\":[0-9]' /opt/pancake-app/data/state.json 2>/dev/null"; then
  echo "App trên VPS đang tổng hợp báo cáo. Đợi chạy xong rồi cập nhật lại." >&2
  exit 1
fi
"${SSH[@]}" "$TARGET" "mkdir -p /opt/pancake-app"
rsync -az --delete -e "${SSH[*]}" \
  --exclude 'test/' --exclude 'data/' --exclude 'node_modules/' \
  "$ROOT/package.json" "$ROOT/src" "$ROOT/vps-app" "$TARGET:/opt/pancake-app/"
"${SSH[@]}" "$TARGET" "bash /opt/pancake-app/vps-app/deploy/install.sh"
