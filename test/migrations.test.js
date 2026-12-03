import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../migrations/index.js';

const initialFile = new URL('../migrations/001_initial.sql', import.meta.url);
function testDatabase(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return db;
}

test('空庫升到 v2；再次執行會保留既有房間', (t) => {
  const db = testDatabase(t);
  assert.equal(migrate(db), 2);
  db.exec("INSERT INTO rooms(id,title,owner,stream_key) VALUES ('room1', '測試', NULL, 'test-key')");
  assert.equal(migrate(db), 2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM rooms').get().n, 1);
});

test('原版 v0 資料庫接管後保留留言及金鑰', (t) => {
  const db = testDatabase(t);
  db.exec(readFileSync(initialFile, 'utf8'));
  db.exec(`INSERT INTO rooms(id,title,owner,stream_key) VALUES ('room1', '測試', NULL, 'test-key');
    INSERT INTO messages(room,body,sent) VALUES ('room1','舊留言',1);`);
  assert.equal(migrate(db), 2);
  assert.equal(db.prepare('SELECT stream_key FROM rooms').get().stream_key, 'test-key');
  assert.match(db.prepare('SELECT rtmps_key FROM rooms').get().rtmps_key, /^[0-9a-f]{48}$/);
  assert.equal(db.prepare('SELECT body FROM messages').get().body, '舊留言');
});

test('遇到缺索引的 v0 或未知新版時停止', (t) => {
  const db = testDatabase(t);
  db.exec(readFileSync(initialFile, 'utf8'));
  db.exec('DROP INDEX messages_by_room');
  assert.throws(() => migrate(db), /結構不符/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  db.exec('PRAGMA user_version = 9');
  assert.throws(() => migrate(db), /超出/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 9);
});

test('一個版本執行到一半失敗會回滾，修復後可重試', (t) => {
  const db = testDatabase(t);
  const dir = mkdtempSync(join(tmpdir(), 'studio-migrations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'down'));
  copyFileSync(initialFile, join(dir, '001_initial.sql'));
  copyFileSync(
    new URL('../migrations/down/001_initial.sql', import.meta.url),
    join(dir, 'down', '001_initial.sql'),
  );
  const nextFile = join(dir, '002_room_description.sql');
  const addColumn = 'ALTER TABLE rooms ADD COLUMN description TEXT;';
  writeFileSync(nextFile, addColumn + ' INSERT INTO missing_table VALUES (1);');
  assert.throws(() => migrate(db, dir), /同名/);
  const downFile = join(dir, 'down', '002_room_description.sql');
  const dropColumn = 'ALTER TABLE rooms DROP COLUMN description;';
  writeFileSync(downFile, dropColumn);
  assert.throws(() => migrate(db, dir), /missing_table/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM pragma_table_info('rooms') WHERE name='description'")
      .get().n,
    0,
  );
  writeFileSync(nextFile, addColumn);
  assert.equal(migrate(db, dir), 2);
  assert.equal(migrate(db, dir), 2);
  db.exec("INSERT INTO rooms(id,title,stream_key) VALUES ('one','房間','key')");
  const back = () => migrate(db, dir, { direction: 'down' });
  writeFileSync(downFile, dropColumn + ' INSERT INTO missing_table VALUES (1);');
  assert.throws(back, /missing_table/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.equal(db.prepare('SELECT description FROM rooms').get().description, null);
  writeFileSync(downFile, dropColumn);
  assert.equal(back(), 1);
  assert.equal(db.prepare('SELECT title FROM rooms').get().title, '房間');
  assert.equal(migrate(db, dir), 2);
});

test('多個 CLI 同時建立同一份空庫只會套用一次 v1', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-concurrent-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../migrations/cli.js', import.meta.url));
  const run = promisify(execFile);
  await Promise.all(
    Array.from({ length: 4 }, () =>
      run(process.execPath, [cli], { env: { ...process.env, DATA_DIR: dir } }),
    ),
  );
  const db = new DatabaseSync(join(dir, 'studio.sqlite'));
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM rooms').get().n, 0);
  } finally {
    db.close();
  }
});

test('初版僅在明確允許時刪表，退到 v0 後可重新升級', (t) => {
  const db = testDatabase(t);
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  db.exec(`INSERT INTO users VALUES (1,'demo','salt','hash');
    INSERT INTO sessions VALUES ('token',1,100);
    INSERT INTO rooms(id,title,owner,stream_key) VALUES ('r','房間',1,'key');
    INSERT INTO broadcasts VALUES (1,'r','start',NULL);
    INSERT INTO messages VALUES (1,'r',1,1,'留言',1);`);
  assert.equal(migrate(db, undefined, { direction: 'down' }), 1);
  assert.throws(() => migrate(db, undefined, { direction: 'down' }), /allow-drop-all/);
  assert.equal(db.prepare('SELECT body FROM messages').get().body, '留言');
  assert.equal(migrate(db, undefined, { direction: 'down', allowDropAll: true }), 0);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").get().n,
    0,
  );
  assert.equal(migrate(db, undefined, { direction: 'down' }), 0);
  assert.equal(migrate(db), 2);
});
