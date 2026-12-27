import { expect, test } from "bun:test"
import { openDb, seed } from "./db.js"
import { ingest } from "./ingest.js"
import { access, scope } from "./access.js"

const evm = "0x" + "a".repeat(40)
const sol = "So11111111111111111111111111111111111111112"
const chat = { id: -1000001, type: "supergroup" }

function fixture() {
  const db = openDb()
  seed(db)
  const ctx = {
    db, method: "POST", now: Date.now(), user: db.query("SELECT * FROM users WHERE id='u2'").get(),
    config: { demo: true, webhookSecret: "test", botId: "77" }
  }
  const post = (path, body = {}) => ingest({ ...ctx, path, body })
  const hook = (update_id, event, secret = "test") => ingest({
    ...ctx, user: null, path: "/telegram/webhook", body: { update_id, ...event },
    req: new Request("http://localhost", { headers: { "X-Telegram-Bot-Api-Secret-Token": secret } })
  })
  const message = { chat, date: Math.floor(ctx.now / 1000), message_id: 42, from: { id: 101, first_name: "A" } }
  const apply = () => access({ ...ctx, path: "/source-requests", body: { name: "同名" } })
  return { ctx, db, hook, post, message, apply }
}

test("secret, anonymous webhook, duplicate, edit before original and stable revisions", async () => {
  const { db, hook, message } = fixture()
  const edit = { edited_message: { ...message, caption: `BSC ${evm} ${evm}\nETH ${evm}\n${sol}`, sender_chat: chat } }
  await expect(hook(3, edit, "bad")).rejects.toMatchObject({ status: 403 })
  expect(db.query("SELECT * FROM updates").get()).toBeNull()
  await hook(3, edit)
  await hook(3, edit)
  await hook(2, { message })
  const rows = () => db.query("SELECT * FROM mentions WHERE message_id='42' ORDER BY chain").all()
  const first = rows()
  expect(first.map(row => row.chain)).toEqual(["bsc", "ethereum", "solana"])
  expect(first.every(row => row.actor_id === null)).toBeTrue()
  await hook(4, { edited_message: { ...message, text: evm + " " + sol } })
  expect(rows().map(row => row.removed)).toEqual([1, 1, 0])
  await hook(5, edit)
  expect(rows().map(row => row.id)).toEqual(first.map(row => row.id))
  expect(rows().map(row => row.revision)).toEqual([3, 3, 1])
  expect(db.query("SELECT count(*) n FROM outbox WHERE mention_id=?").get(first[0].id).n).toBe(3)
  db.run("UPDATE sources SET enabled=0")
  await hook(6, { message: { ...message, message_id: 99, text: sol } })
  expect(db.query("SELECT * FROM messages WHERE message_id='99'").get()).toBeNull()
  db.close()
})

test("普通接入不依赖 chat_member，退群服务消息仅可撤权，机器人离群或升权均暂停",async()=>{
  const {db,ctx,hook,message,post}=fixture()
  const change=(n,status)=>hook(n,{my_chat_member:{chat,new_chat_member:{status,user:{id:77}}}})
  const active=()=>scope(ctx).some(s=>s.id==="s2")
  const group={...chat,id:-1000002}
  expect(active()).toBeTrue()
  await hook(1,{message:{...message,chat:group,left_chat_member:{id:102}}})
  expect(active()).toBeFalse()
  await hook(2,{message:{...message,chat:group,new_chat_members:[{id:102}]}})
  await hook(3,{chat_member:{chat:group,new_chat_member:{status:"member",user:{id:102}}}})
  expect(active()).toBeFalse()
  expect((await post("/sources/s2/verify")).verified).toBeTrue()
  await change(5,"administrator")
  await change(4,"member")
  const ok=()=>db.query("SELECT bot_ok FROM chats WHERE id='c1'").get().bot_ok
  expect(ok()).toBe(0)
  await hook(6,{message:{...message,text:sol}})
  expect(db.query("SELECT * FROM messages").get()).toBeNull()
  await change(7,"member")
  expect(ok()).toBe(1)
  await change(8,"left")
  expect(ok()).toBe(0)
  await change(9,"member")
  expect(db.query("SELECT valid FROM members WHERE chat_id='c1'").get().valid).toBe(0)
  db.close()
})

