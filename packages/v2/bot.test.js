import { createAlerts } from "./alerts.js"
import { expect, test } from "bun:test"
import { openDb, seed } from "./db.js"
import { ingest, renewMembers } from "./ingest.js"
import { intents } from "./bot.js"
import { access, quota, scope } from "./access.js"

function setup(actor = 102) {
  const db = openDb()
  seed(db)
  const sent = []
  const state = { self:"member", member:"member", privacy:false, fails:0 }
  const config = {
    demo:true, botId:"77", botUrl:"https://t.me/RadarTestBot", webhookSecret:"fixture",
    codeSecret:"fixture", features:{},
    telegram: async (method, params) => {
      if (method === "getMe") return { id:77, can_read_all_group_messages:!state.privacy }
      if (method === "getChatMember") {
        const status = params.user_id === 77 ? state.self : state.member
        return status ? {status,user:{id:params.user_id}} : null
      }
      if (method === "sendMessage") {
        if (state.fails > 0) {
          state.fails--
          throw Error("offline")
        }
        sent.push(params)
        return {message_id:sent.length}
      }
      return true
    }
  }
  let time = 0
  const ctx = { db,config,get now(){return time || Date.now()}, set now(value){time=value},user:db.query("SELECT * FROM users WHERE telegram_id=?").get(String(actor)),
    req:new Request("http://localhost",{headers:{"X-Telegram-Bot-Api-Secret-Token":"fixture"}}) }
  let seq = 0
  const hook = (body,n=++seq) => ingest({...ctx,user:null,path:"/telegram/webhook",method:"POST",body:{update_id:n,...body}})
  const chat = {type:"private",id:actor}
  const dm = (text,extra={}) => hook({message:{chat,from:{id:actor},text,...extra}})
  const tap = (data,key=crypto.randomUUID()) => hook({callback_query:{id:key,data,from:{id:actor},message:{chat}}})
  const last = () => sent.at(-1)
  const pick = () => last().reply_markup.keyboard[0][0].request_chat
  const choose = (chat_id,request_id=pick().request_id) => dm("",{chat_shared:{chat_id,request_id,title:"私群"}})
  const group = (id,text,extra={}) => ({message_id:seq+1,date:Math.floor(ctx.now/1000),chat:{type:"supergroup",id},from:{id:actor},text,...extra})
  const get = (id,method="GET") => intents({...ctx,path:"/group-intents/"+id,method})
  const create = (mode="reuse") => intents({...ctx,path:"/group-intents",method:"POST",body:{mode}})
  return {ctx,db,config,state,sent,hook,dm,tap,last,pick,choose,group,get,create}
}

test("私聊注册、分端设备码、回调去重、发送重试、群内不回显",async()=>{
  const f=setup(888)
  await f.dm("/start")
  await f.dm("/start")
  expect(f.last().text).toContain("0 / 3")
  expect(f.last().reply_markup.inline_keyboard.map(r=>r.length)).toEqual([2,2,2,2])
  expect(f.db.query("SELECT count(*) n FROM users WHERE telegram_id='888'").get().n).toBe(1)
  f.state.fails=1
  await f.tap("web","once")
  expect(f.last().text).toMatch(/工作台绑定码 \d{8}/)
  await f.tap("web","once")
  await f.tap("extension")
  expect(f.db.query("SELECT count(*) n FROM device_codes").get().n).toBe(2)
  expect(f.sent.length).toBe(4)
  await f.hook({message:f.group(-1000001,"/web")})
  expect(f.last().text).toBe("请在机器人私聊中操作。")
  await f.tap("alerts")
  await f.tap(f.last().reply_markup.inline_keyboard[0][0].callback_data)
  expect(f.last().reply_markup.inline_keyboard[0][0].text).toBe("开启提醒")
  await f.tap("redeem")
  await f.dm("DEMO-2026")
  expect(f.last().text).toContain("兑换成功")
  f.db.close()
})

