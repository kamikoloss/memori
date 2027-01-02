-- プロジェクトの持ち主を、メールアドレスから users.id に書き換える。
-- 前の Worker はどちらも読めるので、この後のデプロイに失敗しても、そのまま使える
UPDATE projects SET user_id = (SELECT id FROM users WHERE email = projects.user_id)
  WHERE user_id IN (SELECT email FROM users);
