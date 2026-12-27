import {expect,test} from "bun:test"
import {issue} from "./auth.js"
import {openDb,seed} from "./db.js"
import {listen,receiver} from "./polling.js"
import {reception} from "./reception.js"
import {createHandler} from "./server.js"

async function setup(){
  const db=openDb()
  seed(db)
  const config={origin:"http://localhost",polling:true,features:{quota:true},botUrl:"https://t.me/test_bot"}
  const responses=[]
  const poll=await receiver(db,config,async method=>{
    if(method==="getMe")return {id:9,is_bot:true,username:"test_bot",can_read_all_group_messages:true}
    if(method==="getWebhookInfo")return {url:""}
    expect(method).toBe("getUpdates")
    const status=responses.shift()
    if(status)throw Object.assign(Error("private upstream response"),{status})
    return []
  })
  return {db,config,poll,responses,status:(now=Date.now())=>reception(config,true,now)}
}

test("空轮询也证明收信正常，延迟按首次启动或最近成功检查计算",async()=>{
  const {db,poll,config,status}=await setup()
  expect(status().state).toBe("connecting")
  expect(status(config.reception.started+35000).state).toBe("delayed")
  await poll()
  const last=status().lastSuccess
  expect(last).toBeGreaterThan(0)
  expect(status(last+34999).state).toBe("online")
  expect(status(last+35000).state).toBe("delayed")
  config.reception.lastSuccess=Date.now()-36000
  await poll()
  expect(status().state).toBe("recovered")
  db.close()
})

test("限流、连续失败与恢复只保留分类和时间，连续成功不延长恢复提示",async()=>{
  const {db,poll,responses,status,config}=await setup()
  await poll()
  const lastSuccess=status().lastSuccess
  responses.push(429,503)
  await expect(poll()).rejects.toMatchObject({status:429})
  const first=status()
  expect(first).toMatchObject({state:"retrying",failures:1,reason:"rate_limit",lastSuccess})
  expect(first.failedSince).toBeGreaterThanOrEqual(lastSuccess)
  expect(status(lastSuccess+35000).state).toBe("interrupted")
  await expect(poll()).rejects.toMatchObject({status:503})
  expect(status()).toEqual({state:"interrupted",failures:2,reason:"unavailable",failedSince:first.failedSince,lastSuccess})
  await poll()
  const recovered=status()
  expect(recovered).toMatchObject({state:"recovered",failures:0,reason:null,failedSince:null})
  await Bun.sleep(2)
  await poll()
  expect(status(recovered.lastSuccess+9999).state).toBe("recovered")
  expect(status(recovered.lastSuccess+10000).state).toBe("online")
  expect(reception(config,false,Date.now())).toEqual({state:"paused"})
  db.close()
})

test("身份失效或重复轮询会停止接收，工作台、插件、后台可见同一状态，权限独立",async()=>{
  for(const [code,reason] of [[401,"credentials"],[409,"conflict"]]){
    const {db,config,poll,responses,status}=await setup()
    const handler=createHandler(db,config)
    const request=async(path,headers,body)=>handler(new Request(config.origin+"/api/v2"+path,{
      headers,method:body?"POST":"GET",body:JSON.stringify(body)
    }))
    const ctx={db,config,now:Date.now()}
    const user={id:"u1",role:"user"}
    const cookie=(user,kind)=>issue(ctx,user,kind).headers.get("Set-Cookie").split(";")[0]
    const web={Cookie:cookie(user,"web")}
    const admin={"X-Radar-Admin":"1",Cookie:cookie({id:"ops",role:"admin"},"admin")}
    const ext={Authorization:"Bearer "+(await issue(ctx,user,"extension").json()).token,"X-Radar":"v2","Content-Type":"application/json"}
    responses.push(code)
    await expect(listen(poll)).rejects.toMatchObject({status:code})
    expect(status()).toMatchObject({state:"stopped",reason,failures:1})
    expect((await request("/admin/reception",web)).status).toBe(403)
    expect((await request("/admin/reception",{})).status).toBe(401)
    expect(await (await request("/admin/reception",admin)).json()).toEqual(status())
    expect((await (await request("/admin/overview",admin)).json()).reception).toEqual(status())
    for(const headers of [web,ext]){
      const me=await (await request("/me",headers)).json()
      expect(me.bot).toBe(true)
      expect(me.reception).toEqual(status())
      expect(JSON.stringify(me)).not.toContain("private upstream")
    }
    const batch=await (await request("/alerts/pull",ext,{session:null,cursor:null})).json()
    expect(batch.reception).toBe("stopped")
    expect(batch).not.toHaveProperty("reason")
    db.run("UPDATE services SET enabled=0 WHERE id='bot'")
    expect((await (await request("/me",web)).json()).reception).toEqual({state:"paused"})
    db.close()
  }
})

test("演示、Webhook 和缺失轮询状态不显示在线",()=>{
  expect(reception({demo:true},true,1).state).toBe("demo")
  expect(reception({webhookSecret:"local"},true,1)).toEqual({state:"webhook"})
  expect(reception({polling:true},true,1)).toEqual({state:"unknown"})
})

test("单次网络抖动保留诊断，静默重试成功不播报恢复，连续失败仍报警",async()=>{
  const {db,poll,responses,status,config}=await setup()
  responses.push(503)
  await expect(poll()).rejects.toMatchObject({status:503})
  expect(status().state).toBe("retrying")
  await poll()
  config.reception.recovered=null
  for(const gap of [3160,23149]){
    config.reception.lastSuccess=Date.now()-gap
    const lastSuccess=status().lastSuccess
    responses.push(503)
    await expect(poll()).rejects.toMatchObject({status:503})
    expect(status(lastSuccess+34999)).toMatchObject({state:"online",failures:1,reason:"unavailable",lastSuccess})
    expect(status(lastSuccess+35000).state).toBe("interrupted")
    await poll()
    expect(status()).toMatchObject({state:"online",failures:0,failedSince:null})
  }
  responses.push(503,503)
  for(const state of ["online","interrupted"]){
    await expect(poll()).rejects.toMatchObject({status:503})
    expect(status().state).toBe(state)
  }
  await poll()
  expect(status().state).toBe("recovered")
  const at=config.reception.recovered
  responses.push(503)
  await expect(poll()).rejects.toMatchObject({status:503})
  expect(status().state).toBe("recovered")
  await Bun.sleep(2)
  await poll()
  expect(status(at+10000).state).toBe("online")
  db.close()
})
