import { expect, test, afterEach } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { openStore } from "./store"
import { options } from "./stats"
import { rank, score, retainQuote, type Quote } from "./ranking"

const T = 1800000000
const x = "A".repeat(44)
const y = "B".repeat(44)
const z = "C".repeat(44)
const input = { window: 15, chain: "all", selected: null }
const quote: Quote = {
  ok: true,
  status: "SPL Mint",
  chain: "solana",
  updated: 1,
  symbol: "DEMO",
  price: "2",
  pair: "abc",
  market: "主池报价",
  dex: "demo",
  name: "Demo",
  quote: "SOL",
  icon: undefined,
  change: null,
  cap: null,
  volume: null,
  hour: null,
  created: null,
  liquidity: null,
}
const quotes = new Map([x, y, z].map((ca) => [ca, quote]))
const stores: ReturnType<typeof openStore>[] = []
afterEach(() => {
  stores.splice(0).forEach((db) => db.close())
})

function msg(id: number, at = T, ca = x, user = id, group = -1) {
  return {
    update_id: id,
    message: {
      message_id: id,
      date: at,
      text: ca,
      chat: { id: group, type: "group", title: "同名群" },
      from: { id: user, is_bot: false },
    },
  }
}
function fixture(groups = 1, start = T - 1800) {
  const db = openStore(":memory:")
  stores.push(db)
  for (let i = 1; i <= groups; i++) {
    db.ingest([msg(i, start, x, i, -i)], start)
    db.toggle(-i, true, start - 1)
  }
  for (let at = start; at < T; at += 30) db.ingest([], at)
  db.ingest([], T)
  return db
}

