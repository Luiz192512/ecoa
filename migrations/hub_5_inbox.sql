-- Caixa de entrada: unread threads and where a conversation came from.
-- read_msg_id is the newest message the owner has seen; existing threads start as read.
ALTER TABLE leads ADD COLUMN read_msg_id INTEGER;
-- Not last_msg_id: on a fresh install this file runs before inbox.sql adds that column.
UPDATE leads SET read_msg_id = (SELECT MAX(id) FROM messages WHERE subscriber_id = leads.subscriber_id);
-- Opening a thread looks up the person's first comment.
CREATE INDEX IF NOT EXISTS comments_by_lead ON comments (subscriber_id, created_at);