test("本人深链、取消和过期、选群回执不可跨人或重复消费",async()=>{
  const f=setup()
  const first=f.create()
  expect(first.botUrl).toBe(f.config.botUrl+"?start="+first.intentId)
  expect(()=>intents({...f.ctx,user:{...f.ctx.user,id:"u1"},method:"GET",path:"/group-intents/"+first.intentId})).toThrow()
  expect(f.get(first.intentId,"DELETE").state).toBe("cancelled")
  const row=f.create()
  await f.dm("/start "+row.intentId)
  const picker=f.pick()
  expect(picker).toMatchObject({chat_is_channel:false,bot_is_member:true})
  await f.hook({message:{chat:{id:101,type:"private"},from:{id:101},chat_shared:{chat_id:-1000003,request_id:picker.request_id}}})
  expect(f.get(row.intentId).state).toBe("pending")
  await Promise.all([f.choose(-1000003,picker.request_id),f.choose(-1000001,picker.request_id)])
  expect(f.get(row.intentId).state).toBe("active")
  expect(quota(f.ctx).used).toBe(2)
  const other=f.create()
  f.ctx.now=other.expiresAt
  expect(f.get(other.intentId).state).toBe("expired")
  f.db.close()
})

test("首次邀请仅登记候选；无依据不采集，许可明确才创建唯一来源",async()=>{
  const f=setup()
  await f.hook({my_chat_member:{chat:{id:-88,type:"group"},from:{id:765},new_chat_member:{status:"member",user:{id:77}}}})
  const chat=()=>f.db.query("SELECT * FROM chats WHERE telegram_id='-88'").get()
  expect(chat()).toBeNull()
  await f.tap("invite")
  expect(f.pick().bot_is_member).toBeUndefined()
  await f.choose(-88)
  expect(chat()).toBeNull()
  expect(quota(f.ctx).used).toBe(1)
  f.db.query("INSERT INTO bot_permits VALUES('-88','777',?,'offline agreement',NULL)").run(f.ctx.now-1000)
  await f.tap("invite")
  await f.choose(-88)
  expect(chat().owner_id).toBe("777")
  expect(quota(f.ctx).used).toBe(2)
  await f.tap("reuse")
  await f.choose(-88)
  expect(quota(f.ctx).used).toBe(2)
  f.db.run("UPDATE bot_permits SET revoked_at=1")
  expect(quota(f.ctx).used).toBe(1)
  f.db.close()
})

test("挑战只接受同群本人新消息，明确离群和超时使旧挑战失效",async()=>{
  const f=setup()
  f.state.member=null
  const challenge=async()=>{
    await f.tap("reuse")
    await f.choose(-1000003)
    return f.last().text.split("\n").at(-1)
  }
  const command=await challenge()
  expect(command).toMatch(/^\/verify@RadarTestBot [a-f0-9]{32}$/)
  const msg=f.group(-1000003,command)
  for(const extra of [{from:{id:101}},{sender_chat:{}},{forward_origin:{}},{chat:{type:"group",id:-1000002}},{via_bot:{}}])
    await f.hook({message:{...msg,...extra}})
  await f.hook({edited_message:msg})
  expect(quota(f.ctx).used).toBe(1)
  await f.hook({message:msg})
  expect(quota(f.ctx).used).toBe(2)
  await f.hook({message:{...msg,text:"",left_chat_member:{id:102}}})
  await f.hook({message:msg})
  expect(quota(f.ctx).used).toBe(1)
  const stale=await challenge()
  f.state.member="left"
  await f.hook({message:f.group(-1000003,stale)})
  f.state.member=null
  await f.hook({message:f.group(-1000003,stale)})
  const expired=await challenge()
  f.ctx.now+=300001
  await f.hook({message:f.group(-1000003,expired)})
  expect(quota(f.ctx).used).toBe(1)
  expect(f.db.query("SELECT * FROM messages").get()).toBeNull()
  f.db.close()
})

