import {afterEach,expect,test} from "bun:test"
import {openDb,seed} from "./db.js"
import {createAlerts} from "./alerts.js"
import {projection} from "./projection.js"
import {access} from "./access.js"

const ca="0x"+"a".repeat(40)
const sol="So11111111111111111111111111111111111111112"
const databases=[]
afterEach(()=>databases.splice(0).forEach(db=>db.close()))

function fixture(){
  const db=openDb()
  databases.push(db)
  seed(db)
  db.exec(`DELETE FROM mentions;
    DELETE FROM quotes;
    INSERT OR REPLACE INTO monitors SELECT user_id,'s2',1,0,since FROM members WHERE chat_id='c2';`)
  const ctx={db,url:new URL("http://localhost/alerts/pull"),config:{demo:true},now:Date.now(),session:{id:"extension"},
    user:db.query("SELECT * FROM users WHERE id='u1'").get()}
  const alerts=createAlerts()
  return {db,ctx,
    get(path="/signals",query=""){
      return projection({...ctx,path,method:"GET",url:new URL("http://localhost"+path+query)})
    },
    pull(body={}){return alerts({...ctx,path:"/alerts/pull",method:"POST",body})},
    ack({deliveryId}){return alerts({...ctx,path:"/alerts/ack",method:"POST",body:{deliveryId}})},
    send(id,chain="bsc",chat="c2",mid=id){
      db.query("INSERT INTO mentions VALUES(?,?,?,?,?,'123','私人昵称',?,?,1,0)")
        .run(id,chat,mid,chain,chain==="solana"?sol:ca,ctx.now,ctx.now)
    }}
}

test("同群双路径按消息和链去重，公共匿名，撤公共保留私人，撤采集清空",()=>{
  const f=fixture()
  f.db.exec(`INSERT INTO sources VALUES('pub','c2','公共别名','public',1,1,NULL);
    INSERT INTO monitors VALUES('u1','pub',1,1,1)`)
  const base=f.pull()
  for(const chain of ["ethereum","bsc","solana"])f.send(chain,chain,"c2","same")
  for(let i=0;i<100;i++)f.send("hidden"+i,"bsc","c7")
  const data=f.get("/boards")
  expect(data.stats).toEqual({mentions:3,tokens:3,sources:1,people:1})
  expect(data.events.every(e=>e.visibility==="private"&&e.status==="unavailable")).toBe(true)
  expect(f.get("/tokens/bsc/"+ca).discussion.events).toHaveLength(1)
  const pub=f.get("/signals","?source=public")
  expect(pub.events).toHaveLength(3)
  expect(pub.events.every(e=>e.actor==="匿名成员"&&e.actorId===null)).toBe(true)
  expect(f.get("/search","?source=public&q=私人昵称").events).toEqual([])
  const batch=f.pull(base)
  expect(batch.events.map(e=>e.eventId).sort()).toEqual(data.events.map(e=>e.id).sort())
  f.db.run("UPDATE sources SET revoked_at=1 WHERE id='pub'")
  expect(f.get().events).toEqual(data.events)
  expect(f.get("/signals","?source=public").events).toEqual([])
  f.db.run("UPDATE chats SET revoked_at=1 WHERE id='c2'")
  expect(f.get().items).toEqual([])
  expect(f.pull(batch)).toMatchObject({reset:true,events:[]})
})

test("暂停与恢复隔离用户，编辑新增 CA 不越过原消息边界",()=>{
  const f=fixture()
  f.send("before")
  f.db.run("UPDATE monitors SET enabled=0 WHERE user_id='u1' AND source_id='s2'")
  f.ctx.now++
  f.send("paused")
  expect(f.get().events).toEqual([])
  f.ctx.user=f.db.query("SELECT * FROM users WHERE id='u2'").get()
  expect(f.get().events).toHaveLength(2)
  f.ctx.user=f.db.query("SELECT * FROM users WHERE id='u1'").get()
  f.ctx.now++
  f.db.query("UPDATE monitors SET enabled=1,since=? WHERE user_id='u1' AND source_id='s2'").run(f.ctx.now)
  const base=f.pull()
  f.db.run("UPDATE mentions SET removed=1 WHERE id='before'")
  f.send("edit","ethereum","c2","before")
  f.send("after")
  expect(f.get().events).toHaveLength(1)
  expect(f.get("/search","?chain=ethereum").events).toEqual([])
  expect(f.pull(base).events.map(e=>e.chain)).toEqual(["bsc"])
})

