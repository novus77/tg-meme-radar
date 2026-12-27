INSERT OR IGNORE INTO quota_plans(plan,capacity) VALUES('plus',10);

-- Original users and codes remain readable. No row means the legacy VIP tier.
CREATE TABLE IF NOT EXISTS plan_terms(
 user_id TEXT PRIMARY KEY REFERENCES users,plan TEXT NOT NULL REFERENCES quota_plans,
 next_plan TEXT REFERENCES quota_plans,switch_at INTEGER,
 CHECK((switch_at IS NULL)=(next_plan IS NULL))
);
CREATE TABLE IF NOT EXISTS code_info(
 code_id TEXT PRIMARY KEY REFERENCES codes,batch TEXT NOT NULL,plan TEXT NOT NULL REFERENCES quota_plans,
 operator TEXT NOT NULL,created INTEGER NOT NULL,purpose TEXT NOT NULL,redeemed INTEGER
);
CREATE INDEX IF NOT EXISTS code_batch ON code_info(batch);
CREATE TABLE IF NOT EXISTS entitlements(
 seq INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users,at INTEGER NOT NULL,
 actor TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL UNIQUE,reason TEXT NOT NULL,
 prior TEXT NOT NULL,result TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_entries ON entitlements(user_id,seq);
CREATE TABLE IF NOT EXISTS orders(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users,plan TEXT NOT NULL REFERENCES quota_plans,
 channel TEXT NOT NULL,quote TEXT NOT NULL,created INTEGER NOT NULL,deadline INTEGER NOT NULL,
 status TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '',paid INTEGER,applied INTEGER,amount TEXT,
 client_key TEXT NOT NULL,UNIQUE(user_id,client_key)
);
CREATE INDEX IF NOT EXISTS my_orders ON orders(user_id,created);
CREATE TABLE IF NOT EXISTS payments(
 event TEXT PRIMARY KEY,proof TEXT UNIQUE,order_id TEXT NOT NULL REFERENCES orders,at INTEGER NOT NULL,
 outcome TEXT NOT NULL,amount TEXT,unit TEXT,reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_payments ON payments(order_id,at);
CREATE TABLE IF NOT EXISTS decisions(
 request_id TEXT PRIMARY KEY REFERENCES requests,reason TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_context(
 audit_id INTEGER PRIMARY KEY REFERENCES audit ON DELETE CASCADE,request_id TEXT,reason TEXT
);

-- Local reconciliation records contain no payloads, signatures or credentials.
CREATE TABLE IF NOT EXISTS payment_reviews(
 id TEXT PRIMARY KEY, evidence TEXT UNIQUE NOT NULL, order_id TEXT REFERENCES orders,
 channel TEXT NOT NULL, created INTEGER NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS review_votes(
 review_id TEXT REFERENCES payment_reviews, actor TEXT REFERENCES users,
 at INTEGER NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(review_id,actor)
);
CREATE TABLE IF NOT EXISTS refund_state(
 reference TEXT PRIMARY KEY, order_id TEXT REFERENCES orders, at INTEGER NOT NULL,
 status TEXT NOT NULL, amount TEXT NOT NULL,unit TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settlement_cursor(
 channel TEXT PRIMARY KEY,cursor TEXT NOT NULL,updated INTEGER NOT NULL,failures INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fulfillment_retry(
 order_id TEXT PRIMARY KEY REFERENCES orders,attempts INTEGER NOT NULL,next_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pending_orders ON orders(status,paid);


CREATE TABLE IF NOT EXISTS receipt_sources(
 event TEXT PRIMARY KEY REFERENCES payments(event), source TEXT NOT NULL
);
