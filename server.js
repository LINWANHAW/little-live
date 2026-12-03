// 入口。Express 處理「做一次就結束」的請求，如登入、查房間。
// Socket.IO 則保持連線，讓伺服器能主動告訴瀏覽器「有人留言了」。
import express from 'express';
import { createServer } from 'node:http';
import { randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Server } from 'socket.io';
import { db, secret, sessionUser } from './db.js';
import { live, startDemo, startMedia, stopMedia } from './media.js';

const hashPassword = promisify(scrypt);
const app = express();
const http = createServer(app);
const io = new Server(http, { maxHttpBufferSize: 8192 });
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
app.use(express.json({ limit: '8kb' }));
app.use(express.static('public'));
app.get('/vendor/hls.js', (_req, res) =>
  res.sendFile('node_modules/hls.js/dist/hls.min.js', { root: '.' }),
);

// MediaMTX 每次收到推流都會來詢問。播放網址是公開的，推流則要帶對金鑰。
app.post('/internal/media-auth', async (req, res) => {
  const { action, path, protocol, query, id: connection } = req.body || {};
  const id = /^live\/([a-z0-9-]+)$/.exec(path)?.[1];
  const room = id && db.prepare('SELECT stream_key, rtmps_key FROM rooms WHERE id = ?').get(id);
  if (!room) return res.sendStatus(403);
  if (action === 'read' && protocol === 'hls') return res.sendStatus(200);
  if (action !== 'publish' || protocol !== 'rtmp' || !/^[a-f0-9-]{36}$/.test(connection))
    return res.sendStatus(403);

  const key = new URLSearchParams(query).get('key');
  if (!key || (key !== room.stream_key && key !== room.rtmps_key)) return res.sendStatus(403);
  // MediaMTX 對兩種推流都回報 rtmp，依連線 ID 向對應入口確認實際協定。
  const listener = key === room.stream_key ? 'rtmp' : 'rtmps';
  try {
    const result = await fetch('http://127.0.0.1:9997/v3/' + listener + '/conns/get/' + connection, {
      signal: AbortSignal.timeout(2000),
    });
    const active = result.ok && (await result.json()).id === connection;
    res.sendStatus(active ? 200 : 403);
  } catch {
    res.sendStatus(503);
  }
});

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'POST' && !req.is('application/json')) return res.sendStatus(415);
  req.user = sessionUser(req.headers.cookie);
  next();
});
app.get('/api/me', (req, res) => res.json(req.user || null));

app.post('/api/account/:action', async (req, res) => {
  const { action } = req.params;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const password = req.body?.password;
  if (!['register', 'login'].includes(action)) return res.sendStatus(404);
  if (
    !name ||
    name.length > 24 ||
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 128
  ) {
    return res.status(400).json({ error: '暱稱限 1–24 字，密碼限 8–128 字。' });
  }
  let user = db.prepare('SELECT * FROM users WHERE name = ?').get(name);
  if (action === 'register') {
    // 每人使用獨立的隨機鹽值，資料庫只保存密碼運算結果。
    const salt = secret();
    const hash = (await hashPassword(password, salt, 64)).toString('hex');
    const row = db
      .prepare('INSERT OR IGNORE INTO users(name, salt, hash) VALUES (?, ?, ?)')
      .run(name, salt, hash);
    if (!row.changes) return res.status(409).json({ error: '這個暱稱已有人使用。' });
    user = { id: Number(row.lastInsertRowid), name };
  } else {
    if (
      !user ||
      !timingSafeEqual(await hashPassword(password, user.salt, 64), Buffer.from(user.hash, 'hex'))
    ) {
      return res.status(401).json({ error: '暱稱或密碼有誤。' });
    }
  }
  const token = secret();
  const duration = 7 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions(token, user_id, expires) VALUES (?, ?, ?)').run(token, user.id, Date.now() + duration);
  res.cookie('studio_session', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: duration,
  });
  res.json({ id: user.id, name: user.name });
});
app.post('/api/logout', (req, res) => {
  const token = req.headers.cookie?.match(/(?:^|;\s*)studio_session=([a-f0-9]{48})(?:;|$)/)?.[1];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie('studio_session').json({});
});

