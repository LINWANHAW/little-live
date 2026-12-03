# Little Live

在自己的電腦上開一間直播間。觀眾能看直播，登入後也能一起聊天。先用內建色卡試播，再換成自己的螢幕或攝影機。

要讓面試官從外網觀看，請依 [Ubuntu 雲端部署指南](deploy/README.md) 建立 HTTPS 網址，並用 OBS 或雲端試播驗收。

## 第一次試播

1. 在這台 Mac 的專案資料夾，雙擊 **啟動直播.command**。保留開啟的終端機視窗。如果服務已在執行中，直接進下一步。
2. 在瀏覽器開啟 [本機觀看頁](http://127.0.0.1:3000)，按 **試播 60 秒**。等幾秒就會看到移動的彩色色卡。播放器預設靜音，打開音量就能聽見測試音。
3. 打開第二個瀏覽器視窗進同一個房間，可看到同一場直播。在其中一個視窗註冊暱稱、登入並留言，另一個視窗會收到訊息。
4. 一分鐘後推流會停止，頁面回到等待開播。若要關閉整個平台，在啟動服務的終端機按 **Control + C**。

### 換一台電腦時

需要 Node.js 24、MediaMTX，以及供試播使用的 FFmpeg。這台 Mac 已備妥這些工具。換環境時，先安裝 Node.js 24。如果使用 nvm，在專案資料夾執行 `nvm install` 和 `nvm use`。macOS 可用 `brew install mediamtx ffmpeg` 安裝影音工具，也可從 [MediaMTX 官方發行頁](https://github.com/bluenviron/mediamtx/releases/tag/v1.21.4) 下載本版測過的 v1.21.4，解壓後把 mediamtx 可執行檔放到專案的 .bin 目錄。

在專案資料夾執行以下指令。第一行安裝網頁需要的套件，第二行一起啟動網頁與影音服務。

```sh
npm ci
npm start
```

## 資料庫 migration

啟動服務會自動升到最新版；也可以在專案目錄用 Node.js 24 單獨執行。預設使用 `data/studio.sqlite`，可透過 `DATA_DIR` 指定另一個資料目錄。

| 指令 | 行為 |
| --- | --- |
| `npm run db:up` 或 `npm run db:migrate` | 依序套用待執行版本。全新資料庫執行建表 SQL；原版資料庫的表與索引符合 v1 時，沿用現有資料。 |
| `npm run db:down` | 只退一版，例如 v2 → v1。在 v0 執行會維持原狀。 |
| `npm run db:down -- --allow-drop-all` | 允許從 v1 退到 v0。這會刪除五張表和所有帳號、金鑰與聊天紀錄。 |

要練習 v1 → v0 → v1，可在終端機開一個獨立的暫存庫：

```sh
demo_db=$(mktemp -d)
DATA_DIR="$demo_db" npm run db:up
DATA_DIR="$demo_db" npm run db:down -- --allow-drop-all
DATA_DIR="$demo_db" npm run db:up
```

新增版本時，升級 SQL 放在 `migrations/002_名稱.sql`，反向 SQL 放在 `migrations/down/002_名稱.sql`。兩個方向都由執行器把結構變更與 `user_version` 一起提交，失敗會回滾。已發布的 SQL 保持原樣。

要回退正式服務，先停播、停止應用並用 SQLite 的 `.backup` 備份，再用含有該版 down 檔的程式執行降版，最後啟動對應的舊版程式。重新啟動新版會再次升級；升級建回已刪除的欄位或表時，舊資料須從備份復原。

## Swagger API 文件

服務啟動後，開啟 [互動式 API 文件](http://127.0.0.1:3000/api-docs/)。在手機或雲端展示時，在觀看頁的網址後加上 `/api-docs/`。文件和 API 共用登入狀態，可以直接按 **Try it out → Execute** 查詢或操作目前的服務。

面試時可先試 `GET /api/rooms` 列出房間，再執行 `POST /api/account/login` 登入，接著用 `GET /api/me` 確認身分。`POST /api/rooms` 可建立新房間，回傳的 id 可用於查詢該房間的 OBS 推流設定。

路由、欄位與回應範例集中在 [OpenAPI 規格](public/api-docs/openapi.yaml)。修改 Express API 時也請更新這份文件。

## 用 OBS 開自己的直播

1. 在觀看頁按「建立直播間」。首次使用可先註冊，輸入房名後就會進入自己的房間。
2. 按「OBS 推流設定」。在**同一台電腦**打開 OBS，進入「設定 → 串流」，服務選「自訂」，從網頁複製**伺服器**及**整段串流金鑰**到相對應的欄位。金鑰讓媒體服務知道誰有權在這個房間開播，只交給主播。
3. 在 OBS 新增「顯示器擷取」或「視訊擷取裝置」，選好麥克風。影像編碼選 H.264，音訊選 AAC。第一次可用 720p、30 FPS，關鍵影格間隔設 2 秒。
4. 按「開始串流」，觀看頁會自動切換成直播。按「停止串流」後，房間會回到等待開播。下次沿用同一個房間即可。
5. 房間的觀看網址可以給觀眾。若觀眾在另一台裝置，先依下一節設定。主播可在推流設定中重設金鑰，新金鑰於下次連線時生效。

## 用同一個 Wi-Fi 的手機觀看

雙擊 **啟動直播.command** 會開放區域網路觀看，並在終端機列出手機網址。手機連上與 Mac 相同的 Wi-Fi，打開該網址，從上方選單進入直播間。

如果從終端機手動啟動，請使用以下指令。

```sh
HOST=0.0.0.0 npm start
```

例如 Mac 的區網位址為 `192.168.0.10` 時，手機開啟 `http://192.168.0.10:3000`。手機要能連到電腦的 TCP 3000（網頁）和 8888（影音）。OBS 仍在 Mac 本機推流。此設定使用 HTTP 和本機 RTMP，適合可信任的區域網路。

## 跟著一段影音讀程式

假設你在鏡頭前揮手，畫面會經過以下三步。

| 步驟 | 發生什麼事 | 對應程式 |
| --- | --- | --- |
| 1. 主播推流 | OBS 把影像和聲音壓縮，透過 RTMP 持續送進 MediaMTX。試播按鈕會用 FFmpeg 產生色卡，走同一條路。 | [media.js](media.js) 的 startDemo |
| 2. 媒體服務切片 | MediaMTX 將連續的影音包成短片段，並更新一份副檔名為 .m3u8 的清單。這種透過 HTTP 提供清單和片段的方式叫 HLS。 | [mediamtx.yml](mediamtx.yml) 的 HLS 設定 |
| 3. 觀眾播放 | 瀏覽器先讀清單，再下載片段依序播放。等片段產生與緩衝需要時間，所以直播畫面會比現場慢幾秒。 | [public/app.js](public/app.js) 的 play |

留言走另一條路。按「送出」時，Socket.IO 把文字傳給 Node.js，伺服器先存入 SQLite，再送給同一間房裡的人。每則留言都有編號，斷線重連後，網頁會告訴伺服器最後讀到哪一則。初次進房顯示最近 50 則留言，畫面最多保留 100 則。

| 想了解什麼 | 從這裡開始 |
| --- | --- |
| 觀看頁、播放器和聊天室放在哪裡？ | [public/index.html](public/index.html) |
| 如何註冊、開房、驗證金鑰、廣播留言？ | [server.js](server.js) 的 Express 路由與 Socket.IO 事件 |
| 網頁怎麼知道已經開播或停播？ | [media.js](media.js) 的 refresh 每秒查詢實際影音狀態，變動時通知房間觀眾 |
| 關掉後資料還在嗎？ | [db.js](db.js) 建立 data/studio.sqlite，保存帳號、房間、開播紀錄、留言；第一版只提供即時播放 |

## 常見狀況

- **啟動時找不到 node:sqlite**。執行 `node -v` 確認版本。使用 nvm 時在專案目錄執行 `nvm use`，再啟動。
- **顯示連接埠已被使用**。先開啟本機觀看頁，確認平台是否已執行。平台需要 3000、1935、8888、9997 四個連接埠；若其他程式正在使用，先停止衝突的服務。
- **試播有畫面、OBS 卻無法開播**。確認自訂伺服器與金鑰分別填在正確欄位，金鑰包含房間 ID 和後面的查詢字串。如果重設過金鑰，請重新複製。
- **看到「直播中」但手機一直載入**。先在電腦測試，再確認手機可連到電腦的 8888 埠、OBS 使用 H.264 和 AAC，並稍候數秒讓播放器累積片段。

串流設定可對照 [MediaMTX 的 OBS 說明](https://mediamtx.org/docs/publish/obs-studio) 與 [推流授權說明](https://mediamtx.org/docs/features/authentication)。
