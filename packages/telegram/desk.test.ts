import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { deskAction, deskData, writeAllowed } from "./desk-api"
import { options, projection } from "./stats"
import type { Quote } from "./ranking"

const sol = "A".repeat(44)
const eth = "0x" + "e".repeat(40)
const other = "0x" + "a".repeat(40)
const quotes = new Map<string, Quote>(
  [sol, eth].map((ca) => [
    ca,
    { chain: ca === sol ? "solana" : "ethereum", ok: true, status: "已确认", market: "无行情", updated: 0 },
  ]),
)

test("工作台按有效提及跨代币去重，原始事件保留播报、重复、待验证，按同步水位切窗", () => {
  const db = new Database(":memory:")
  db.exec(`CREATE TABLE groups_seen(id INTEGER PRIMARY KEY,title TEXT,enabled_at INTEGER);
    CREATE TABLE received(group_id INTEGER,message_id INTEGER,sent_at INTEGER,source TEXT,sender_id INTEGER,
      addresses TEXT,PRIMARY KEY(group_id,message_id));
    INSERT INTO groups_seen VALUES(-1,'甲',1),(-2,'乙',1),(-3,'停用',null)`)
  const p = projection(db)
  const add = db.query("INSERT INTO received VALUES(?,?,?,?,?,?)")
  add.run(-1, 1, 700, "member", 87654321, sol)
  add.run(-1, 2, 800, "member", 87654321, sol + " " + eth)
  add.run(-1, 3, 801, "member", 87654321, sol)
  add.run(-2, 4, 802, "member", 12345678, eth)
  add.run(-2, 5, 803, "bot", 111, eth)
  add.run(-2, 6, 805, "unknown", null, sol)
  add.run(-1, 7, 806, "member", 777, other)
  add.run(-1, 8, 1001, "member", 555, sol)
  add.run(-3, 9, 900, "member", 222, sol)
  p.flush()
  p.observe(1000)
  const desk = deskData("unused", db)
  const read = (selected: number[] | null = null, chain = "all") =>
    desk.read(p.stats({ selected, chain: "all", window: 5 }), chain, quotes)
  const all = read()
  expect(all.accounts).toBe(2)
  expect(all.events).toHaveLength(7)
  expect(all.events.filter((e) => e.first).map((e) => e.ca)).toEqual([eth])
  expect(all.events[0]).toMatchObject({ chain: "evm", confirmed: false })
  expect(all.daily[-1]).toEqual({ today: 4, unique: 3 })
  expect(JSON.stringify(all)).not.toContain("87654321")
  expect(read([-1]).accounts).toBe(1)
  expect(read([-2], "ethereum").events.map((e) => e.first)).toEqual([false, true])
  expect(read([], "all").events).toEqual([])
  expect(read(null, "bsc").events).toEqual([])
  desk.close()
  db.close()
})

test("登录动作类型、当前机器人和同源写入参数均须匹配", () => {
  const local = "http://127.0.0.1:3766"
  const req = (origin: string) =>
    new Request(local + "/desk/action", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
    })
  expect(writeAllowed(req(local), local)).toBe(true)
  expect(writeAllowed(req("http://127.0.0.1:3770"), local)).toBe(false)
  expect(writeAllowed(new Request(local), local)).toBe(false)
  expect(deskAction({ type: "toggle", bot: 1, id: -1, enabled: true }, 2)).toBeNull()
  expect(deskAction({ type: "disconnect", bot: 2 }, 1)).toBeNull()
  expect(deskAction({ type: "getUpdates", bot: 1 }, 1)).toBeNull()
  expect(deskAction({ type: "connect", token: "invalid" }, null)).toBeNull()
  expect(deskAction({ type: "check", bot: 1, id: -1 }, 1)).toEqual({ type: "check", bot: 1, id: -1 })
  expect(options(new URL(local + "/?window=24"))).toBeUndefined()
})

test("旧接收器先截取最近 12 条时，按实际网络找回第 13 条及更早的信号", () => {
  const db = new Database(":memory:")
  db.exec(`CREATE TABLE groups_seen(id INTEGER PRIMARY KEY,title TEXT,enabled_at INTEGER);
    CREATE TABLE received(group_id INTEGER,message_id INTEGER,sent_at INTEGER,source TEXT,sender_id INTEGER,
      addresses TEXT,PRIMARY KEY(group_id,message_id));
    INSERT INTO groups_seen VALUES(-1,'甲',1),(-2,'乙',1)`)
  const p = projection(db)
  const add = db.query("INSERT INTO received VALUES(?,?,?,?,?,?)")
  add.run(-1, 1, 550, "member", 11, sol)
  add.run(-2, 2, 551, "member", 12, sol)
  add.run(-1, 3, 552, "member", 12, eth)
  Array.from({ length: 12 }, (_, i) => add.run(-1, i + 10, 700 + i, "member", i + 20, other))
  p.flush()
  p.observe(900)
  const desk = deskData("unused", db)
  const data = p.stats({ selected: [-1], chain: "all", window: 5 })
  data.recent = data.recent.slice(0, 12)
  expect(data.recent.every((e) => e.ca === other)).toBe(true)
  expect(desk.latest(data, "solana", quotes).map((e) => e.at)).toEqual([550])
  expect(desk.latest(data, "ethereum", quotes).map((e) => e.at)).toEqual([552])
  expect(desk.latest(data, "bsc", quotes)).toEqual([])
  expect(desk.latest(data, "all", quotes)).toHaveLength(12)
  desk.close()
  db.close()
})