test("A01 A02 replay, multi-address, distinct groups and same symbol", () => {
  const db = fixture(5)
  const batch = Array.from({ length: 5 }, (_, i) => msg(10 + i, T, x, 1, -1 - i))
  batch[0].message.text = [x, x, y].join(" ")
  db.ingest(batch, T)
  db.ingest(batch, T)
  const data = rank(db.stats(input), "all", quotes)
  expect(data.summary).toMatchObject({ active: 2, mentions: 6 })
  expect(data.tokens["solana:" + x]).toMatchObject({ accounts: 1, groups: 5, raw: 5 })
  expect(JSON.stringify(data)).not.toContain("sender_id")
})
test("A03 cooldown is anchored on accepted posts across window edges and edits", () => {
  const db = fixture()
  db.ingest(
    Array.from({ length: 100 }, (_, i) => msg(i + 1, T - 60 + (i % 60), x, 1)),
    T,
  )
  expect(db.stats(input).rows[0]).toMatchObject({ mentions: 1, duplicates: 99 })
  db.ingest([msg(101, T, x, 1)], T)
  expect(db.stats(input).rows[0].mentions).toBe(2)
  db.ingest([msg(102, T - 901, y, 1), msg(103, T - 880, y, 1)], T)
  expect(db.stats(input).rows.find((r) => r.ca === y)?.mentions).toBe(0)
  db.ingest([{ update_id: 104, edited_message: msg(102, T - 901, "", 1).message }], T)
  expect(db.stats(input).rows.find((r) => r.ca === y)?.mentions).toBe(1)
})
test("A04 classifications and anonymous attribution", () => {
  const db = fixture()
  const bots = [msg(1), msg(2)]
  bots.forEach((m) => (m.message.from.is_bot = true))
  db.ingest(
    [...bots, { update_id: 3, message: { ...msg(3).message, sender_chat: msg(3).message.chat } }, msg(4)],
    T,
  )
  expect(db.stats(input).rows[0]).toMatchObject({ raw: 4, mentions: 1, bots: 2, unknown: 1, accounts: 1 })
})
test("A05 all boundaries and trend totals", () => {
  for (const window of [5, 15, 60]) {
    const db = fixture(1, T - window * 120)
    db.ingest(
      [T - window * 120, T - window * 60, T, T + 1].map((at, i) => msg(i + 1, at)),
      T,
    )
    const row = db.stats({ ...input, window }).rows[0]
    expect(row).toMatchObject({ mentions: 1, previous: 1 })
    expect(row.trend.at(-1)).toBe(1)
    expect(row.priorTrend.at(-1)).toBe(1)
  }
})
test("A06 first seen uses history and A07 growth compares sets", () => {
  const db = fixture(3, T - 172800)
  db.ingest(
    [
      msg(1, T - 172800),
      msg(2),
      msg(3, T, y),
      msg(4, T - 1000, z, 2, -2),
      msg(5, T - 1100, z, 3, -3),
      msg(6, T, z, 1),
      msg(7, T, z, 2, -2),
    ],
    T,
  )
  const result = rank(db.stats(input), "all", quotes)
  expect(result.boards.first).toEqual(["solana:" + y])
  expect(result.boards.rising).toEqual([])
  expect(result.tokens["solana:" + z]).toMatchObject({ newGroups: 1, newAccounts: 1, growth: 0 })
})
test("A08 remove a group, restore and deliberate empty scope", () => {
  const db = fixture(2)
  db.ingest(
    [
      ...Array.from({ length: 8 }, (_, i) => msg(i + 1)),
      msg(9, T, x, 9, -2),
      ...[10, 11, 12].map((id) => msg(id, T, y, id, -2)),
    ],
    T,
  )
  const order = (selected: number[] | null) =>
    rank(db.stats({ ...input, selected }), "all", quotes).boards.hot
  expect(order(null)[0]).toBe("solana:" + x)
  expect(order([-2])[0]).toBe("solana:" + y)
  expect(order([])).toEqual([])
  db.toggle(-1, false, T)
  expect(order(null)).toEqual(order([-2]))
  db.toggle(-1, true, T)
  db.ingest([], T + 2)
  expect(order(null)[0]).toBe("solana:" + x)
})
test("A09 lack of history, interruption, recovery without posts", () => {
  const db = fixture(1, T - 180)
  expect(db.stats(input).coverage.state).toBe("warming")
  db.interrupt("断线")
  db.ingest([], T + 10)
  expect(db.stats(input).coverage.state).toBe("gap")
  for (let t = T + 40; t <= T + 1810; t += 30) db.ingest([], t)
  expect(db.stats(input).coverage.state).toBe("complete")
})
test("A10 survives 30-row cap, edit preserves timestamp", () => {
  const db = fixture()
  db.ingest([msg(1, T - 600), ...Array.from({ length: 40 }, (_, i) => msg(i + 2, T, y))], T)
  expect(db.snapshot().signals).toHaveLength(30)
  expect(db.stats(input).rows).toHaveLength(2)
  db.ingest([{ update_id: 42, edited_message: msg(1, T - 600, z).message }], T)
  expect(db.stats(input).rows[0]).toMatchObject({ ca: z, firstAt: T - 600 })
})
test("A11 no promotion without confirmation; expired quote keeps timestamp", () => {
  const db = fixture()
  db.ingest([msg(1)], T)
  expect(rank(db.stats(input), "all", new Map()).summary.pending).toBe(1)
  expect(retainQuote(quote, { ...quote, market: "行情查询失败", updated: 5 })).toMatchObject({
    stale: true,
    ok: true,
    updated: 1,
  })
  expect(rank(db.stats(input), "bsc", quotes).summary.active).toBe(0)
})
test("A15 migration and restart preserve cursor, historical rows and effective flags", () => {
  const folder = mkdtempSync(tmpdir() + "/radar-db-")
  const path = folder + "/sample.sqlite"
  const db = new Database(path)
  db.exec(`CREATE TABLE cursor(id INTEGER PRIMARY KEY,next_id INTEGER);
    INSERT INTO cursor VALUES(1,99);
    CREATE TABLE received(group_id INTEGER,message_id INTEGER,sent_at INTEGER,source TEXT,sender_id INTEGER,addresses TEXT,PRIMARY KEY(group_id,message_id));
    INSERT INTO received VALUES(-1,1,${T},'member',1,'${x} ${y}')`)
  db.close()
  for (const at of [T, T + 1]) {
    const store = openStore(path)
    store.ingest([msg(98, T)], at)
    store.toggle(-1, true, T - 2)
    expect(store.offset()).toBe(99)
    expect(store.stats(input).rows).toHaveLength(2)
    store.close()
  }
  rmSync(folder, { recursive: true })
})
test("documented scores, raw growth and parameter validation", () => {
  expect(score(15, 38, 5, 106, 35, true).heat).toBe(98)
  expect(score(15, 6, 2, 8, 4, true)).toMatchObject({ heat: 22, growth: 1 })
  expect(score(15, 1, 1, 1, 0, true).heat).toBe(8)
  expect(score(15, 1, 1, 1, 0, false).heat).toBe(7)
  for (const query of ["window=6", "group=", "scope=none&group=-1", "chain=btc", "window=5&window=60"])
    expect(options(new URL("http://localhost/?" + query))).toBeUndefined()
})

