import { afterEach, test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { projection } from "./stats"
import { openFocus, readMentions } from "./focus-store"
import type { Quote } from "./ranking"
const ca = "A".repeat(44),
  other = "B".repeat(44)
function source() {
  const db = new Database(":memory:")
  db.exec(
    "CREATE TABLE groups_seen(id INTEGER PRIMARY KEY,title TEXT,enabled_at INTEGER);CREATE TABLE received(group_id INTEGER,message_id INTEGER,sent_at INTEGER,source TEXT,sender_id INTEGER,addresses TEXT,PRIMARY KEY(group_id,message_id))",
  )
  const p = projection(db)
  const add = db.query("INSERT INTO received VALUES(?,?,?,?,?,?)")
  add.run(-1, 1, 1, "member", 7777777, ca)
  add.run(-2, 1, 2, "member", 7777777, ca)
  add.run(-2, 2, 3, "member", 8888888, ca + " " + other)
  add.run(-1, 3, 4, "unknown", null, ca)
  add.run(-1, 4, 5, "bot", 333, ca)
  add.run(-1, 5, 6, "member", null, ca)
  p.flush()
  return db
}
test("F01 F02 only observed members and stable local keys", () => {
  const db = source()
  const rows = readMentions(db, [-1, -2], 0, 10)
  expect(rows.length).toBe(4)
  const f = openFocus(1, ":memory:")
  const events = f.resolve(rows)
  expect(new Set(events.map((e) => e.personKey)).size).toBe(2)
  expect(JSON.stringify(events)).not.toContain("7777777")
  expect(f.resolve(rows)).toEqual(events)
  const next = openFocus(2, ":memory:")
  expect(next.resolve(rows)[0].personKey).not.toBe(events[0].personKey)
  db.close()
  f.close()
  next.close()
})
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
const settings = { alias: "甲", category: "研究", level: "重点", groupIds: null, alertMode: "first" } as const
test("F03 F04 watch by unique key, edit, restart, rewatch", () => {
  const folder = mkdtempSync(tmpdir() + "/member-")
  const path = folder + "/f.sqlite"
  const db = source()
  const f = openFocus(1, path)
  const events = f.resolve(readMentions(db, [-1, -2], 0, 10))
  const personKey = events.at(-1)!.personKey
  f.watch({ ...settings, personKey }, 10)
  f.watch({ ...settings, personKey, alias: "乙" }, 12)
  f.close()
  const g = openFocus(1, path)
  expect(g.watches()).toMatchObject([{ personKey, alias: "乙", followedAt: 11 }])
  g.unwatch(personKey)
  expect(g.watches()).toHaveLength(0)
  g.watch({ ...settings, personKey }, 20)
  expect(g.watches()[0].followedAt).toBe(21)
  g.close()
  db.close()
  rmSync(folder, { recursive: true })
})
import { activity, joint, periods } from "./focus"
const event = (personKey: string, at: number, groupId = -1, address = ca) => ({
  personKey,
  at,
  groupId,
  ca: address,
  messageId: at,
})
const watches = ["a", "b"].map((personKey) => ({ ...settings, personKey, followedAt: 1 }))
const both = new Set([ca, other])
test("F05 F06 single signal, scope, dates, multiple tokens", () => {
  const rows = [event("a", 110), event("a", 110, -1, other), event("b", 100, -2)]
  expect(activity(rows, watches, [-1], 110)).toHaveLength(2)
  expect(activity(rows, watches, [], 110)).toHaveLength(0)
  expect(activity(rows, [{ ...watches[0], groupIds: [-2] }], [-1, -2], 110)).toHaveLength(0)
  expect(activity(rows, [watches[1]], [-2], 110)).toHaveLength(1)
  const mon = Date.parse("2026-12-14T00:00:00+08:00") / 1000
  expect(periods(mon + 30)).toEqual({ today: mon, week: mon })
  expect(periods(mon - 1).week).toBe(mon - 604800)
})
test("F07 F08 F09 unique members, rolling window and edits", () => {
  const rows = [event("a", 60), event("a", 120, -2), event("b", 240, -2), event("b", 240, -2, other)]
  expect(joint(rows, 300, 300, 2, both)).toMatchObject([{ count: 2, span: 180 }])
  expect(joint(rows, 360, 300, 2, both)[0].span).toBe(120)
  expect(joint(rows, 420, 300, 2, both)).toHaveLength(0)
  expect(
    joint(
      rows.filter((r) => r.personKey !== "b"),
      300,
      300,
      2,
      both,
    ),
  ).toHaveLength(0)
  expect(joint(rows, 300, 300, 2, new Set())).toHaveLength(0)
})
import { Notifications } from "./focus"
test("F10 F11 no backfill, duplicate delivery, cooldown and reconnection", () => {
  const f = openFocus(1, ":memory:")
  f.confirm(ca, 10)
  const n = new Notifications(f)
  const rows = [event("a", 10)]
  const tick = (at: number) => n.sync(rows, watches, f.rule(), at)
  tick(10)
  expect(f.notices()).toHaveLength(0)
  rows.push(event("b", 15))
  tick(15)
  tick(16)
  expect(
    f
      .notices()
      .map((v) => v.kind)
      .sort(),
  ).toEqual(["joint", "person"])
  rows.pop()
  tick(17)
  rows.push(event("b", 20))
  tick(20)
  expect(f.notices()).toHaveLength(2)
  n.reset()
  rows.push(event("a", 330), event("b", 331))
  tick(331)
  expect(f.notices()).toHaveLength(2)
  tick(640)
  rows.push(event("a", 641), event("b", 642))
  tick(642)
  expect(f.notices().filter((v) => v.kind === "joint")).toHaveLength(2)
  f.close()
})
import { focusApi } from "./focus-api"
import { legacy } from "./legacy"
test("F12 live and legacy projections, card ownership, isolation, connection and group selection", () => {
  const root = mkdtempSync(tmpdir() + "/radar-source-")
  const file = root + "/bot"
  const db = source()
  db.exec("INSERT INTO groups_seen VALUES(-1,'同名',1),(-2,'同名',1)")
  db.exec("VACUUM INTO '" + file + ".sqlite'")
  const data = {
    asOf: 10,
    groupNames: { "-1": "同名", "-2": "同名" },
    coverage: { state: "warming", since: 1, gaps: [] },
  }
  const api = focusApi(1, file)
  api.sync(data, new Map(), true)
  const cards = api.cards()
  const owned = cards.filter((c) => "personKey" in c)
  expect(owned.length).toBe(3)
  const target = owned[0].personKey
  expect(api.mutate("watch", { ...settings, personKey: target, bot: 2 }, 10)).toBeFalse()
  expect(api.mutate("watch", { ...settings, personKey: target, bot: 1 }, 10)).toBeTrue()
  expect(api.mutate("watch", { ...settings, personKey: target, bot: 1, groupIds: [-7] }, 10)).toBeFalse()
  expect(api.get("snapshot", new URLSearchParams())).toMatchObject({
    activity: [],
    people: [{ name: "甲", sources: 1 }],
  })
  const bridge = legacy(1, file + ".sqlite")
  bridge.update(10, "接收中")
  const compat = focusApi(1, file, bridge.mirror)
  compat.sync(data, new Map(), true, bridge.version())
  expect(compat.cards()).toEqual(api.cards())
  expect(JSON.stringify(compat.cards())).not.toContain("sender_id")
  compat.sync({ ...data, groupNames: { "-1": "群一" } }, new Map(), true, bridge.version())
  expect(compat.get("person", new URLSearchParams({ key: target }))).toMatchObject({ total: 0 })
  compat.close()
  bridge.close()
  api.close()
  db.close()
  rmSync(root, { recursive: true })
})
test("F10 reconnect backfill cannot trigger and editing keeps pending confirmations", () => {
  const f = openFocus(1, ":memory:")
  const n = new Notifications(f)
  f.confirm(ca, 1)
  const rows = [event("a", 90)]
  n.sync(rows, watches, f.rule(), 100)
  rows.push(event("b", 95))
  n.sync(rows, watches, f.rule(), 101)
  expect(f.notices()).toHaveLength(0)
  rows.push(event("a", 102, -1, other), event("b", 102, -2, other))
  n.sync(rows, watches, f.rule(), 102)
  n.rebase(rows, f.rule(), 103)
  f.confirm(other, 104)
  n.sync(rows, watches, f.rule(), 104)
  expect(f.notices().filter((n) => n.kind === "joint")).toHaveLength(1)
  f.close()
})
test("F04 disabled groups stay selected when editing, hidden from signal cards", () => {
  const root = mkdtempSync(tmpdir() + "/focus-disabled-")
  const db = source()
  db.exec("INSERT INTO groups_seen VALUES(-1,'启用',1),(-2,'已关闭',1)")
  const api = focusApi(1, root + "/b", db)
  const data = {
    asOf: 10,
    groupNames: { "-1": "启用", "-2": "已关闭" },
    coverage: { state: "warming", since: 1, gaps: [] },
  }
  api.sync(data, new Map(), true)
  const target = api.cards().filter((c) => "personKey" in c)[0].personKey
  const body = { ...settings, personKey: target, bot: 1, groupIds: [-2] }
  expect(api.mutate("watch", body, 10)).toBeTrue()
  db.exec("UPDATE groups_seen SET enabled_at=NULL WHERE id=-2")
  api.sync({ ...data, groupNames: { "-1": "启用" } }, new Map(), true)
  expect(api.cards().some((c) => c.title === "已关闭")).toBeFalse()
  expect(api.mutate("watch", { ...body, alias: "改名" }, 12)).toBeTrue()
  expect(api.get("token", new URLSearchParams({ ca }))).toMatchObject({ total: 1 })
  api.close()
  db.close()
  rmSync(root, { recursive: true })
})

const evm = "0x" + "ab".repeat(20)
const quoted = (chain: string, ok = true): Quote => ({
  chain,
  ok,
  status: "验证",
  market: "暂无价格",
  updated: 1,
})
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))

