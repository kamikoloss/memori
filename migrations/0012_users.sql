-- 使える人。ログインは Cloudflare Access に任せ、ここにはその人の ID と役割を持つ。
-- ID は変わらないので、プロジェクトなどの持ち主はメールアドレスではなく ID で表す
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  -- Access のトークンに入っているメールアドレス(小文字)
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  -- 0 は外した人。プロジェクトを残しておくため、行は消さない
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL
);

-- すでにプロジェクトがある人を移す。最初にプロジェクトを作った人を管理者にする。
-- projects.user_id はメールアドレスのまま残す。この後のデプロイに失敗しても、前の Worker がそのまま使える
INSERT INTO users (id, email, role, created_at)
  SELECT lower(hex(randomblob(16))), user_id,
    CASE row_number() OVER (ORDER BY created_at, user_id) WHEN 1 THEN 'admin' ELSE 'member' END,
    created_at
  FROM (SELECT user_id, min(created_at) AS created_at FROM projects GROUP BY user_id);