test("A03 a late earlier post changes the anchor without moving the current window", () => {
  const db = fixture()
  db.ingest([msg(1, T - 50, x, 1), msg(2, T, x, 1)], T)
  expect(db.stats(input).rows[0].mentions).toBe(1)
  db.ingest([msg(3, T - 70, x, 1)], T)
  expect(db.stats(input).rows[0]).toMatchObject({ mentions: 2, duplicates: 1, firstAt: T - 70, lastAt: T })
})

test("A09 pausing excludes history until resumed and leaves a coverage gap", () => {
  const db = fixture()
  db.ingest([msg(1)], T)
  db.toggle(-1, false, T)
  db.ingest([msg(2, T + 10)], T + 10)
  expect(db.stats(input).rows).toHaveLength(0)
  db.toggle(-1, true, T + 11)
  db.ingest([], T + 20)
  expect(db.stats(input).coverage.state).toBe("gap")
  expect(db.stats(input).rows[0].raw).toBe(1)
})

test("A06 A07 a smaller hot token can lead the rising board when growth is higher", () => {
  const db = fixture()
  db.ingest(
    [
      msg(1, T - 1400),
      msg(2, T - 1300),
      msg(3, T - 1100, y),
      msg(4),
      msg(5),
      msg(6),
      msg(7),
      msg(8, T, y),
      msg(9, T, y),
      msg(10, T, y),
    ],
    T,
  )
  const result = rank(db.stats(input), "all", quotes)
  expect(result.boards.rising).toEqual(["solana:" + y, "solana:" + x])
  expect(result.boards.hot[0]).toBe("solana:" + x)
  expect(result.tokens["solana:" + y].growth).toBe(2)
  expect(result.summary.first).toBe(0)
})

import { baselines } from "./baseline"
import { selectPool, supplement } from "./market"
import { launchActivity, launchToken } from "./launch"
import { Budget, Ticker } from "./ticker"

