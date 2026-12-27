-- Provision only from documented, pre-approved private test groups.
CREATE TABLE IF NOT EXISTS bot_permits(
 telegram_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL CHECK(length(owner_id)>0),
 consent_at INTEGER NOT NULL CHECK(consent_at>0), evidence TEXT NOT NULL CHECK(length(evidence)>0),
 revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS bot_candidates(
 telegram_id TEXT PRIMARY KEY, status TEXT NOT NULL, actor TEXT, update_id INTEGER NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_requests(
 request_id INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
 user_id TEXT NOT NULL REFERENCES users, telegram_id TEXT NOT NULL,
 mode TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, target_chat TEXT, challenge_digest TEXT,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER, selection_update INTEGER
);
CREATE INDEX IF NOT EXISTS bot_pending ON bot_requests(user_id,state);
CREATE TABLE IF NOT EXISTS bot_callbacks(id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bot_redeem(user_id TEXT PRIMARY KEY REFERENCES users, expires_at INTEGER NOT NULL, update_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bot_code_messages(chat TEXT,message_id INTEGER,expires_at INTEGER NOT NULL,PRIMARY KEY(chat,message_id));
CREATE TRIGGER IF NOT EXISTS bot_permit_stop AFTER UPDATE OF revoked_at ON bot_permits
WHEN NEW.revoked_at IS NOT NULL BEGIN
 UPDATE chats SET revoked_at=NEW.revoked_at WHERE telegram_id=NEW.telegram_id AND revoked_at IS NULL;
 UPDATE bot_requests SET state='failed',reason='SOURCE_UNAVAILABLE',challenge_digest=NULL
 WHERE target_chat=NEW.telegram_id AND state='pending_challenge';
END;

-- Re-enabling an account or service must not reactivate an earlier challenge.
CREATE TRIGGER IF NOT EXISTS bot_account_stop AFTER UPDATE OF disabled ON users
WHEN NEW.disabled BEGIN
 UPDATE bot_requests SET state='cancelled',challenge_digest=NULL
 WHERE user_id=NEW.id AND state IN ('pending','pending_challenge');
 DELETE FROM bot_redeem WHERE user_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS bot_service_stop AFTER UPDATE OF enabled ON services
WHEN NEW.id='bot' AND NOT NEW.enabled BEGIN
 UPDATE bot_requests SET state='cancelled',challenge_digest=NULL
 WHERE state IN ('pending','pending_challenge');
 DELETE FROM bot_redeem;
END;
