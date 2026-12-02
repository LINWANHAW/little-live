// 讀這個檔案可以沿著「推流 → 判斷是否開播 → 通知觀眾」走一次。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { db } from './db.js';

export const live = new Map(); // 房間 → 這次直播的編號與來源，用來辨認主播重新連線。
let media,
  demo,
  timer,
  closing = false;

export function startMedia(io, port, host, onFailure) {
  const binary =
    process.env.MEDIAMTX_BIN || (existsSync('.bin/mediamtx') ? './.bin/mediamtx' : 'mediamtx');
  media = spawn(binary, ['mediamtx.yml'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      MTX_AUTHHTTPADDRESS: 'http://127.0.0.1:' + port + '/internal/media-auth',
      MTX_HLSADDRESS: host + ':8888',
    },
  });
  media.on('error', () => onFailure('找不到 MediaMTX，請依 README 安裝。'));
  media.on('exit', () => {
    if (!closing) onFailure('MediaMTX 已停止，請檢查上方錯誤與連接埠。');
  });

  // 主播按下開播後，必須真的送來影音才算上線。每秒查看一次媒體服務。
  // 序列輪詢可避免上一次查詢太慢，讓舊狀態蓋過新狀態。
  async function refresh() {
    try {
      const response = await fetch('http://127.0.0.1:9997/v3/paths/list?itemsPerPage=10000', {
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) throw new Error('media unavailable');
      const { items } = await response.json();
      const online = new Map(
        items.filter((p) => p.online).map((p) => [p.name.slice(5), p.onlineTime]),
      );
      const now = new Date().toISOString();
      for (const [room, last] of live) {
        if (online.get(room) === last.start) continue;
        db.prepare('UPDATE broadcasts SET ended = ? WHERE id = ?').run(now, last.id);
        live.delete(room);
        io.to(room).emit('status', { live: false });
      }
      for (const [room, start] of online) {
        if (live.has(room)) continue;
        const row = db
          .prepare('INSERT INTO broadcasts(room, started) VALUES (?, ?)')
          .run(room, start);
        live.set(room, { start, id: Number(row.lastInsertRowid) });
        io.to(room).emit('status', { live: true, broadcast: Number(row.lastInsertRowid) });
      }
    } catch (error) {
      // 啟動時控制介面可能尚未就緒，下一輪會重試。
      if (error.code?.startsWith('ERR_SQLITE')) console.error(error.message);
    } finally {
      if (!closing) timer = setTimeout(refresh, 1000);
    }
  }
  refresh();
}

// FFmpeg 模擬 OBS：在本機產生動態色卡與小聲測試音，不需要攝影機。
export async function startDemo() {
  if (live.has('demo')) return;
  if (demo) return demoReady();
  const key = db.prepare("SELECT stream_key FROM rooms WHERE id = 'demo'").get().stream_key;
  demo = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-re',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440',
      '-t',
      '60',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-g',
      '24',
      '-c:a',
      'aac',
      '-af',
      'volume=0.12',
      '-f',
      'flv',
      'rtmp://127.0.0.1:1935/live/demo?key=' + key,
    ],
    { stdio: 'ignore' },
  );
  await new Promise((resolve, reject) => {
    demo.once('spawn', resolve);
    demo.once('error', () => {
      demo = null;
      reject(new Error('試播需要 FFmpeg，請依 README 安裝。'));
    });
    demo.once('exit', () => {
      demo = null;
    });
  });
  await demoReady();
}

async function demoReady() {
  for (let i = 0; i < 20; i++) {
    if (live.has('demo')) return;
    if (!demo) break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error('試播未收到影音，請確認 FFmpeg 包含 libx264 與 AAC 編碼器，再試一次。');
}

export function stopMedia() {
  closing = true;
  clearTimeout(timer);
  demo?.kill();
  media?.kill();
}
