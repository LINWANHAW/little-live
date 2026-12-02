-- 第 1 版沿用小放送原有的五張資料表與聊天室索引。
CREATE TABLE users (
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER NOT NULL
);
CREATE TABLE rooms (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, owner INTEGER REFERENCES users(id), stream_key TEXT NOT NULL
);
CREATE TABLE broadcasts (
  id INTEGER PRIMARY KEY, room TEXT REFERENCES rooms(id), started TEXT NOT NULL, ended TEXT
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, room TEXT REFERENCES rooms(id), user_id INTEGER REFERENCES users(id),
  broadcast INTEGER REFERENCES broadcasts(id), body TEXT NOT NULL, sent INTEGER NOT NULL
);
CREATE INDEX messages_by_room ON messages(room, id);