test("普通机器人可用群管理名单核对群主，普通用户不能冒认群主",async()=>{
  const {db,ctx,hook,message,apply}=fixture()
  ctx.config.getChatMember=async(_,uid)=>uid==="77"?{status:"member"}:null
  ctx.config.getChatAdministrators=async()=>[{status:"creator",user:{id:101}},{status:"administrator",user:{id:102}}]
  const request=apply()
  const data={...message,chat:{...chat,id:-999},text:"/bind "+request.bindCode}
  const bound=()=>db.query("SELECT chat_id FROM requests WHERE id=?").get(request.id).chat_id
  await hook(1,{message:{...data,from:{id:102}}})
  expect(bound()).toBeNull()
  await hook(2,{message:data})
  expect(bound()).toBeTruthy()
  db.close()
})

test("demo verification, pause, leave, expiry, approved request and signal boundaries", async () => {
  const { db, ctx, post, apply } = fixture()
  await expect(post("/sources/s1/verify")).rejects.toMatchObject({ status: 404 })
  const verify = () => post("/sources/s6/verify")
  const first = await verify()
  ctx.now++
  expect((await verify()).since).toBe(first.since)
  const send = () => post("/demo/signal", { sourceId: "s6", chain: "ethereum", ca: evm })
  await expect(send()).rejects.toMatchObject({status:404})
  expect(db.query("SELECT 1 FROM monitors WHERE user_id='u2' AND source_id='s6'").get()).toBeNull()
  access({...ctx,method:"PUT",path:"/sources/s6/monitor",body:{enabled:true,version:1}})
  await send()
  expect(db.query("SELECT ca FROM mentions WHERE chat_id='c6'").get().ca).toBe(evm)
  await expect(post("/demo/signal", { sourceId: "s6", chain: "solana", ca: evm })).rejects.toMatchObject({ status: 422 })
  await post("/demo/leave", { sourceId: "s6" })
  await expect(send()).rejects.toMatchObject({ status: 404 })
  expect((await verify()).since).toBe(ctx.now)
  db.run("UPDATE monitors SET enabled=0 WHERE source_id='s6'")
  db.run("UPDATE members SET valid_until=0 WHERE chat_id='c6'")
  ctx.now++
  expect((await verify()).since).toBe(ctx.now)
  await expect(send()).rejects.toMatchObject({ status: 404 })
  const request = apply()
  expect(await post("/demo/bind", { requestId: request.id })).toEqual({ status: "pending" })
  await expect(post("/demo/bind", { requestId: request.id })).rejects.toMatchObject({ status: 404 })
  db.run("UPDATE requests SET status='approved' WHERE id='r1'")
  db.run("INSERT INTO sources VALUES('s7','c7','test','private',1,1,NULL)")
  expect((await post("/sources/s7/verify")).verified).toBeTrue()
  ctx.config.demo = false
  await expect(send()).rejects.toMatchObject({ status: 404 })
  db.close()
})

