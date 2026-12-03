#!/bin/sh
# 在 Ubuntu 的專案根目錄以 sudo 執行。只複製目前網域的憑證與私鑰。
set -eu
cd "$(dirname "$0")/.."
cert_dir=${RTMPS_CERT_DIR:-/etc/little-live/tls}
caddy=$(docker compose ps -q caddy)
cert=$(docker compose exec -T caddy sh -ec 'find /data/caddy/certificates -type f -name "$SITE_DOMAIN.crt" | head -n 1')
if [ -z "$cert" ]; then
  echo 'Caddy 尚未取得本站憑證，請先確認 HTTPS 網站可以開啟。' >&2
  exit 1
fi
gid=$(docker compose exec -T studio id -g)
install -d -m 0750 -o root -g "$gid" "$cert_dir"
# 先在私有暫存目錄收齊兩個檔案，避免複製失敗時留下半套憑證。
tmp=$(mktemp -d "$cert_dir/.sync.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
docker cp "$caddy:$cert" "$tmp/server.crt"
docker cp "$caddy:${cert%.crt}.key" "$tmp/server.key"
chown "root:$gid" "$tmp/server.crt" "$tmp/server.key"
chmod 0640 "$tmp/server.crt" "$tmp/server.key"
mv "$tmp/server.crt" "$cert_dir/server.crt"
mv "$tmp/server.key" "$cert_dir/server.key"