test("短断重试仅回放未确认修订，过期丢弃，关闭一站仍保留列表",()=>{
  const f=fixture()
  access({...f.ctx,path:"/preferences",method:"PATCH",body:{version:1,prefs:{alerts:{gmgn:false}}}})
  const base=f.pull()
  f.send("old")
  f.ctx.now+=22000
  f.send("new")
  f.ctx.now+=9000
  const batch=f.pull(base)
  expect(batch.prefs.sites).toEqual(["debot"])
  expect(f.get().events).toHaveLength(2)
  expect(batch.events).toHaveLength(1)
  expect(f.pull(base).events).toEqual(batch.events)
  f.ack(batch)
  expect(f.pull(base).events).toEqual([])
  f.db.query("UPDATE mentions SET removed=1,revision=2,received=? WHERE id='new'").run(f.ctx.now)
  expect(f.pull(base).events).toMatchObject([{eventId:batch.events[0].eventId,revision:2,operation:"retract"}])
})

test("设备、身份和验证到期均隔离旧游标与确认",()=>{
  const f=fixture()
  const base=f.pull()
  f.send("one")
  const batch=f.pull(base)
  f.ctx.session={id:"other"}
  expect(f.pull(base)).toMatchObject({reset:true,events:[]})
  expect(()=>f.ack(batch)).toThrow("投递已失效")
  f.ctx.session={id:"extension"}
  f.db.query("UPDATE members SET valid_until=? WHERE user_id='u1' AND chat_id='c2'").run(f.ctx.now)
  expect(()=>f.ack(batch)).toThrow("投递已失效")
  expect(f.get().events).toEqual([])
  const reset=f.pull(base)
  expect(reset).toMatchObject({reset:true,events:[]})
  f.ctx.user=f.db.query("SELECT * FROM users WHERE id='u2'").get()
  expect(f.pull(reset)).toMatchObject({reset:true,events:[]})
})

test("无显式监控、降档自动暂停均清除信号和旧投递",()=>{
  const f=fixture()
  const base=f.pull()
  f.send("one")
  const batch=f.pull(base)
  f.db.run("DELETE FROM monitors WHERE user_id='u1' AND source_id='s2'")
  expect(f.get().events).toEqual([])
  expect(f.pull(batch)).toMatchObject({reset:true,events:[]})
  f.db.query("INSERT INTO monitors VALUES('u1','s2',1,0,?)").run(f.ctx.now)
  const resumed=f.pull()
  f.send("two")
  const next=f.pull(resumed)
  expect(next.events).toHaveLength(1)
  f.db.run("UPDATE quota_plans SET capacity=1 WHERE plan='free'")
  f.db.query("UPDATE users SET vip_until=? WHERE id='u1'").run(f.ctx.now)
  expect(f.pull(next)).toMatchObject({reset:true,events:[]})
  expect(()=>f.ack(next)).toThrow("投递已失效")
  expect(f.get().events).toEqual([])
})

test("总开关关闭期间不补弹，重新开启只建基线",()=>{
  const f=fixture()
  const base=f.pull()
  const toggle=(version,alertsEnabled)=>access({...f.ctx,path:"/preferences",method:"PATCH",body:{version,prefs:{alertsEnabled}}})
  toggle(1,false)
  const off=f.pull(base)
  expect(off).toMatchObject({reset:true,prefs:{enabled:false},events:[]})
  f.send("silent")
  expect(f.get().events).toHaveLength(1)
  toggle(2,true)
  const on=f.pull(off)
  expect(on).toMatchObject({reset:true,prefs:{enabled:true},events:[]})
  f.send("live")
  expect(f.pull(on).events).toHaveLength(1)
})