function tracking() {
  const root = mkdtempSync(tmpdir() + "/focus-evm-")
  const path = root + "/bot"
  const history = new Database(path + ".focus.sqlite")
  history.exec("CREATE TABLE confirmed(bot INTEGER,ca TEXT,at INTEGER,PRIMARY KEY(bot,ca))")
  history.query("INSERT INTO confirmed VALUES(1,?,1),(1,?,2)").run(ca, evm)
  const db = source()
  db.exec("INSERT INTO groups_seen VALUES(-2,'测试群',1)")
  const p = projection(db)
  let api = focusApi(1, path, db)
  cleanups.push(() => {
    api.close()
    db.close()
    history.close()
    rmSync(root, { recursive: true })
  })
  const quotes = new Map<string, Quote>()
  const add = db.query("INSERT INTO received VALUES(-2,?,?,'member',?,?)")
  let revision = 0
  const mention = (at: number, addresses: string[]) => {
    add.run(at, at, 7777777, addresses.join(" "))
    add.run(at + 1, at + 1, 8888888, addresses.join(" "))
    p.flush()
    revision++
  }
  const sync = (at: number) => {
    p.observe(at)
    api.sync(p.stats({ window: 5, chain: "all", selected: null }), quotes, true, revision)
  }
  const snapshot = () => {
    const value = api.get("snapshot", new URLSearchParams())
    if (!value || !("alerts" in value)) throw Error("缺少追踪快照")
    return value
  }
  sync(70)
  for (const sender of [7777777, 8888888]) {
    const personKey = api.identity(sender, -2)?.personKey
    expect(api.mutate("watch", { ...settings, bot: 1, personKey, alertMode: "all" }, 70)).toBeTrue()
  }
  return {
    get api() { return api },
    history, quotes, mention, sync, snapshot,
    reopen() {
      api.close()
      api = focusApi(1, path, db)
    },
  }
}

