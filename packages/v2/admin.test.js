import { afterEach, beforeEach, expect, test } from "bun:test"
import { access, scope } from "./access.js"
import { hash } from "./lib.js"
import { admin } from "./admin.js"
import { openDb, seed } from "./db.js"

let db
let now
beforeEach(() => {
  db = openDb()
  seed(db)
  now = Date.now()
})
afterEach(() => db.close())

function call(path, body = {}, user = "ops", demo = true) {
  return admin({ db, path, body, method: path.endsWith("/overview") ? "GET" : "POST",
    user: db.query("SELECT * FROM users WHERE id=?").get(user), now, config: { demo } })
}
const overview = () => call("/admin/overview")
const redeem = (code, user = "u2") => call("/membership/redeem", { code }, user)

test("overview isolates operators and returns aggregate counts", () => {
  expect(() => call("/admin/overview", {}, "u1")).toThrow()
  expect(() => call("/admin/code-batches", { days: 1, count: 1 }, "u2")).toThrow()
  const data = overview()
  expect(data.counts.users).toBe(3)
  expect(data.series).toHaveLength(12)
  expect(data.series.reduce((a,b) => a+b)).toBe(data.counts.mentions)
  expect(JSON.stringify(data)).not.toContain("DEMO-2026")
  expect(call("/other")).toBeUndefined()
})

test("only pending requests can be decided, reuse does not verify membership", () => {
  call("/admin/requests/r1/decision", { approve: true })
  expect(() => call("/admin/requests/r1/decision", { approve: false })).toThrow()
  db.run("INSERT INTO requests SELECT 'r2',user_id,name,'pending',NULL,expires_at,chat_id,created_at FROM requests WHERE id='r1'")
  call("/admin/requests/r2/decision", { approve: true })
  expect(overview().sources.filter(s => s.chatId === "c7")).toHaveLength(1)
  expect(db.query("SELECT * FROM members WHERE chat_id='c7'").get()).toBeNull()
  // A decision is immutable. A rejection must belong to a fresh application.
  db.run("INSERT INTO requests SELECT 'r3',user_id,name,'binding',NULL,expires_at,chat_id,created_at FROM requests WHERE id='r1'")
  expect(() => call("/admin/requests/r3/decision", { approve: true })).toThrow()
  db.run("UPDATE requests SET status='pending' WHERE id='r3'")
  call("/admin/requests/r3/decision", { approve: false,reason:"缺少群许可" })
  expect(db.query("SELECT status FROM requests WHERE id='r3'").get().status).toBe("rejected")
  expect(db.query("SELECT reason FROM decisions WHERE request_id='r3'").get().reason).toBe("缺少群许可")
  expect(db.query("SELECT status FROM requests WHERE id='r2'").get().status).toBe("approved")
  db.run("UPDATE requests SET status='pending' WHERE id='r2'")
  expect(() => call("/admin/requests/r2/decision", { approve:false })).toThrow("已有审核记录")
})

test("demo public consent is separate, private revocation stops both paths", () => {
  const create = demo => call("/admin/sources/s1/public", { name: "别名" }, "ops", demo)
  expect(() => create(false)).toThrow()
  const key = create(true).id
  expect(() => create(true)).toThrow()
  const publish = enabled => call("/admin/sources/" + key + "/publication", { enabled })
  publish(true)
  publish(false)
  now += 10000
  publish(true)
  now += 1
  publish(true)
  expect(db.query("SELECT granted_at FROM sources WHERE id=?").get(key).granted_at).toBe(now - 1)
  call("/admin/grants/" + key + "/revoke", { reason: "停止公开" })
  expect(() => publish(true)).toThrow()
  expect(overview().sources.find(s => s.id === "s1").on).toBe(true)
  expect(create(true).id).toBe(key)
  publish(true)
  call("/admin/grants/s1/revoke", { reason: "停止采集" })
  expect(overview().sources.filter(s => s.chatId === "c1" && s.granted)).toHaveLength(0)
  expect(() => publish(true)).toThrow()
  expect(db.query("SELECT version FROM users WHERE id='u2'").get().version).toBeGreaterThan(1)
})

test("codes are masked, single use, expirable and voidable", () => {
  const codes = call("/admin/code-batches", { count: 3, days: 2 }).codes
  expect(new Set(codes).size).toBe(3)
  const row = db.query("SELECT id FROM codes WHERE digest=?").get(hash(codes[0]))
  call("/admin/codes/" + row.id + "/void")
  expect(() => redeem(codes[0])).toThrow()
  expect(redeem(codes[1]).expiresAt).toBe(now + 2 * 86400000)
  expect(() => redeem(codes[1], "u1")).toThrow()
  expect(JSON.stringify(overview())).not.toContain(codes[1])
  now += 91 * 86400000
  expect(() => redeem(codes[2])).toThrow()
})

