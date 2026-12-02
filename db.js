// SQLite 把所有資料放進一個檔案，重新啟動後還能找回房間和聊天。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const folder = process.env.DATA_DIR || 'data';
mkdirSync(folder, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(folder, 'studio.sqlite'));
export const secret = () => randomBytes(24).toString('hex');
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, owner INTEGER REFERENCES users(id), stream_key TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS broadcasts (
    id INTEGER PRIMARY KEY, room TEXT REFERENCES rooms(id), started TEXT NOT NULL, ended TEXT
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY, room TEXT REFERENCES rooms(id), user_id INTEGER REFERENCES users(id),
    broadcast INTEGER REFERENCES broadcasts(id), body TEXT NOT NULL, sent INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_by_room ON messages(room, id);
`);
// demo 是共用的練習房。其他房間只有自己的主播能取得推流金鑰。
db.prepare("INSERT OR IGNORE INTO rooms VALUES ('demo', '測試放映室', NULL, ?)").run(secret());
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
