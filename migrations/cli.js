// 單獨部署或檢查版本時使用；不啟動直播，也不執行 db.js 的啟動清理。
import { openDatabase } from './index.js';

const [direction = 'up', ...flags] = process.argv.slice(2);
const allowDropAll = flags.length === 1 && flags[0] === '--allow-drop-all';
if (
  !['up', 'down'].includes(direction) ||
  (flags.length && !(direction === 'down' && allowDropAll))
) {
  console.error('用法：node migrations/cli.js up | down [--allow-drop-all]');
  process.exit(1);
}

const db = await openDatabase({ direction, allowDropAll });
try {
  console.log('資料庫已就緒，版本 v' + db.prepare('PRAGMA user_version').get().user_version);
} finally {
  db.close();
}