test("audit failure rolls back code, version and entitlement", () => {
  db.run("CREATE TRIGGER abort_log BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'rollback'); END")
  expect(() => redeem("DEMO-2026")).toThrow("rollback")
  expect(db.query("SELECT version,vip_until FROM users WHERE id='u2'").get()).toEqual({ version: 1, vip_until: 0 })
  expect(overview().codes[0].status).toBe("unused")
})

test("renewals preserve coverage, recovery starts now, disabling revokes all devices", () => {
  const set = days => call("/admin/users/u2/entitlements", { days })
  const first = set(1)
  const start = now
  now += 10
  expect(redeem("DEMO-2026").expiresAt).toBe(first.expiresAt + 30 * 86400000)
  const from = () => db.query("SELECT vip_from FROM users WHERE id='u2'").get().vip_from
  expect(from()).toBe(start)
  set(0)
  now += 10
  set(1)
  expect(from()).toBe(now)
  db.run("INSERT INTO sessions VALUES('d','u2','digest','web',1,1,9999999999999,NULL)")
  call("/admin/users/u2/status", { disabled: true })
  expect(db.query("SELECT revoked_at FROM sessions").get().revoked_at).toBe(now)
  now += 10
  call("/admin/users/u2/status", { disabled: false })
  expect(db.query("SELECT since FROM members WHERE user_id='u2'").get().since).toBe(now)
})

test("bot restart requires new verification and excludes downtime", () => {
  call("/admin/services/market/state", { enabled: false })
  call("/admin/services/bot/state", { enabled: false })
  now += 1000
  call("/admin/services/bot/state", { enabled: true })
  expect(overview().services).toEqual({ bot: true, market: false })
  expect(db.query("SELECT * FROM members WHERE valid=1").get()).toBeNull()
  expect(db.query("SELECT min(granted_at) AS start FROM sources").get().start).toBe(now)
})

test("access scope respects restored source, account and membership start times", () => {
  const context = () => ({ db, now, config: { demo: true }, user: db.query("SELECT * FROM users WHERE id='u1'").get() })
  const read = () => scope(context())
  const resume = id => access({ ...context(), method:"PUT", path:"/sources/"+id+"/monitor", body:{ enabled:true } })
  call("/admin/sources/s1/publication", { enabled: false })
  expect(read().some(row => row.id === "s1")).toBe(false)
  now += 1000
  call("/admin/sources/s1/publication", { enabled: true })
  expect(read().some(row => row.id === "s1")).toBe(false)
  resume("s1")
  expect(read().find(row => row.id === "s1").since).toBe(now)
  call("/admin/users/u1/status", { disabled: true })
  now += 1000
  call("/admin/users/u1/status", { disabled: false })
  expect(read().some(row => row.id === "s2")).toBe(false)
  resume("s2")
  expect(read().find(row => row.id === "s2").since).toBe(now)
  call("/admin/users/u1/entitlements", { days: 0 })
  expect(read().some(row => row.visibility === "public")).toBe(false)
  now += 1000
  redeem("DEMO-2026", "u1")
  expect(read().find(row => row.id === "s4").since).toBe(now)
})

test("demo redemption requires explicit demo mode and active quota service", () => {
  const path = "/membership/redeem"
  const body = {code:"DEMO-2026"}
  expect(() => call(path, body, "u2", false)).toThrow("兑换码无效")
  expect(() => admin({db,now,method:"POST",path,body,user:{id:"u2",role:"user"},
    config:{demo:true,features:{quota:false}}})).toThrow("暂停")
  expect(redeem(body.code).quota.plan).toBe("vip")
})

test("后台按个人监控计数，手动暂停不计异常，失效与重试独立统计",()=>{
  expect(overview().monitoring).toEqual({active:5,paused:0,retrying:0})
  db.run("UPDATE monitors SET enabled=0 WHERE user_id='u2'")
  db.run("UPDATE members SET valid=0 WHERE user_id='u3'")
  db.run("INSERT INTO monitor_retry SELECT 'u1','s1',valid_until,'member','network',2,0 FROM members WHERE user_id='u1' AND chat_id='c1'")
  expect(overview().monitoring).toEqual({active:3,paused:1,retrying:1})
  db.run("UPDATE chats SET bot_ok=0 WHERE id='c1'")
  expect(overview().monitoring).toEqual({active:2,paused:2,retrying:0})
})