test("续验保持起点；不确定暂停；不能仅靠验证恢复；隐私模式撤权",async()=>{
  const f=setup()
  const due=()=>f.db.query("UPDATE members SET valid_until=? WHERE user_id='u2' AND chat_id='c2'").run(Date.now()+50000)
  const before=scope(f.ctx)[0].since
  due()
  await renewMembers(f.db,f.config)
  expect(scope(f.ctx)[0].since).toBe(before)
  expect(f.db.query("SELECT valid_until FROM members WHERE user_id='u2'").get().valid_until).toBeGreaterThan(Date.now()+250000)
  due()
  f.state.member=null
  await renewMembers(f.db,f.config)
  expect(quota(f.ctx).used).toBe(0)
  const result=await ingest({...f.ctx,path:"/sources/s2/verify",method:"POST"})
  expect(result.state).toBe("pending_challenge")
  await f.hook({message:f.group(-1000002,f.last().text.split("\n").at(-1))})
  expect(quota(f.ctx).used).toBe(0)
  f.state.member="member"
  await f.tap("reuse")
  await f.choose(-1000002)
  expect(quota(f.ctx).used).toBe(1)
  f.state.privacy=true
  due()
  await renewMembers(f.db,f.config)
  expect(quota(f.ctx).used).toBe(0)
  expect(f.db.query("SELECT bot_ok FROM chats WHERE id='c2'").get().bot_ok).toBe(0)
  f.db.close()
})

test("开关封闭菜单、领码、插件、选群及配额入口；满额不发邀请",async()=>{
  const f=setup()
  f.config.features={menu:false}
  await f.dm("/start")
  expect(f.sent).toHaveLength(0)
  f.config.features={codes:false,groups:false}
  await f.tap("web")
  await f.tap("reuse")
  expect(()=>f.create()).toThrow()
  f.config.features={extension:false}
  await f.tap("extension")
  expect(f.db.query("SELECT 1 FROM device_codes").get()).toBeNull()
  f.db.run("UPDATE quota_plans SET capacity=1 WHERE plan='free'")
  await f.tap("invite")
  expect(f.last().text).toContain("名额已满")
  f.config.features={quota:false}
  await expect(f.dm("/start")).rejects.toMatchObject({status:503})
  expect(()=>f.create()).toThrow()
  f.db.close()
})

test("选群前有余量、提交时已满，不超额也不泄漏未验证群名",async()=>{
  const f=setup()
  const row=f.create()
  await f.dm("/start "+row.intentId)
  f.db.run("UPDATE quota_plans SET capacity=1 WHERE plan='free'")
  await f.choose(-1000003)
  expect(f.get(row.intentId)).toMatchObject({state:"failed",reason:"QUOTA_FULL"})
  expect(f.last().text).not.toContain("深海")
  expect(quota(f.ctx).used).toBe(1)
  expect(f.db.query("SELECT 1 FROM members WHERE chat_id='c3' AND user_id='u2'").get()).toBeNull()
  f.db.close()
})

test("退群事件立即作废未消费挑战；已消费回调发送失败不再签发",async()=>{
  const f=setup()
  f.state.member=null
  const row=f.create()
  await f.dm("/start "+row.intentId)
  await f.choose(-1000003)
  const text=f.last().text.split("\n").at(-1)
  await f.hook({message:f.group(-1000003,"",{left_chat_member:{id:102}})})
  await f.hook({message:f.group(-1000003,text)})
  expect(f.get(row.intentId).state).toBe("failed")
  expect(quota(f.ctx).used).toBe(1)
  f.state.fails=2
  await f.tap("web","repeated")
  await f.tap("web","repeated")
  expect(f.db.query("SELECT count(*) n FROM device_codes").get().n).toBe(1)
  expect(f.db.query("SELECT target FROM audit WHERE action='send.failed'").get().target).toBe("sendMessage")
  f.db.close()
})