test("creator command, single use, separate logged-in confirmation and one chat for two requests", async () => {
  const { db, ctx, hook, message, post, apply } = fixture()
  ctx.config.getChatMember = async (_, user) => ({ status: user === "77" ? "member" : user === "101" ? "creator" : "member" })
  const request = apply()
  const command = { ...message, chat: { ...chat, id: -99 }, text: "/bind " + request.bindCode }
  await hook(1, { message: { ...command, sender_chat: chat } })
  await hook(2, { message: { ...command, from: { id: 102 } } })
  expect(db.query("SELECT * FROM chats WHERE telegram_id='-99'").get()).toBeNull()
  await hook(3, { message: command })
  await hook(4, { message: { ...command, chat: { ...chat, id: -98 } } })
  expect(db.query("SELECT * FROM chats WHERE telegram_id='-98'").get()).toBeNull()
  const path = "/bindings/" + request.id + "/confirm"
  await expect(post(path)).rejects.toMatchObject({ status: 403 })
  ctx.user = db.query("SELECT * FROM users WHERE id='u1'").get()
  expect(await post(path)).toEqual({ status: "pending" })
  await hook(5, { message: { ...command, text: "/bind " + apply().bindCode } })
  expect(db.query("SELECT count(DISTINCT chat_id) n FROM requests WHERE name='同名'").get().n).toBe(1)
  db.close()
})

test("expired binding ignored and failed live-mode checks invalidate membership without network", async () => {
  const { db, ctx, hook, message, post, apply } = fixture()
  const request = apply()
  db.run("UPDATE requests SET expires_at=0")
  ctx.config.demo = false
  ctx.config.getChatMember = async (_, user) => user === "77" ? { status: "member" } : null
  await hook(1, { message: { ...message, text: "/bind " + request.bindCode } })
  expect(db.query("SELECT chat_id FROM requests WHERE id=?").get(request.id).chat_id).toBeNull()
  expect(scope(ctx).some(s => s.id === "s2")).toBeTrue()
  expect((await post("/sources/s2/verify")).verified).toBeFalse()
  expect(scope(ctx).some(s => s.id === "s2")).toBeFalse()
  ctx.config.getChatMember = async (_, user) => ({ status: user === "77" ? "member" : "member" })
  expect((await post("/sources/s2/verify")).verified).toBeTrue()
  db.close()
})

test("编辑首次加入 CA 仍按原始发言时间，最后一个用途结束停止入库", async () => {
  const {db,hook,message} = fixture()
  await hook(1,{message:{...message,text:"hello"}})
  await hook(2,{edited_message:{...message,edit_date:message.date+120,text:sol}})
  expect(db.query("SELECT at FROM mentions WHERE message_id='42'").get().at).toBe(message.date*1000)
  db.run("UPDATE monitors SET enabled=0 WHERE source_id='s1'")
  await hook(3,{message:{...message,message_id:43,text:sol}})
  expect(db.query("SELECT * FROM messages WHERE message_id='43'").get()).toBeNull()
  db.run("UPDATE monitors SET enabled=1,since=? WHERE source_id='s1'",[message.date*1000+1])
  await hook(4,{edited_message:{...message,message_id:43,edit_date:message.date+200,text:sol}})
  expect(db.query("SELECT * FROM mentions WHERE message_id='43'").get()).toBeNull()
  db.close()
})

test("裸地址判链期间编辑或暂停监控，不补回旧信号", async () => {
  for (const action of ["edit","pause","resolve"]) {
    const {ctx,db,hook,message} = fixture()
    const result = Promise.withResolvers()
    const started = Promise.withResolvers()
    Object.assign(ctx.config,{demo:false,marketLive:true,identify:ca=>{
      started.resolve(ca)
      return result.promise
    }})
    db.query("INSERT OR REPLACE INTO quotes(chain,ca,symbol,cap,updated) VALUES(?,?,?,?,?)").run("ethereum",evm,"TEST",100,Date.now())
    await hook(50,{message:{...message,text:evm+" "+evm}})
    expect(await started.promise).toBe(evm)
    const rows = ()=>db.query("SELECT chain,ca FROM mentions WHERE message_id='42' AND removed=0").all()
    expect(rows()).toEqual([])
    if (action==="edit") await hook(51,{edited_message:{...message,text:"已更正"}})
    if (action==="pause") db.run("UPDATE monitors SET enabled=0")
    result.resolve({chain:"ethereum",ok:true})
    await Bun.sleep(0)
    expect(rows()).toEqual(action==="resolve" ? [{chain:"ethereum",ca:evm}] : [])
    db.close()
  }
})
