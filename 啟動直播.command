#!/bin/zsh
# 在 Finder 雙擊即可啟動。先切到這個檔案所在的資料夾，路徑含空格也能用。
set -e
cd "${0:A:h}"
# 專案用到 Node.js 內建的 SQLite。用 nvm 管理版本時，讀取 .nvmrc 的 24。
if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
  source "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  nvm use
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
  echo '請先安裝 Node.js 24，步驟見 README.md。'
  exit 1
fi
if [[ ! -d node_modules ]]; then
  npm ci
fi
# 手機要能連入，網頁和 HLS 需監聽區域網路介面。
export HOST="${HOST:-0.0.0.0}"
if [[ "$HOST" == "0.0.0.0" ]]; then
  interface=$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}')
  lan_ip=$(ipconfig getifaddr "$interface" 2>/dev/null || true)
  if [[ -n "$lan_ip" ]]; then
    echo "手機觀看網址 http://${lan_ip}:${PORT:-3000}"
  fi
fi
exec npm start