test("账号停用后重启服务，旧选择与验证命令均失效",async()=>{
  const f=setup()
  f.state.member=null
  const row=f.create()
  await f.dm("/start "+row.intentId)
  const request=f.pick().request_id
  await f.choose(-1000003)
  const command=f.last().text.split("\n").at(-1)
  f.db.exec("UPDATE users SET disabled=1 WHERE id='u2'; UPDATE users SET disabled=0 WHERE id='u2';")
  expect(f.get(row.intentId).state).toBe("cancelled")
  await f.hook({message:f.group(-1000003,command)})
  await f.choose(-1000003,request)
  expect(quota(f.ctx).used).toBe(0)
  const next=f.create()
  f.db.exec("UPDATE services SET enabled=0 WHERE id='bot'; UPDATE services SET enabled=1 WHERE id='bot';")
  expect(f.get(next.intentId).state).toBe("cancelled")
  f.db.close()
})

test("短暂续验故障保持原凭证和提醒游标，限流退避，恢复只续期",async()=>{
  const f=setup()
  const end=Date.now()+70000
  f.db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(end)
  const me=()=>access({...f.ctx,path:"/me",method:"GET"})
  const source=()=>access({...f.ctx,path:"/sources",method:"GET"}).items.find(s=>s.id==="s2")
  const before=me()
  const alerts=createAlerts()
  const pull=body=>alerts({...f.ctx,path:"/alerts/pull",url:new URL("http://localhost"),session:{id:"worker"},method:"POST",body})
  const base=pull({})
  const telegram=f.config.telegram
  f.config.telegram=async (method,params)=>{
    if(params?.user_id===102)throw Object.assign(Error("sensitive"),{status:429,retry:45})
    return telegram(method,params)
  }
  await Promise.all([renewMembers(f.db,f.config),renewMembers(f.db,f.config)])
  await renewMembers(f.db,f.config)
  expect(source()).toMatchObject({enabled:true,validUntil:end,retry:{stage:"member",cause:"rate_limit",attempts:1}})
  expect(source().retry.nextAt).toBeGreaterThanOrEqual(end-25000)
  expect(me().monitoring).toEqual({paused:0,retrying:0})
  f.db.run("UPDATE monitor_retry SET next_at=0")
  await renewMembers(f.db,f.config)
  expect(me().monitoring.retrying).toBe(1)
  expect(me().accessVersion).toBe(before.accessVersion)
  expect(access({...f.ctx,user:{id:"u1"},path:"/me",method:"GET"}).monitoring.retrying).toBe(0)
  await f.hook({message:f.group(-1000002,"So11111111111111111111111111111111111111112")})
  const during=pull(base)
  expect(during).toMatchObject({reset:false,monitoring:{retrying:1}})
  expect(during.events.map(e=>e.chain)).toEqual(["solana"])
  f.config.telegram=telegram
  f.db.run("UPDATE monitor_retry SET next_at=0")
  await renewMembers(f.db,f.config)
  expect(source().retry).toBeNull()
  expect(source().validUntil).toBeGreaterThan(end)
  expect(pull(during)).toMatchObject({reset:false,events:[],monitoring:{paused:0,retrying:0}})
  expect(JSON.stringify(f.db.query("SELECT * FROM audit").all())).not.toContain("sensitive")
  f.db.close()
})

