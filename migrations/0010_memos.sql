-- 追記したメモの ID。応答だけ失われて送り直されたメモを、二重に入れないために残す
CREATE TABLE memos (
  id TEXT PRIMARY KEY
) WITHOUT ROWID;
