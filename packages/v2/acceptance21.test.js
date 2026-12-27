import {afterEach,expect,test} from "bun:test"
import {issueCode} from "./auth.js"
import {openDb,sample,seed} from "./db.js"
import {createHandler} from "./server.js"

const databases=[]
afterEach(()=>databases.splice(0).forEach(db=>db.close()))

function fixture(){
  const db=openDb()
  databases.push(db)
  seed(db)
  db.run("DELETE FROM mentions")
  const config={origin:"https://radar.test",extensionOrigin:"chrome-extension://"+"a".repeat(32),
    codeSecret:crypto.randomUUID(),marketLive:false,demo:false}
  const handle=createHandler(db,config)
  function code(id,target){
    return issueCode({db,config,now:Date.now(),user:db.query("SELECT * FROM users WHERE id=?").get(id)},target)
  }
  async function request(path,headers,{method="GET",body,key}={}){
    const h=new Headers(headers)
    h.set("X-Radar","v2")
    if(body)h.set("Content-Type","application/json")
    if(key)h.set("Idempotency-Key",key)
    const response=await handle(new Request(config.origin+"/api/v2"+path,{method,headers:h,body:JSON.stringify(body)}))
    return {status:response.status,headers:response.headers,data:await response.json()}
  }
  function exchange(value,target,key=crypto.randomUUID(),origin=target==="web"?config.origin:config.extensionOrigin){
    return request("/auth/code/exchange",{origin},{method:"POST",key,body:{code:value,target,deviceName:"T8 "+target}})
  }
  async function login(id,target){
    const result=await exchange(code(id,target),target)
    expect(result.status).toBe(200)
    const cookie=result.headers.get("set-cookie")
    if(target==="web"){
      expect(cookie).toContain("HttpOnly")
      expect(result.data.token).toBeUndefined()
    }else{
      expect(cookie).toBeNull()
      expect(result.headers.get("access-control-allow-origin")).toBe(config.extensionOrigin)
      expect(result.data.token).toBeString()
    }
    const headers=target==="web"?{origin:config.origin,cookie:cookie.split(";")[0]}:
      {origin:config.extensionOrigin,authorization:"Bearer "+result.data.token}
    return async (path,options={})=>{
      const res=await request(path,headers,options)
      if(options.race && res.status===409){
        expect(res.data.code).toBe("QUOTA_FULL")
        return res.data
      }
      expect([path,res.status,res.data.code]).toEqual([path,options.status??200,options.error])
      return res.data
    }
  }
  return {db,code,exchange,login}
}

function monitor(client,item,enabled,key){
  return client("/sources/"+item.id+"/monitor",{method:"PUT",key,body:{enabled,version:item.version}})
}

test("E03 设备码拒绝错端、未登记来源、过期及并发重放",async()=>{
  const f=fixture()
  const ext=f.code("u2","extension")
  expect((await f.exchange(ext,"web")).status).toBe(422)
  expect((await f.exchange(ext,"extension","wrong","chrome-extension://"+"b".repeat(32))).status).toBe(403)
  const results=await Promise.all([f.exchange(ext,"extension","first"),f.exchange(ext,"extension","first")])
  expect(results.map(r=>r.status).sort()).toEqual([200,422])
  expect(results.find(r=>r.status===422).data.code).toBe("CODE_INVALID")
  const expired=f.code("u2","web")
  f.db.query("UPDATE device_codes SET issued_at=?,expires_at=? WHERE target='web'").run(Date.now()-300000,Date.now())
  expect((await f.exchange(expired,"web")).status).toBe(422)
  expect(f.db.query("SELECT kind,user_id FROM sessions").all()).toEqual([{kind:"extension",user_id:"u2"}])
})

test("E05/E18 工作台只撤本人插件，旧令牌、游标与未确认批次失效",async()=>{
  const f=fixture()
  const desk=await f.login("u2","web")
  const plugin=await f.login("u2","extension")
  const other=await f.login("u1","web")
  const me=await desk("/me")
  expect(me.id).toBe("u2")
  expect(await plugin("/me")).toEqual(me)
  const devices=(await desk("/devices")).items
  expect(devices).toHaveLength(2)
  expect(devices.find(d=>d.current).kind).toBe("web")
  const device=devices.find(d=>d.kind==="extension")
  expect(device.current).toBe(false)
  const path="/devices/"+device.id
  await other(path,{method:"DELETE",status:404,error:"SOURCE_UNAVAILABLE"})
  const base=await plugin("/alerts/pull",{method:"POST",body:{}})
  sample(f.db,1,Date.now())
  const batch=await plugin("/alerts/pull",{method:"POST",body:base})
  expect(batch.events).toHaveLength(1)
  expect(batch.deliveryId).toBeString()
  await desk(path,{method:"DELETE"})
  const denied={status:401,error:"SESSION_EXPIRED"}
  for(const route of ["/me","/signals","/sources"])await plugin(route,denied)
  await plugin("/alerts/pull",{...denied,method:"POST",body:base})
  await plugin("/alerts/ack",{...denied,method:"POST",body:{deliveryId:batch.deliveryId}})
  expect((await desk("/devices")).items).toHaveLength(1)
  expect((await desk("/signals")).events).toHaveLength(1)
  const rebound=await f.login("u2","extension")
  expect(await rebound("/alerts/pull",{method:"POST",body:base})).toMatchObject({reset:true,events:[]})
  f.db.run("UPDATE users SET disabled=1 WHERE id='u2'")
  await desk("/me",denied)
  await rebound("/me",denied)
  expect((await other("/me")).id).toBe("u1")
})