const pool = {
  chainId: "solana",
  dexId: "sample",
  pairAddress: "poolA",
  baseToken: { address: x, symbol: "ONE" },
  quoteToken: { address: y, symbol: "SOL" },
  priceUsd: "0.000020",
  marketCap: 25000,
  liquidity: { usd: 12000 },
  fdv: 30000,
  volume: { m5: 0, h1: 5400 },
  txns: { m5: { buys: 12, sells: 7 } },
  priceChange: { m5: -3 },
}
const at = T * 1000
test("M01 M02 M03 chain and base side, stable ties, independent optional fields", () => {
  const second = { ...pool, pairAddress: "poolB", marketCap: undefined, volume: { m5: 0, h1: "bad" } }
  expect(selectPool([pool], y).reason).toBe("no_pool")
  expect(selectPool([{ ...pool, chainId: "bsc" }], x).reason).toBe("no_pool")
  expect(selectPool([{ ...pool, priceUsd: "0" }], x).reason).toBe("invalid")
  expect(selectPool([pool, second], x, "poolB").fields).toMatchObject({
    pair: "poolB",
    cap: null,
    volume: 0,
    hour: null,
    fdv: 30000,
  })
  expect(selectPool([null, second, pool], x).fields).toMatchObject({
    pair: "poolA",
    buys5m: 12,
    sells5m: 7,
    change: -3,
  })
  const ca = "0x" + "aB".repeat(20)
  expect(
    selectPool([{ ...pool, chainId: "bsc", baseToken: { address: ca, symbol: "ONE" } }], ca.toLowerCase())
      .fields?.price,
  ).toBe(pool.priceUsd)
})
test("M04 M05 stale, no pool and switching pools preserve correct identity and times", () => {
  const t = new Ticker(x)
  t.identity = { ok: true, status: "SPL Mint" }
  t.tier = "hot"
  t.receive(selectPool([pool], x), at, at + 1)
  expect(t.current(at + 45002)).toMatchObject({ marketState: "stale", reason: "expired", ok: true })
  t.receive({ reason: "timeout" }, at + 100, at + 120)
  expect(t.current(at + 130)).toMatchObject({
    checked: at + 120,
    quoteAtMs: at + 1,
    ok: true,
    marketState: "stale",
  })
  expect(t.due(at + 130)).toBe(at + 15120)
  t.receive(selectPool([{ ...pool, pairAddress: "poolB", marketCap: undefined }], x), at + 16000, at + 17000)
  expect(t.current(at + 18000)).toMatchObject({
    poolChangedAtMs: at + 17000,
    marketState: "fresh",
    cap: null,
  })
  const b = new Ticker("0x" + "b".repeat(40))
  b.identity = { ok: true, status: "BSC" }
  b.receive({ reason: "no_pool" }, at, at + 1)
  expect(b.current(at + 2).ok).toBeFalse()
})
test("M06 rolling minute cap, blocking and tier frequency", () => {
  const b = new Budget()
  expect(Array.from({ length: 91 }, (_, i) => b.take(at + i)).filter(Boolean)).toHaveLength(90)
  expect(b.take(at + 60000)).toBeTrue()
  b.blockedUntil = at + 80000
  expect(b.take(at + 79000)).toBeFalse()
  const t = new Ticker(x)
  t.receive(selectPool([pool], x), at, at)
  expect(t.due(at)).toBe(at + 300000)
  t.tier = "normal"
  expect(t.due(at)).toBe(at + 90000)
  t.tier = "hot"
  expect(t.due(at)).toBe(at + 20000)
})
test("M07 M08 M09 M10 per group baseline survives restart, selection, edits and missing samples", () => {
  const dir = mkdtempSync(tmpdir() + "/radar-price-")
  const path = dir + "/test.sqlite"
  const db = fixture(2)
  db.ingest([msg(10, T - 120), msg(11, T, x, 11, -2)], T)
  const both = db.stats(input)
  const only = db.stats({ ...input, selected: [-2] })
  const events = both.rows[0].firsts
  expect(events.map((e) => e.message_id)).toEqual([10, 11])
  const h = baselines(1, path)
  const q = { ...quote, quoteAtMs: at + 70000, price: "0.000025" }
  const sample = { pair: "abc", price: "0.000020", cap: null, capturedAtMs: at + 8000 }
  h.save(x, events, at - 1, sample)
  h.save(x, events, at, { ...sample, capturedAtMs: at + 61000 })
  expect(h.compare(x, events[1], q, at + 70000).state).toBe("missing")
  h.save(x, events, at, { ...sample, capturedAtMs: at + 60000 })
  expect(h.compare(x, events[1], q, at + 70000).state).toBe("ready")
  h.save(x, events, at, sample)
  h.save(x, events, at, { ...sample, capturedAtMs: at + 9500, price: "1" })
  h.close()
  const reopened = baselines(1, path)
  const map = new Map([[x, q]])
  expect(rank(both, "all", map, reopened, at + 70000).tokens["solana:" + x].discovery.state).toBe("missing")
  expect(rank(only, "all", map, reopened, at + 70000).tokens["solana:" + x].discovery).toMatchObject({
    changePct: 25,
    cap: null,
    capturedAtMs: at + 8000,
  })
  expect(reopened.compare(x, events[1], { ...q, pair: "other" }, at).state).toBe("pool_changed")
  expect(reopened.compare(x, events[1], { ...q, stale: true }, at).state).toBe("stale")
  expect(reopened.compare(x, { ...events[1], message_id: 12 }, q, at + 70000).state).toBe("missing")
  reopened.close()
  const other = baselines(2, path)
  expect(other.compare(x, events[1], q, at + 70000).state).toBe("missing")
  other.close()
  rmSync(dir, { recursive: true })
})
test("M07 early market response waits for RPC, later group triggers independent sample", () => {
  const t = new Ticker(x)
  const h = baselines(1, ":memory:")
  t.events = [{ group_id: -1, message_id: 1, sent_at: T }]
  t.receive(selectPool([pool], x), at + 1000, at + 2000)
  t.persist(h, at + 3000)
  expect(h.compare(x, t.events[0], t.current(at + 3000), at + 3000).state).toBe("collecting")
  t.identity = { ok: true, status: "SPL Mint" }
  t.persist(h, at + 4000)
  expect(h.compare(x, t.events[0], t.current(at + 4000), at + 4000).state).toBe("ready")
  t.events.push({ group_id: -2, message_id: 2, sent_at: T + 5 })
  expect(t.due(at + 5000)).toBe(0)
  h.close()
})

