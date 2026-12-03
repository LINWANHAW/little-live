-- 升級時保留原本 RTMP 金鑰，每個現有房間另外取得一把 RTMPS 金鑰。
ALTER TABLE rooms ADD COLUMN rtmps_key TEXT;
UPDATE rooms SET rtmps_key = lower(hex(randomblob(24)));
