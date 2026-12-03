import { randomBytes } from 'node:crypto';

import { openDatabase } from './migrations/index.js';

// 在建立預設房間之前，先確認資料庫已升到這份程式支援的版本。
export const db = await openDatabase();
export const secret = () => randomBytes(24).toString('hex');
// demo 是共用的練習房。其他房間只有自己的主播能取得推流金鑰。
db.prepare(
  "INSERT OR IGNORE INTO rooms(id, title, owner, stream_key, rtmps_key) VALUES ('demo', '測試放映室', NULL, ?, ?)",
).run(secret(), secret());
db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
db.prepare('UPDATE broadcasts SET ended = ? WHERE ended IS NULL').run(new Date().toISOString());

export function sessionUser(cookie = '') {
  const token = cookie.match(/(?:^|;\s*)studio_session=([a-f0-9]{48})(?:;|$)/)?.[1];
  if (!token) return null;
  return db
    .prepare(
      `SELECT users.id, users.name FROM sessions JOIN users ON users.id = user_id
    WHERE token = ? AND expires > ?`,
    )
    .get(token, Date.now());
}
