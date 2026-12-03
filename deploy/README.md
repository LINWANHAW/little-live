# 把 Little Live 部署到 Ubuntu 雲端主機

這份指南以 Oracle Cloud 的 Ubuntu 24.04 LTS 為例。準備一台有公用 IPv4 的 Linux VM、一個可設定 DNS 的網域或子網域，以及可登入 VM 的 SSH 私鑰。下文的 `live.example.com` 和 `203.0.113.10` 都是範例，請換成自己的值。

| 誰在使用 | 連線方式 |
| --- | --- |
| 面試官、手機觀眾 | 開啟同一個 HTTPS 網址。Caddy 把網頁、Swagger 和聊天送到 Express，把 `/live/` 的播放清單和短片段送到 MediaMTX。 |
| 主播 | OBS 使用 `rtmp://live.example.com:1935/live` 直接連到 MediaMTX。 |
| 想體驗試播的訪客 | 按「試播 60 秒」，雲端 FFmpeg 就會產生影音。Mac 可以關機，試播與觀看頁仍由 VM 提供。 |

## 1. 建立主機並設定網路

1. 在 OCI 的 **Compute → Instances → Create instance** 選 Ubuntu 24.04 LTS。免費展示可選主區域中標示 **Always Free** 的 A1 Flex，例如 1 OCPU、6 GB RAM。建立前確認帳戶仍有免費運算與磁碟額度。
2. 使用可連網的 public subnet，指派 public IPv4，加入自己的 SSH 公鑰並保留配對私鑰。記下 VM 的公用 IP。
3. 在子網路的 Security List 或 VM 的 Network Security Group 加入 TCP **80、443** 的公網入站規則，供網域驗證、HTTPS 和觀看使用。TCP **22** 供你自己的公網 IP（/32）登入。新增一條有狀態的 TCP 入站規則，來源填主播的公網 IPv4 加 /32，目的地連接埠填 1935。RTMP 以明文傳送影音和串流金鑰。檢查已有的入站規則和 Ubuntu 主機的防火牆。3000、8888、9997 是內部服務埠，11935 是主機回環埠。
4. 到 DNS 管理頁新增 **A 記錄**，例如讓 `live.example.com` 指向 VM 的公用 IPv4。若使用有代理功能的 DNS 服務，初次部署可選「僅 DNS」。用 `dig +short A live.example.com` 核對回傳位址；如有 AAAA 記錄，也須指向可正常連線的 IPv6。

參考 [Oracle 建立 VM](https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/launchinginstance.htm)、[Always Free 額度與機型](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) 與 [Caddy HTTPS 憑證條件](https://caddyserver.com/docs/automatic-https)。

## 2. 從 Mac 上傳程式

在 Mac 終端機執行。請將 `VM_IP` 和 `SSH_KEY` 改成你的實際值；首次連線時核對主機指紋。這裡明確列出部署檔案，雲端會建立獨立的 SQLite 資料庫。

```sh
cd "/Users/linwanhaw/Documents/little-live"
VM_IP=203.0.113.10
SSH_KEY="$HOME/.ssh/oci-demo"
ssh -i "$SSH_KEY" ubuntu@"$VM_IP" 'mkdir -p ~/little-live'
rsync -av -e "ssh -i '$SSH_KEY'" \
  Dockerfile .dockerignore compose.yaml package.json package-lock.json \
  server.js media.js db.js mediamtx.yml migrations public deploy \
  ubuntu@"$VM_IP":little-live/
ssh -i "$SSH_KEY" ubuntu@"$VM_IP"
```

## 3. 在 Ubuntu 啟動平台

在上一步登入的 **Ubuntu 終端機** 執行。全新的 Ubuntu 24.04 可使用系統套件安裝 Docker。已有 Docker Engine 與 Compose v2 的 VM 可直接從 `cd` 那行開始。

```sh
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2
sudo systemctl enable --now docker

cd ~/little-live
echo 'SITE_DOMAIN=live.example.com' > .env
sudo docker compose up -d --build
sudo docker compose ps
```

先把 `live.example.com` 換成你的網域，只填主機名稱。首次建置會下載 Node.js、FFmpeg 和 MediaMTX；Caddy 會為該網域申請並續期 HTTPS 憑證。兩個服務都設定為主機重開後自動啟動。SQLite 使用 Docker 命名磁碟區保存，日後更新時沿用同一個專案目錄。

## 同時啟用 RTMP 和加密的 RTMPS

先以基本 Compose 啟動並確認 HTTPS 可用。在 OCI 加入 TCP 1936 入站規則，來源填主播的公網 IPv4 加 /32。保留原有 TCP 1935 規則。

在 Ubuntu 專案根目錄執行以下指令，讓 MediaMTX 能讀取 Caddy 簽發的本站憑證。將下列 COMPOSE_FILE 設定加入 .env 一次；若已有同名設定，請更新該行。

```sh
sudo sh deploy/sync-rtmps-cert.sh
echo 'COMPOSE_FILE=compose.yaml:deploy/compose.rtmps.yaml' >> .env
sudo docker compose config -q
# 重建會中斷推流，請先停播。
sudo docker compose up -d --build studio
```

在 OBS 設定中選一個伺服器，複製同一協定下的網址及金鑰。兩把金鑰可獨立重設，升級前的舊金鑰保留給 RTMP。建議使用 `rtmps://live.example.com:1936/live`，舊設備可以使用 `rtmp://live.example.com:1935/live`。觀眾仍使用 HTTPS。Caddy 續期後須重新執行同步指令，在停播時執行 `sudo docker compose restart studio` 載入新憑證。憑證副本位於 VM 的 `/etc/little-live/tls`。

## 4. 面試前從外網驗收

1. 手機關掉 Wi-Fi，開 `https://你的網域/`。按「試播 60 秒」，等到色卡開始移動，開啟音量確認測試音。
2. 在同一網域的 `/api-docs/` 展開 `GET /api/rooms` 並執行，確認可以讀到房間。登入後，在兩個裝置開同一間房測試留言。
3. 在雲端直播間打開「OBS 推流設定」。在 OBS 的「設定 → 串流」選「自訂」，將頁面顯示的伺服器和完整串流金鑰分別貼入。雙協定部署預設顯示 RTMPS。
4. 在 OBS 選 H.264、AAC，關鍵影格間隔可先設為 1 秒。按「開始串流」，用手機開同一間房的 HTTPS 網址確認畫面和聲音。

## 更新與排查

更新時，從 Mac 重跑第 2 步的 rsync，再於 VM 的 `~/little-live` 執行 `sudo docker compose up -d --build`。更新若重建服務，正在進行的推流會中斷，請在停播後執行。SQLite 和憑證存在命名磁碟區；`docker compose down -v` 會刪除這些資料。

| 現象 | 檢查方式 |
| --- | --- |
| 連首頁或申請憑證失敗 | 核對 DNS、公用 IP、80/443 入站規則，以及這兩個主機埠是否被其他服務占用。在 VM 執行 `sudo docker compose logs --tail=60 caddy`。 |
| 首頁可開、直播沒畫面 | 先測內建色卡，再執行 `sudo docker compose logs --tail=60 studio`。公開播放清單的網址應為同網域的 `https://你的網域/live/房間ID/index.m3u8`。 |
| 試播成功、OBS 無法連線 | 從 OBS 電腦執行 `nc -vz live.example.com 1935`，確認 OCI 入站規則允許這台電腦的公網 IP 連 TCP 1935，並重新從雲端房間複製 OBS 金鑰。 |