test("F13 legacy EVM confirmations require a current network before either alert can fire", () => {
  const f = tracking()
  f.mention(80, [evm])
  f.sync(81)
  expect(f.snapshot()).toMatchObject({ joint: [], alerts: [] })
  for (const quote of [quoted("evm", false), quoted("bsc", false), quoted("evm")]) {
    f.quotes.set(evm, quote)
    f.sync(82)
    const view = f.snapshot()
    expect(view.activity).toHaveLength(2)
    expect(view.activity[0]).toMatchObject({ ca: evm, chain: "evm", confirmed: false })
    expect(view.joint).toEqual([])
    expect(view.alerts).toEqual([])
    expect(f.api.panel(82)).toMatchObject({ activity: [], joint: [] })
  }
  expect(f.history.query("SELECT count(*) AS n FROM notice").get()).toEqual({ n: 0 })
  expect(f.api.mutate("rule", { bot: 1, enabled: true, minutes: 15, min: 2 }, 82)).toBeTrue()
  f.quotes.set(evm, { ...quoted("ethereum"), stale: true, symbol: "ETH_ONLY", cap: 200 })
  f.sync(83)
  expect(f.snapshot().joint).toMatchObject([{ chain: "ethereum", count: 2 }])
  const saved = f.snapshot().alerts
  expect(saved.map((n) => n.kind).sort()).toEqual(["joint", "person", "person"])
  expect(saved.every((n) => n.symbol === "ETH_ONLY")).toBeTrue()
  f.quotes.clear()
  f.sync(84)
  const pending = f.snapshot()
  expect(pending.joint).toEqual([])
  expect(pending.alerts.map((n) => n.id)).toEqual(saved.map((n) => n.id))
  for (const n of pending.alerts) {
    for (const row of [n, ...n.origins]) {
      expect(row).toMatchObject({ chain: "ethereum", confirmed: false, cap: null })
      expect(row.symbol).toBeUndefined()
      expect(row).not.toHaveProperty("price")
    }
  }
  expect(f.history.query("SELECT count(*) AS n FROM notice").get()).toEqual({ n: 3 })
  f.quotes.set(evm, quoted("ethereum"))
  f.sync(85)
  expect(f.snapshot().alerts.map((n) => n.id)).toEqual(saved.map((n) => n.id))
  expect(f.history.query("SELECT count(*) AS n FROM notice").get()).toEqual({ n: 3 })
  expect(f.history.query("SELECT at FROM confirmed WHERE bot=1 AND ca=?").get(evm)).toEqual({ at: 2 })
})

