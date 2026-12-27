-- Only installed on the ephemeral DB. Keep the original destination even when new checkout is paused.
CREATE TABLE IF NOT EXISTS fixed_wallets(
 id TEXT PRIMARY KEY,network TEXT NOT NULL CHECK(network IN ('bsc','solana')),version INTEGER NOT NULL,
 address TEXT NOT NULL,target TEXT NOT NULL,enabled INTEGER NOT NULL,created INTEGER NOT NULL,
 UNIQUE(network,version),UNIQUE(network,target)
);
CREATE TABLE IF NOT EXISTS fixed_switches(
 network TEXT PRIMARY KEY,version INTEGER NOT NULL,enabled INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fixed_deposits(
 id TEXT PRIMARY KEY,network TEXT NOT NULL,wallet_id TEXT NOT NULL REFERENCES fixed_wallets,
 tx TEXT NOT NULL,idx INTEGER NOT NULL,amount TEXT NOT NULL,observed INTEGER NOT NULL,payer TEXT,created INTEGER NOT NULL,
 UNIQUE(network,tx,idx)
);
CREATE TABLE IF NOT EXISTS fixed_matches(
 deposit_id TEXT PRIMARY KEY REFERENCES fixed_deposits,order_id TEXT NOT NULL UNIQUE REFERENCES orders,
 kind TEXT NOT NULL,created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fixed_evidence(
 id TEXT PRIMARY KEY,deposit_id TEXT NOT NULL REFERENCES fixed_deposits,
 order_id TEXT NOT NULL REFERENCES orders,kind TEXT NOT NULL CHECK(kind IN ('wallet','withdrawal','discrepancy')),
 created INTEGER NOT NULL, UNIQUE(deposit_id,order_id,kind)
);
CREATE TABLE IF NOT EXISTS fixed_queries(
 order_id TEXT PRIMARY KEY REFERENCES orders,tx_hash TEXT NOT NULL,created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fixed_challenges(
 id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders,user_id TEXT NOT NULL REFERENCES users,
 domain TEXT NOT NULL,payer TEXT NOT NULL,issued INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER,
 signed_for TEXT NOT NULL, UNIQUE(signed_for)
);
CREATE INDEX IF NOT EXISTS deposits_queue ON fixed_deposits(network,created);
CREATE INDEX IF NOT EXISTS evidence_order ON fixed_evidence(order_id);
CREATE INDEX IF NOT EXISTS challenge_order ON fixed_challenges(order_id);


CREATE TABLE IF NOT EXISTS fixed_review_votes(
    deposit_id TEXT NOT NULL,order_id TEXT NOT NULL,evidence_id TEXT NOT NULL,actor TEXT NOT NULL,
    stage TEXT NOT NULL CHECK(stage IN ('first','matched')),at INTEGER NOT NULL,stamp TEXT NOT NULL,
    PRIMARY KEY(deposit_id,actor),UNIQUE(deposit_id,stage),UNIQUE(order_id,stage),UNIQUE(evidence_id,stage)
  );

-- Evidence contradictions suspend this network, including retry and financial approval.
-- An outage must not clear an earlier contradiction.
CREATE TABLE IF NOT EXISTS fixed_holds(
 wallet_id TEXT PRIMARY KEY REFERENCES fixed_wallets,network TEXT NOT NULL,
 tx TEXT,idx INTEGER,at INTEGER NOT NULL
);
