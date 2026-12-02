-- 回到 v0 會移除所有應用資料。先移除引用其他表的子表；
-- 刪除 messages 時，SQLite 會一併移除 messages_by_room 索引。
DROP TABLE messages;
DROP TABLE broadcasts;
DROP TABLE rooms;
DROP TABLE sessions;
DROP TABLE users;