test("F14 old panel filters before both limits and leaves Ethereum on the workbench", () => {
  const f = tracking()
  const bsc = "0x" + "b".repeat(40)
  const eth = Array.from({ length: 21 }, (_, i) => "0x" + (i + 1).toString(16).padStart(40, "0"))
  f.quotes.set(bsc, { ...quoted("bsc"), reason: "low_liquidity" })
  for (const address of eth) f.quotes.set(address, quoted("ethereum"))
  f.mention(80, [ca, bsc])
  f.sync(81)
  expect(
    f
      .snapshot()
      .alerts.filter((n) => n.kind === "joint")
      .map((n) => n.ca)
      .sort(),
  ).toEqual([bsc, ca])
  f.mention(90, [evm, ...eth])
  f.sync(91)
  const panel = f.api.panel(91)
  expect(panel.activity.map((e) => e.chain).sort()).toEqual(["bsc", "bsc", "solana", "solana"])
  expect(panel.joint.map((e) => e.chain).sort()).toEqual(["bsc", "solana"])
  expect(f.api.panel(91, eth[0]).joint).toEqual([])
  expect(f.api.panel(91, bsc).joint).toMatchObject([{ ca: bsc, count: 2 }])
  expect(f.snapshot().joint.filter((e) => e.chain === "ethereum")).toHaveLength(21)
  expect(f.snapshot().activity.some((e) => e.chain === "ethereum")).toBeTrue()
})

