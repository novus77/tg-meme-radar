CREATE TABLE IF NOT EXISTS oidc_flows (
 state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, nonce TEXT NOT NULL,
 verifier TEXT NOT NULL, destination TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS extension_tickets (
 digest TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
 challenge TEXT NOT NULL, origin TEXT NOT NULL, expires_at INTEGER NOT NULL
);