test("M06 five virtual minutes of ten hot and sixty normal addresses under budget", () => {
  const b = new Budget()
  const items = Array.from({ length: 70 }, (_, i) => {
    const t = new Ticker(String(i))
    t.tier = i < 10 ? "hot" : "normal"
    t.identity = { ok: true, status: "SPL Mint" }
    return t
  })
  const result = selectPool([pool], x)
  let count = 0
  let stale = 0
  for (let time = at; time < at + 300000; time += 200) {
    const ready = items.filter((t) => t.due(time) <= time).sort((a, b) => a.due(time) - b.due(time))
    if (ready.length && b.take(time)) {
      ready[0].receive(result, time, time)
      count++
    }
    if (items.some((t) => t.current(time).stale)) stale++
  }
  expect(count).toBe(390)
  expect(stale).toBe(0)
})

import { referencePools } from "./reference"

test("M11 thin or unknown depth clears prices without dropping confirmed BSC signals", () => {
  const ca = "0x" + "b".repeat(40)
  const p = { ...pool, chainId: "bsc", baseToken: { address: ca, symbol: "FROGE" } }
  const t = new Ticker(ca)
  t.identity = { ok: true, status: "BSC" }
  t.receive(selectPool([p], ca), at, at + 1)
  for (const usd of [128.28, 0, undefined, 999.99]) {
    t.receive(selectPool([{ ...p, liquidity: { usd } }], ca), at, at + 2)
    expect(t.current(at + 3)).toMatchObject({ ok: true, symbol: "FROGE", reason: "low_liquidity", quoteAtMs: null })
    expect(t.current(at + 3).price).toBeUndefined()
    expect(t.current(at + 3).cap).toBeUndefined()
    expect(t.samples).toHaveLength(0)
  }
  expect(selectPool([{ ...p, liquidity: { usd: 1000 } }], ca).fields?.quality).toBe("单源参考")
})

test("M12 filter thin pools before activity, depth and stable ties", () => {
  const thin = { ...pool, pairAddress: "thin", liquidity: { usd: 10 }, volume: { m5: 100000 } }
  const idle = { ...pool, pairAddress: "idle", liquidity: { usd: 22000 }, txns: null }
  expect(selectPool([idle, thin, pool], x, "idle").fields?.pair).toBe("poolA")
  expect(selectPool([idle, thin], x).fields?.pair).toBe("idle")
})

test("M13 validate source, pool and CA, suppress divergent values separately", () => {
  const row = {
    attributes: { address: "poolA", reserve_in_usd: "2000", base_token_price_usd: "0.000021", market_cap_usd: "25000" },
    relationships: { base_token: { data: { id: "solana_" + x } } },
  }
  const refs = referencePools({ data: [null, row] }, "solana", x)
  expect(referencePools({ data: [row] }, "solana", y)).toEqual([])
  expect(referencePools({ data: [row] }, "bsc", x)).toEqual([])
  expect(selectPool([pool], x, undefined, refs).fields?.quality).toBe("双源价格一致")
  const check = (patch: Partial<typeof refs[number]>) => selectPool([pool], x, undefined, [{ ...refs[0], ...patch }])
  expect(check({ price: 0.00003 }).reason).toBe("price_conflict")
  expect(check({ cap: 50000 }).fields).toMatchObject({ cap: null, price: pool.priceUsd })
  expect(check({ liquidity: 9.98 }).reason).toBe("low_liquidity")
  expect(check({ pair: "poolB" }).fields?.quality).toBe("单源参考")
  expect(check({ pair: "poolB", price: 0.00005 }).reason).toBe("price_conflict")
})

const launch = { chainId: "CT_501", contractAddress: x, symbol: "NEW", price: "0.00002", liquidity: "1100", marketCap: "20000" }
const lookup = (row = launch) => launchToken({ code: "000000", success: true, data: [row] }, "solana", x)

