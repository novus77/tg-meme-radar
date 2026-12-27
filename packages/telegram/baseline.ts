import { Database } from "bun:sqlite"
import type { Stats } from "./stats"
import type { Quote } from "./ranking"
import { chainFor } from "./market"

type Event = Stats["rows"][number]["firsts"][number]
type Sample = { capturedAtMs: number; price: string; pair: string; cap: number | null }

export function baselines(bot: number, path: string) {
  const db = new Database(path, { create: true })
  db.exec(`CREATE TABLE IF NOT EXISTS market_baseline(
    bot_id INTEGER,chain TEXT,ca TEXT,group_id INTEGER,message_id INTEGER,first_at_ms INTEGER,
    captured_at_ms INTEGER,pair TEXT,price_usd TEXT,cap_usd REAL,
    PRIMARY KEY(bot_id,chain,ca,group_id,message_id,first_at_ms))`)
  const put = db.query(`INSERT INTO market_baseline VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET captured_at_ms=excluded.captured_at_ms,pair=excluded.pair,
    price_usd=excluded.price_usd,cap_usd=excluded.cap_usd
    WHERE excluded.captured_at_ms<market_baseline.captured_at_ms`)
  const get = db.query<Sample, [number, string, string, number, number, number]>(`
    SELECT captured_at_ms AS capturedAtMs,pair,price_usd AS price,cap_usd AS cap FROM market_baseline
    WHERE bot_id=? AND chain=? AND ca=? AND group_id=? AND message_id=? AND first_at_ms=?`)
  const key = (chain: string, ca: string, e: Event) =>
    [bot, chain, ca, e.group_id, e.message_id, e.sent_at * 1000] as const
  const save = db.transaction(
    (ca: string, events: Event[], start: number, sample: Sample & { chain?: string }) => {
      const chain = sample.chain ?? chainFor(ca)
      if (chain === "evm" || chain !== chainFor(ca, { ok: true, chain })) return
      for (const e of events) {
        const first = e.sent_at * 1000
        if (start < first || sample.capturedAtMs < start || sample.capturedAtMs > first + 60000) continue
        put.run(...key(chain, ca, e), sample.capturedAtMs, sample.pair, sample.price, sample.cap)
      }
    },
  )
  return {
    save,
    close: () => db.close(),
    compare(ca: string, event: Event | undefined, q: Quote, now: number) {
      if (q.curve) return { state: "curve", changePct: null }
      if (q.aggregate) return { state: "aggregate", changePct: null }
      if (q.reason === "low_liquidity" || q.reason === "price_conflict")
        return { state: "blocked", changePct: null }
      const chain = chainFor(ca, q)
      const sample =
        event && q.ok && chain !== "evm" && chain === q.chain && get.get(...key(chain, ca, event))
      if (!sample)
        return {
          state: event && now <= event.sent_at * 1000 + 60000 ? "collecting" : "missing",
          changePct: null,
        }
      if (q.stale || !q.price || (q.quoteAtMs ?? 0) < sample.capturedAtMs)
        return { ...sample, state: "stale", changePct: null }
      if (q.pair !== sample.pair) return { ...sample, state: "pool_changed", changePct: null }
      const changePct = (Number(q.price) / Number(sample.price) - 1) * 100
      return { ...sample, state: "ready", changePct }
    },
  }
}