test("老消息刚发生撤回，仍按本次修订时间同步",()=>{
  const f=fixture()
  f.send("old")
  f.ctx.now+=180000
  const base=f.pull()
  expect(base.events).toEqual([])
  f.db.query("UPDATE mentions SET removed=1,revision=2,received=? WHERE id='old'").run(f.ctx.now)
  const batch=f.pull(base)
  expect(batch.events).toMatchObject([{operation:"retract",revision:2}])
  expect(f.get().events).toEqual([])
  f.ack(batch)
  expect(f.pull(base).events).toEqual([])
})

test("同一合约的榜单、实时流和详情使用相同分歧标记，行情恢复时清除",()=>{
  const {db,send,get}=fixture()
  send("dispute")
  for(const dispute of ["cap","price","both",null]){
    db.query("INSERT OR REPLACE INTO quotes(chain,ca,symbol,cap,updated,dispute) VALUES(?,?,?,?,?,?)")
      .run("bsc",ca,"TEST",12345,Date.now(),dispute)
    const board=get()
    const detail=get("/tokens/bsc/"+ca)
    for(const row of [board.events[0],board.items[0],detail.market,detail.discussion.events[0]]){
      expect(row.cap).toBe(12345)
      expect(row.dispute).toBe(dispute)
      if(dispute) expect(row.notice).toContain("差异超过 20%")
      else expect(row.notice).toBeNull()
    }
  }
})

test('Telegram 时间领先时游标保留待投递消息，其他链不阻塞，确认后重试不重复',()=>{
  const f=fixture()
  const base=f.pull()
  f.send('future','solana')
  f.db.run('UPDATE mentions SET at=at+1083')
  f.send('ready','ethereum')
  const first=f.pull(base)
  expect(first.events.map(e=>e.chain)).toEqual(['ethereum'])
  expect(f.get().events.map(e=>e.chain)).toEqual(['ethereum'])
  f.ack(first)
  f.ctx.now+=1000
  const next=f.pull(first)
  expect(next.events).toEqual([])
  f.ctx.now+=83
  const due=f.pull(next)
  expect(due.events.map(e=>e.chain)).toEqual(['solana'])
  expect(f.pull(first).events).toEqual(due.events)
  expect(f.pull(due).events).toEqual([])
  f.ack(due)
  expect(f.pull(base).events).toEqual([])
  expect(f.pull(next).events).toEqual([])
})

test('等待时间差期间撤权、过期或撤回，不能弹出原消息',()=>{
  for(const action of ['revoke','expire','remove']){
    const f=fixture()
    const base=f.pull()
    f.send('future')
    f.db.run('UPDATE mentions SET at=at+79')
    const early=f.pull(base)
    expect(early.events).toEqual([])
    if(action==='revoke')f.db.run("UPDATE chats SET revoked_at=1 WHERE id='c2'")
    if(action==='remove')f.db.run('UPDATE mentions SET removed=1,revision=2')
    f.ctx.now+=action==='expire'?30001:80
    const later=f.pull(early)
    expect(later.events.map(e=>e.operation)).toEqual(action==='remove'?['retract']:[])
    expect(f.pull(later).events).toEqual([])
  }
})

test("行情晚到只更新原弹窗，跨链、撤权和已关闭的卡片不能重放",()=>{
  const f=fixture()
  const base=f.pull()
  f.send("late")
  const first=f.pull(base)
  f.ack(first)
  const save=f.db.query("INSERT INTO quotes(chain,ca,symbol,cap,updated) VALUES(?,?,?,?,?)")
  save.run("ethereum",ca,"OTHER",1234,f.ctx.now)
  const wait=f.pull(first)
  expect(wait.quotes).toEqual([])
  save.run("bsc",ca,"REAL",2000,f.ctx.now)
  const fresh=f.pull(wait)
  expect(fresh.events).toEqual([])
  expect(fresh.deliveryId).toBeNull()
  expect(fresh.quotes).toEqual([{eventId:first.events[0].eventId,revision:1,quote:{symbol:"REAL",cap:2000,observedAtMs:f.ctx.now}}])
  expect(f.pull(fresh).quotes).toEqual([])
  f.db.run("UPDATE chats SET revoked_at=1 WHERE id='c2'")
  expect(f.pull(wait)).toMatchObject({reset:true,events:[],quotes:[]})
})
