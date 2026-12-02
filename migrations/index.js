// 每個 SQL 檔是一個結構版本。SQLite 自己把目前版本存在資料庫的 user_version。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// 舊版沒有版本號。用 001 產生一份空白參照庫，比對表、索引及其定義，
// 避免把少了欄位或約束的舊庫誤標為第 1 版。比較過程只讀取結構。
function schemaDefinitions(db) {
  return db
    .prepare(
      `
    SELECT type, name, sql FROM sqlite_schema
    WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name
  `,
    )
    .all()
    .map(({ type, name, sql }) => [type, name, sql.trim().replace(/\s+/g, ' ')]);
}

function adoptLegacyDatabase(definitions, initialSql) {
  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(initialSql);
    if (JSON.stringify(definitions) !== JSON.stringify(schemaDefinitions(reference))) {
      throw new Error('現有資料庫與第 1 版結構不符，請核對資料庫備份及建表 SQL。');
    }
  } finally {
    reference.close();
  }
}

export function migrate(
  db,
  directory = import.meta.dirname,
  { direction = 'up', allowDropAll = false } = {},
) {
  if (direction !== 'up' && direction !== 'down') throw new Error('方向必須是 up 或 down。');
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  if (!files.length) throw new Error('找不到 migration SQL 檔案。');
  for (const [index, file] of files.entries()) {
    const prefix = String(index + 1).padStart(3, '0') + '_';
    if (!file.startsWith(prefix))
      throw new Error('Migration 檔名編號應連續，預期 ' + prefix + '，找到 ' + file);
  }

  // 根目錄是既有的升級 SQL；down/ 保存每一版同名的反向 SQL。
  const downFiles = readdirSync(join(directory, 'down'))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  if (files.length !== downFiles.length || files.some((name, index) => name !== downFiles[index])) {
    throw new Error('每個升級 SQL 都需要在 down/ 有同名的降版 SQL。');
  }
  const down = direction === 'down';

  for (;;) {
    // 取得寫入鎖後才讀版本，兩個程序同時啟動也只會執行各版本一次。
    db.exec('BEGIN IMMEDIATE');
    try {
      const { user_version: current } = db.prepare('PRAGMA user_version').get();
      if (current < 0 || current > files.length) {
        throw new Error(
          '資料庫版本 ' + current + ' 超出本程式支援範圍（0–' + files.length + '）。',
        );
      }
      if (current === (down ? 0 : files.length)) {
        db.exec('COMMIT');
        return current;
      }

      const next = down ? current - 1 : current + 1;
      if (down) {
        if (current === 1 && !allowDropAll) {
          throw new Error(
            'v1 降至 v0 會刪除五張表及其資料。確認要清空時，請加上 --allow-drop-all。',
          );
        }
        db.exec(readFileSync(join(directory, 'down', files[current - 1]), 'utf8'));
      } else {
        const sql = readFileSync(join(directory, files[current]), 'utf8');
        const legacy = current === 0 ? schemaDefinitions(db) : [];
        if (legacy.length) adoptLegacyDatabase(legacy, sql);
        else db.exec(sql);
      }

      // 結構變更和版本一起提交；任何一步失敗都回到該版本開始前的狀態。
      db.exec('PRAGMA user_version = ' + next);
      db.exec('COMMIT');
      if (down) return next; // 每次只退一版，讓使用者決定要退到哪裡。
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
}

// 第一次切換 WAL 需獨占鎖，SQLite 有時會直接回傳 SQLITE_BUSY。
// 只重試這個可恢復的錯誤，其他檔案或權限問題仍直接回報。
async function enableWal(db) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      if (error.errcode !== 5 || Date.now() >= deadline) throw error;
      await delay(50);
    }
  }
}

export async function openDatabase(options) {
  const folder = process.env.DATA_DIR || 'data';
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, 'studio.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    await enableWal(db);
    migrate(db, import.meta.dirname, options);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
