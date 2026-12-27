-- Legacy active VIPs and existing codes use the pilot VIP limit.
CREATE TABLE IF NOT EXISTS quota_plans(
 plan TEXT PRIMARY KEY, capacity INTEGER NOT NULL CHECK(capacity>=0)
);
INSERT OR IGNORE INTO quota_plans VALUES ('free',3),('vip',20);
CREATE TABLE IF NOT EXISTS monitor_state(
 user_id TEXT REFERENCES users, source_id TEXT REFERENCES sources,
 version INTEGER NOT NULL, reason TEXT, PRIMARY KEY(user_id,source_id)
);
INSERT OR IGNORE INTO monitor_state SELECT user_id,source_id,1,NULL FROM monitors;

CREATE TRIGGER IF NOT EXISTS quota_insert AFTER INSERT ON monitors BEGIN
 INSERT INTO monitor_state VALUES(NEW.user_id,NEW.source_id,2,NULL)
 ON CONFLICT(user_id,source_id) DO UPDATE SET version=version+1,reason=NULL;
END;
DROP TRIGGER IF EXISTS quota_change;
CREATE TRIGGER quota_change AFTER UPDATE ON monitors
WHEN OLD.enabled<>NEW.enabled OR OLD.subscribed<>NEW.subscribed OR OLD.since<>NEW.since BEGIN
 UPDATE monitor_state SET version=version+1,reason=CASE WHEN OLD.enabled AND NOT NEW.enabled THEN (
   SELECT CASE WHEN NOT c.bot_ok OR NOT s.enabled THEN 'SOURCE_UNAVAILABLE'
               WHEN NOT m.valid THEN 'MEMBER_REQUIRED' END
   FROM sources s JOIN chats c ON c.id=s.chat_id
   LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=NEW.user_id
   WHERE s.id=NEW.source_id AND s.visibility='private'
 ) END
 WHERE user_id=NEW.user_id AND source_id=NEW.source_id;
END;

-- Discontinuities can occur entirely between reads. Never revive an old switch.
CREATE TRIGGER IF NOT EXISTS quota_member AFTER UPDATE ON members
WHEN NOT NEW.valid OR NEW.since<>OLD.since BEGIN
 UPDATE monitors SET enabled=0 WHERE enabled AND user_id=NEW.user_id AND source_id IN
 (SELECT id FROM sources WHERE chat_id=NEW.chat_id AND visibility='private');
END;
CREATE TRIGGER IF NOT EXISTS quota_chat AFTER UPDATE ON chats
WHEN NOT NEW.bot_ok OR NEW.revoked_at IS NOT NULL OR NEW.consent_at<>OLD.consent_at BEGIN
 UPDATE monitors SET enabled=0 WHERE enabled AND source_id IN
 (SELECT id FROM sources WHERE chat_id=NEW.id AND visibility='private');
END;
CREATE TRIGGER IF NOT EXISTS quota_source AFTER UPDATE ON sources
WHEN NEW.visibility='private' AND (NOT NEW.enabled OR NEW.revoked_at IS NOT NULL) BEGIN
 UPDATE monitors SET enabled=0 WHERE enabled AND source_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS quota_account AFTER UPDATE OF disabled ON users WHEN NEW.disabled BEGIN
 UPDATE monitors SET enabled=0 WHERE enabled AND user_id=NEW.id AND source_id IN
 (SELECT id FROM sources WHERE visibility='private');
END;

-- A retry is scoped to the original proof. It is never a replacement for one.
CREATE TABLE IF NOT EXISTS monitor_retry(
 user_id TEXT REFERENCES users, source_id TEXT REFERENCES sources,
 proof INTEGER NOT NULL, stage TEXT NOT NULL, cause TEXT NOT NULL,
 attempts INTEGER NOT NULL, next_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,source_id)
);
CREATE TRIGGER IF NOT EXISTS retry_reset AFTER UPDATE OF version ON monitor_state BEGIN
 DELETE FROM monitor_retry WHERE user_id=NEW.user_id AND source_id=NEW.source_id;
END;
