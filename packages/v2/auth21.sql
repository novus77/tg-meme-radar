CREATE TABLE IF NOT EXISTS device_codes (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users,
 target TEXT NOT NULL CHECK(target IN ('web','extension')),
 digest TEXT NOT NULL UNIQUE, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 consumed_at INTEGER, invalidated_at INTEGER, request_hash TEXT UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS device_active ON device_codes(user_id,target)
 WHERE consumed_at IS NULL AND invalidated_at IS NULL;
CREATE INDEX IF NOT EXISTS device_expiry ON device_codes(expires_at);
CREATE TRIGGER IF NOT EXISTS device_disable AFTER UPDATE OF disabled ON users WHEN NEW.disabled=1
BEGIN
 UPDATE device_codes SET invalidated_at=unixepoch()*1000
 WHERE user_id=NEW.id AND consumed_at IS NULL AND invalidated_at IS NULL;
END;
CREATE TABLE IF NOT EXISTS device_names (
 session_id TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_failures (
 source TEXT NOT NULL, device TEXT, at INTEGER NOT NULL, blocked INTEGER NOT NULL
);