test("M14 launch search requires exact chain and address; Four.meme suffix belongs to its token", () => {
  expect(lookup({ ...launch, chainId: "56" })).toBeUndefined()
  expect(lookup({ ...launch, contractAddress: x.toLowerCase() })).toBeUndefined()
  const ca = "0x" + "ab".repeat(20)
  const coin = { ...pool, chainId: "bsc", dexId: "fourmeme", baseToken: { address: ca, symbol: "F" }, pairAddress: ca + ":4meme" }
  expect(selectPool([coin], ca).fields?.pair).toBe(ca + ":4meme")
  expect(selectPool([{ ...coin, priceUsd: undefined }], ca)).toMatchObject({ reason: "awaiting_price", identity: { symbol: "F" } })
  expect(selectPool([{ ...coin, pairAddress: ca + ":unknown" }], ca).reason).toBe("invalid")
  expect(selectPool([{ ...coin, dexId: "other" }], ca).reason).toBe("no_pool")
})

test("M15 only supplement missing pools, retain safety checks and nulls", () => {
  const empty = selectPool([], x)
  const valid = selectPool([pool], x)
  expect(supplement(valid, [], lookup())).toBe(valid)
  expect(supplement(empty, [], lookup({ ...launch, liquidity: "999" })).reason).toBe("low_liquidity")
  expect(supplement(empty, [], lookup({ ...launch, price: "0" })).reason).toBe("awaiting_price")
  const ref = [{ pair: "poolA", price: 0.00006, cap: 123, liquidity: 2000 }]
  const blocked = selectPool([pool], x, undefined, ref)
  expect(supplement(blocked, [], lookup()).reason).toBe("price_conflict")
  expect(supplement(empty, ref, lookup()).reason).toBe("price_conflict")
  expect(supplement(empty, [{ ...ref[0], price: 0.00002 }], lookup())).toMatchObject({ fields: { cap: null } })
  expect(supplement(empty, [], lookup({ ...launch, marketCap: "" }))).toMatchObject({ fields: { cap: null } })
})

test("M16 early retries, progress, aggregate never seeds a baseline, pool takes over", () => {
  const db = fixture(1)
  db.ingest([msg(10, T)], T)
  const t = new Ticker(x)
  t.events = db.stats(input).rows[0].firsts
  t.identity = { ok: true, status: "Mint" }
  const empty = selectPool([], x)
  t.receive(empty, at, at)
  expect(t.due(at)).toBe(at + 8000)
  const activity = launchActivity({ code: "000000", data: { progress: "33.444", count5mBuy: "4", volume5m: "123", liquidity: "2000" } })
  const coin = lookup()!
  t.receive(supplement(empty, [], { ...coin, activity }), at + 8000, at + 9000)
  expect(t.current(at + 9001)).toMatchObject({ aggregate: true, volume: 123, buys5m: 4, sells5m: null, liquidity: 1100 })
  expect(t.current(at + 9001).market).toContain("33.44%")
  expect(t.due(at + 9001)).toBe(at + 24000)
  expect(t.samples).toHaveLength(0)
  t.receive(selectPool([pool], x), at + 24000, at + 25000)
  expect(t.current(at + 25001)).toMatchObject({ pair: "poolA", aggregate: false })
  expect(t.samples).toHaveLength(1)
  const shallow = launchActivity({ code: "000000", data: { progress: "10", liquidity: "90", volume5m: "345" } })
  t.receive(supplement(empty, [], { ...coin, activity: shallow }), at + 26000, at + 27000)
  expect(t.current(at + 27001)).toMatchObject({ reason: "low_liquidity", volume: 345, progress: 10 })
  expect(t.current(at + 27001).price).toBeUndefined()
})

test("display quotes keep the primary cap and flag disagreement without bypassing depth checks", () => {
  const display = (cap: number, price = 0.00002, liquidity = 4000) =>
    selectPool([pool], x, undefined, [{ pair:"poolA", price, liquidity, cap }], "solana", "display").fields
  expect(display(30000)?.dispute).toBeUndefined()
  expect(display(30001)).toMatchObject({ cap:25000, dispute:"cap" })
  expect(display(25000, 0.00004)).toMatchObject({ cap:25000, dispute:"price" })
  expect(display(18000, 0.00004)).toMatchObject({ cap:25000, dispute:"both" })
  expect(display(18000, 0.00004, 999)).toBeUndefined()
  expect(selectPool([{...pool,marketCap:null}], x, undefined, [], "solana", "display").fields?.cap).toBeNull()
})