test("E11 同群两人独立暂停、历史边界、恢复和跨端提醒",async()=>{
  const f=fixture()
  const a=await f.login("u2","web")
  const ext=await f.login("u2","extension")
  const b=await f.login("u1","web")
  const base=await ext("/alerts/pull",{method:"POST",body:{}})
  sample(f.db,0,Date.now()-2000)
  sample(f.db,1,Date.now()-1000)
  const first=await a("/signals")
  expect(first.events.map(e=>e.sourceId)).toEqual(["s2"])
  expect((await ext("/signals")).events).toEqual(first.events)
  expect((await b("/signals")).events).toHaveLength(2)
  const before=await a("/sources")
  expect(before.accessVersion).toBe(first.accessVersion)
  const paused=await monitor(a,before.items.find(s=>s.id==="s2"),false,"pause")
  expect(paused.quota.used).toBe(0)
  expect(paused.accessVersion).not.toBe(first.accessVersion)
  expect(await ext("/alerts/pull",{method:"POST",body:base})).toMatchObject({reset:true,events:[]})
  expect((await ext("/boards")).items).toEqual([])
  const event=first.events[0]
  expect((await a("/tokens/"+event.chain+"/"+event.ca)).discussion.events).toEqual([])
  expect((await a("/search?q="+event.ca)).events).toEqual([])
  sample(f.db,1,Date.now())
  expect((await b("/signals?source=s2")).events).toHaveLength(2)
  // Let the millisecond containing the paused message finish before resuming.
  await Bun.sleep(2)
  const resumed=await monitor(a,(await a("/sources")).items.find(s=>s.id==="s2"),true,"resume")
  expect(resumed.quota.used).toBe(1)
  expect((await ext("/signals")).events).toEqual([])
  const fresh=await ext("/alerts/pull",{method:"POST",body:base})
  expect(fresh).toMatchObject({reset:true,events:[],accessVersion:resumed.accessVersion})
  sample(f.db,1,Date.now())
  const current=await a("/signals")
  expect(current.events).toHaveLength(1)
  const batch=await ext("/alerts/pull",{method:"POST",body:fresh})
  expect(batch.events.map(e=>e.eventId)).toEqual([current.events[0].id])
  expect((await b("/signals?source=s2")).events).toHaveLength(3)
})

test("E10 两台设备从 2/3 并发争最后名额，幂等重放不重复开启或扣额",async()=>{
  const f=fixture()
  f.db.exec(`INSERT INTO members SELECT 'u2',chat_id,valid,since,valid_until,update_id FROM members
      WHERE user_id='u1' AND chat_id IN ('c1','c3');
    INSERT INTO members SELECT 'u2','c6',valid,since,valid_until,update_id FROM members WHERE user_id='u2' AND chat_id='c2';
    INSERT INTO monitors SELECT 'u2','s1',1,0,since FROM members WHERE user_id='u2' AND chat_id='c1'`)
  const desk=await f.login("u2","web")
  const plugin=await f.login("u2","extension")
  const initial=await desk("/sources")
  expect(initial.quota).toEqual({plan:"free",used:2,remaining:1,limit:3})
  expect((await plugin("/sources")).accessVersion).toBe(initial.accessVersion)
  const attempts=["s3","s6"].map((id,index)=>{
    const item=initial.items.find(s=>s.id===id)
    expect(item.enabled).toBe(false)
    return {client:index?plugin:desk,path:"/sources/"+id+"/monitor",key:"enable-"+id,body:{enabled:true,version:item.version}}
  })
  const outcomes=await Promise.all(attempts.map(async attempt=>{
    const res=await attempt.client(attempt.path,{...attempt,method:"PUT",race:true})
    return {attempt,res}
  }))
  const winners=outcomes.filter(o=>o.res.ok)
  expect(winners).toHaveLength(1)
  const winner=winners[0]
  const full={plan:"free",limit:3,used:3,remaining:0}
  expect(winner.res.quota).toEqual(full)
  expect(outcomes.find(o=>!o.res.ok).res).toMatchObject({code:"QUOTA_FULL",quota:full})
  const op=winner.attempt
  expect(await desk(op.path,{...op,method:"PUT"})).toEqual(winner.res)
  await plugin(op.path,{...op,method:"PUT",body:{...op.body,enabled:false},status:409,error:"VERSION_CONFLICT"})
  const state=await plugin("/sources")
  expect(state.quota).toEqual(full)
  expect(state.items.filter(s=>s.enabled).map(s=>s.id).sort()).toEqual(["s1","s2",winner.res.sourceId].sort())
  expect((await desk("/me")).accessVersion).toBe(state.accessVersion)
  expect(f.db.query("SELECT count(*) n FROM monitors WHERE user_id='u2' AND enabled=1").get().n).toBe(3)
  const enabled=state.items.find(s=>s.id===winner.res.sourceId)
  const paused=await monitor(desk,enabled,false,"pause-winner")
  expect(paused.quota.used).toBe(2)
  // An old successful request may return its receipt but must not undo a later pause.
  const retries=await Promise.all([desk,plugin].map(client=>client(op.path,{method:"PUT",key:op.key,body:op.body})))
  expect(retries).toEqual([winner.res,winner.res])
  const after=await desk("/sources")
  expect(after.items.find(s=>s.id===enabled.id).enabled).toBe(false)
  expect(after.accessVersion).toBe(paused.accessVersion)
  expect(after.quota).toEqual(initial.quota)
  expect(f.db.query("SELECT count(*) n FROM audit WHERE actor='u2' AND action='monitor.1'").get().n).toBe(1)
})