test("F15 person and joint notices keep their trigger chain across reidentification and restart", () => {
  const f = tracking()
  f.quotes.set(evm, { ...quoted("ethereum"), symbol: "ETH_ONLY", price: "2", cap: 200 })
  f.mention(80, [evm])
  f.sync(81)
  const before = f.snapshot().alerts
  expect(before.map(n => n.kind).sort()).toEqual(["joint", "person", "person"])
  const saved = f.history.query<{ payload: string; chain: string }, []>(
    "SELECT payload, json_extract(payload,'$.chain') AS chain FROM notice ORDER BY id",
  )
  const original = saved.all()
  for (const n of before) {
    expect(n).toMatchObject({ chain: "ethereum", confirmed: true, symbol: "ETH_ONLY", cap: 200 })
    expect(n.origins.every(e => e.chain === "ethereum" && e.symbol === "ETH_ONLY")).toBeTrue()
  }
  f.quotes.set(evm, { ...quoted("bsc"), symbol: "BSC_ONLY", price: "9", cap: 900 })
  const check = () => {
    const alerts = f.snapshot().alerts
    expect(alerts.map(n => n.id)).toEqual(before.map(n => n.id))
    for (const n of alerts) {
      for (const row of [n, ...n.origins]) {
        expect(row).toMatchObject({ ca: evm, chain: "ethereum", confirmed: false, cap: null })
        expect(row.symbol).toBeUndefined()
        expect(row).not.toHaveProperty("price")
      }
    }
    expect(saved.all()).toEqual(original)
  }
  f.sync(82)
  check()
  f.reopen()
  f.sync(83)
  check()
  expect(original.map(n => n.chain)).toEqual(["ethereum", "ethereum", "ethereum"])
})

test("F16 untagged EVM notices stay unverified and never borrow current metadata or cooldown", () => {
  const f = tracking()
  const origins = f.snapshot().people.map((w, i) => event(w.personKey, 72 + i, -2, evm))
  const legacy = JSON.stringify({ kind: "joint", ca: evm, at: 73, origins })
  f.history.query("INSERT INTO notice(bot,stamp,at,payload) VALUES(1,?,73,?)").run("joint/" + evm + "/73", legacy)
  f.reopen()
  f.sync(74)
  const check = () => {
    const saved = f.snapshot().alerts.find(n => n.at === 73)
    if (!saved) throw Error("旧提醒丢失")
    for (const row of [saved, ...saved.origins]) {
      expect(row).toMatchObject({ ca: evm, chain: "evm", confirmed: false, cap: null })
      expect(row.symbol).toBeUndefined()
      expect(row).not.toHaveProperty("price")
    }
  }
  check()
  f.quotes.set(evm, { ...quoted("bsc"), symbol: "BSC_ONLY", price: "9", cap: 900 })
  f.mention(80, [evm])
  f.sync(81)
  check()
  expect(f.snapshot().alerts.filter(n => n.kind === "joint").map(n => n.chain)).toEqual(["bsc", "evm"])
  expect(f.history.query("SELECT payload FROM notice WHERE at=73").get()).toEqual({ payload: legacy })
})

test("token history isolates explicit networks and supports older CA-only requests", () => {
  const f = tracking()
  f.mention(80, [evm])
  f.quotes.set(evm, quoted("bsc"))
  f.sync(81)
  const read = (chain = "") => f.api.get("token", new URLSearchParams("ca=" + evm + chain))
  expect(read()).toMatchObject({total: 2})
  expect(read("&chain=bsc")).toMatchObject({total: 2})
  expect(read("&chain=ethereum")).toMatchObject({total: 0, events: []})
  expect(read("&chain=ethereum&chain=bsc")).toBeNull()
})