test("临时超时绝不延长证明，到期中断，重验不自动重开，暂停期不采集",async()=>{
  const f=setup()
  const telegram=f.config.telegram
  f.config.telegram=async()=>{throw Object.assign(Error(),{name:"TimeoutError"})}
  f.db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(Date.now()+60000)
  await renewMembers(f.db,f.config)
  expect(f.db.query("SELECT stage,cause FROM monitor_retry").get()).toEqual({stage:"identity",cause:"timeout"})
  f.db.run("UPDATE members SET valid_until=0 WHERE user_id='u2'")
  await renewMembers(f.db,f.config)
  const me=()=>access({...f.ctx,path:"/me",method:"GET"})
  expect(me().monitoring.paused).toBe(1)
  expect(me().quota.used).toBe(0)
  expect(f.db.query("SELECT * FROM monitor_retry").get()).toBeNull()
  f.config.telegram=telegram
  await ingest({...f.ctx,path:"/sources/s2/verify",method:"POST"})
  expect(me().quota.used).toBe(0)
  expect(me().monitoring.paused).toBe(1)
  expect(scope(f.ctx)).toEqual([])
  access({...f.ctx,path:"/sources/s2/monitor",method:"PUT",body:{enabled:true}})
  expect(me().monitoring.paused).toBe(0)
  access({...f.ctx,path:"/sources/s2/monitor",method:"PUT",body:{enabled:false}})
  expect(me().monitoring.paused).toBe(0)
  f.db.close()
})

test("明确离群立即停用，过时的续验响应不能覆盖手动暂停",async()=>{
  const f=setup()
  f.db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(Date.now()+55000)
  const telegram=f.config.telegram
  f.config.telegram=async(method,params)=>{
    if(params?.user_id===102)access({...f.ctx,path:"/sources/s2/monitor",method:"PUT",body:{enabled:false}})
    return telegram(method,params)
  }
  await renewMembers(f.db,f.config)
  expect(quota(f.ctx).used).toBe(0)
  f.config.telegram=telegram
  access({...f.ctx,path:"/sources/s2/monitor",method:"PUT",body:{enabled:true}})
  f.state.member="left"
  await renewMembers(f.db,f.config)
  expect(quota(f.ctx).used).toBe(0)
  expect(access({...f.ctx,path:"/me",method:"GET"}).monitoring.paused).toBe(1)
  f.db.close()
})

test("18 位用户同时续验，两批复用机器人检查，但逐人验证并隔离离群者",async()=>{
  const f=setup()
  const now=Date.now()
  for(let i=0;i<18;i++){
    const id="fixture"+i
    f.db.query("INSERT INTO users(id,name,telegram_id,role,vip_from,vip_until) VALUES(?,?,?,'user',0,0)").run(id,id,String(950+i))
    f.db.query("INSERT INTO members(user_id,chat_id,valid,since,valid_until) VALUES(?,'c2',1,?,?)").run(id,now-240000,now+14000)
    f.db.query("INSERT INTO monitors VALUES(?,'s2',1,0,?)").run(id,now-240000)
  }
  const telegram=f.config.telegram
  const calls={identity:0,bot:0,member:0}
  f.config.telegram=async(method,p)=>{
    if(method==="getMe")calls.identity++
    if(method==="getChatMember")calls[p.user_id===77?"bot":"member"]++
    if(p?.user_id===955)return {status:"left",user:{id:955}}
    return telegram(method,p)
  }
  await renewMembers(f.db,f.config)
  expect(calls).toEqual({identity:2,bot:2,member:18})
  expect(f.db.query("SELECT count(*) n FROM members WHERE user_id LIKE 'fixture%' AND valid AND valid_until>?").get(now+15000).n).toBe(17)
  expect(f.db.query("SELECT user_id FROM monitors WHERE user_id LIKE 'fixture%' AND NOT enabled").all()).toEqual([{user_id:"fixture5"}])
  f.db.close()
})

test("续验期间收到明确离群事件时，后到的成功结果不能恢复原权限",async()=>{
  const f=setup()
  f.db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(Date.now()+55000)
  const telegram=f.config.telegram
  f.config.telegram=async(method,p)=>{
    if(p?.user_id===102)await f.hook({message:f.group(-1000002,"",{left_chat_member:{id:102}})})
    return telegram(method,p)
  }
  await renewMembers(f.db,f.config)
  expect(scope(f.ctx)).toEqual([])
  expect(access({...f.ctx,path:"/me",method:"GET"}).monitoring.paused).toBe(1)
  expect(f.db.query("SELECT valid FROM members WHERE user_id='u2'").get().valid).toBe(0)
  f.db.close()
})