app.get('/api/rooms', (_req, res) => {
  const rows = db.prepare('SELECT id, title, owner FROM rooms ORDER BY rowid').all();
  res.json(rows.map((room) => ({ ...room, live: live.has(room.id) })));
});
app.post('/api/rooms', (req, res) => {
  if (!req.user) return res.status(401).json({ error: '請先登入再建立直播間。' });
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title || title.length > 50) return res.status(400).json({ error: '請輸入 1–50 字的房名。' });
  const id = randomUUID();
  db.prepare('INSERT INTO rooms(id, title, owner, stream_key, rtmps_key) VALUES (?, ?, ?, ?, ?)').run(id, title, req.user.id, secret(), secret());
  res.status(201).json({ id });
});
app.all('/api/rooms/:id/key', (req, res) => {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room || !req.user || room.owner !== req.user.id) return res.sendStatus(403);
  const server = process.env.OBS_SERVER || 'rtmp://127.0.0.1:1935/live';
  const preferred = server.startsWith('rtmps://') ? 'rtmps' : 'rtmp';
  if (req.method === 'POST') {
    const target = req.body?.protocol ?? preferred;
    if (!['rtmp', 'rtmps'].includes(target)) return res.status(400).json({ error: '未知的推流協定' });
    const column = target === 'rtmps' ? 'rtmps_key' : 'stream_key';
    room[column] = secret();
    db.prepare('UPDATE rooms SET ' + column + ' = ? WHERE id = ?').run(room[column], room.id);
  } else if (req.method !== 'GET') return res.sendStatus(405);
  const prefix = room.id + '?key=';
  res.json({
    server,
    key: prefix + (preferred === 'rtmps' ? room.rtmps_key : room.stream_key),
    rtmpServer: process.env.OBS_RTMP_SERVER,
    rtmpKey: prefix + room.stream_key,
  });
});
app.post('/api/demo', async (_req, res) => {
  try {
    await startDemo();
    res.json({});
  } catch (error) {
    res.status(503).json({ error: error.message });
  }
});

// 一個網頁只看一個房間。重連時傳回最後讀過的訊息 ID，才能補齊離線期間的留言。
const messageQuery =
  'SELECT m.id, u.name, m.body, m.sent FROM messages m JOIN users u ON u.id = m.user_id ';
io.on('connection', (socket) => {
  socket.on('join', (payload = {}) => {
    const room = payload?.room;
    if (typeof room !== 'string' || !db.prepare('SELECT id FROM rooms WHERE id = ?').get(room))
      return;
    if (socket.data.room) socket.leave(socket.data.room);
    socket.join(room);
    socket.data.room = room;
    socket.emit('status', { live: live.has(room), broadcast: live.get(room)?.id });
    let after = payload.after;
    if (!Number.isSafeInteger(after) || after < 0) {
      const recent = db
        .prepare(messageQuery + 'WHERE room = ? ORDER BY m.id DESC LIMIT 50')
        .all(room);
      socket.emit('messages', recent.reverse());
      return;
    }
    let batch;
    do {
      batch = db
        .prepare(messageQuery + 'WHERE room = ? AND m.id > ? ORDER BY m.id LIMIT 100')
        .all(room, after);
      if (batch.length) {
        socket.emit('messages', batch);
        after = batch.at(-1).id;
      }
    } while (batch.length === 100);
  });
  socket.on('say', (value, reply) => {
    if (typeof reply !== 'function') return;
    const user = sessionUser(socket.request.headers.cookie);
    const room = socket.data.room;
    if (!user || !room) return reply({ error: '請登入並進入直播間。' });
    const body = typeof value === 'string' ? value.trim() : '';
    if (!body || body.length > 300) return reply({ error: '每則訊息限 1–300 字。' });
    const sent = Date.now();
    // 先寫進資料庫，再廣播。同一則訊息在每個人的畫面上都有相同編號。
    const row = db
      .prepare('INSERT INTO messages(room,user_id,broadcast,body,sent) VALUES(?,?,?,?,?)')
      .run(room, user.id, live.get(room)?.id ?? null, body, sent);
    io.to(room).emit('messages', [
      { id: Number(row.lastInsertRowid), name: user.name, body, sent },
    ]);
    reply({});
  });
});

let shuttingDown = false;
function close(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopMedia();
  db.prepare('UPDATE broadcasts SET ended = ? WHERE ended IS NULL').run(new Date().toISOString());
  io.close();
  http.closeAllConnections();
  process.exitCode = code;
}
process.once('SIGINT', () => close(0));
process.once('SIGTERM', () => close(0));
http.listen(port, host, () => {
  startMedia(io, port, host, (message) => {
    console.error(message);
    close(1);
  });
  console.log('觀看頁 http://127.0.0.1:' + port);
});
