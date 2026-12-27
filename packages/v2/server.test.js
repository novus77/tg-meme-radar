import {expect,test} from "bun:test"
import {issue,identify} from "./auth.js"
import {createHandler} from "./server.js"
import {openDb,seed} from "./db.js"

function setup(){
  const db=openDb()
  seed(db)
  const handler=createHandler(db,{demo:true})
  function client(){
    const headers=new Headers({"X-Radar":"v2","Content-Type":"application/json"})
    return async function send(path,body,method=body?"POST":"GET",status=200,key){
      if(body?.userId==="ops")headers.set("X-Radar-Admin","1")
      const h=new Headers(headers)
      if(key)h.set("Idempotency-Key",key)
      const res=await handler(new Request("http://localhost/api/v2"+path,{method,headers:h,body:JSON.stringify(body)}))
      const data=await res.json()
      expect([path,res.status,data.error]).toEqual([path,status,status===200?undefined:expect.any(String)])
      if(data.token)headers.set("Authorization","Bearer "+data.token)
      if(res.headers.has("set-cookie"))headers.set("Cookie",res.headers.get("set-cookie").split(";")[0])
      return data
    }
  }
  return {db,client}
}
const ca="0x"+"a".repeat(40)
const signal={sourceId:"s1",chain:"bsc",ca}
test("同一消息在双路径去重，公共视图脱敏，离群降级，撤权清空，行情独立",async()=>{
  const {db,client}=setup()
  const a=client(),b=client(),c=client(),ops=client()
  for(const [send,userId] of [[a,"u1"],[b,"u2"],[c,"u3"],[ops,"ops"]])await send("/auth/demo",{userId})
  db.run("UPDATE sources SET chat_id='c1' WHERE id='s4'")
  await b("/membership/redeem",{code:"DEMO-2026"})
  await b("/sources/s4/subscription",{enabled:true},"PUT")
  await a("/demo/signal",signal)
  const q="/search?q="+ca
  const privateData=await a(q)
  expect(privateData.stats.mentions).toBe(1)
  expect(privateData.events[0].actor).toBe("陆遥")
  for(const data of [await a(q+"&source=public"),await b(q)]){
    expect(data.events).toHaveLength(1)
    expect(data.events[0].actorId).toBeNull()
    expect(JSON.stringify(data)).not.toMatch(/陆遥|链上研究所|telegram_id|chat_id|actor_id|message_id/)
  }
  expect((await c(q)).stats.mentions).toBe(0)
  await c(q+"&source=s1",undefined,"GET",404)
  await a("/demo/leave",{sourceId:"s1"})
  expect((await a(q)).events[0].actor).toBe("匿名成员")
  await ops("/admin/grants/s4/revoke",{reason:"模拟撤销公开授权"})
  expect((await b(q)).events).toHaveLength(0)
  expect((await a(q)).events).toHaveLength(0)
  const token=await c("/tokens/bsc/0x"+"1".repeat(40))
  expect(token.market.symbol).toBe("金豆")
  expect((await c("/tokens/ethereum/0x"+"1".repeat(40))).market.symbol).toBe("MOON")
  db.close()
})

test("扩展独立游标、短时恢复、修订撤回和私群失效重置",async()=>{
  const {db,client}=setup()
  const a=client(),other=client()
  for(const send of [a,other])await send("/auth/demo",{userId:"u1",kind:"extension"})
  const pull="/alerts/pull"
  const baseline=await a(pull,{})
  await a("/demo/signal",signal)
  const batch=await a(pull,baseline)
  expect(batch.events[0].ca).toBe(ca)
  expect((await other(pull,baseline)).events).toHaveLength(0)
  await other("/alerts/ack",{deliveryId:batch.deliveryId},"POST",409)
  await a("/alerts/ack",{deliveryId:batch.deliveryId})
  db.query("UPDATE mentions SET removed=1,revision=2 WHERE ca=?").run(ca)
  expect((await a(pull,batch)).events[0].operation).toBe("retract")
  await a("/demo/signal",signal)
  await a("/demo/leave",{sourceId:"s1"})
  const reset=await a(pull,batch)
  expect(reset.reset).toBe(true)
  expect(reset.events).toHaveLength(0)
  await a("/auth/logout",{})
  await a(pull,reset,"POST",401)
  db.close()
})

test("个人暂停、会员到期、补发时限、偏好冲突、角色和幂等",async()=>{
  const {db,client}=setup()
  const a=client(),b=client()
  await a("/auth/demo",{userId:"u1"})
  await b("/auth/demo",{userId:"u2"})
  await b("/admin/overview",undefined,"GET",403)
  const redeem=()=>b("/membership/redeem",{code:"DEMO-2026"},"POST",200,"k1")
  expect(await redeem()).toEqual(await redeem())
  await b("/membership/redeem",{code:"different"},"POST",409,"k1")
  const change={version:1,prefs:{window:5}}
  await a("/preferences",change,"PATCH")
  await a("/preferences",change,"PATCH",409)
  expect((await b("/preferences")).prefs.window).toBe(15)
  const pull="/alerts/pull",base=await a(pull,{})
  await a("/demo/signal",signal)
  db.run("UPDATE outbox SET at=at-31000")
  expect((await a(pull,base)).events).toHaveLength(0)
  await a("/demo/signal",{...signal,sourceId:"s4"})
  db.run("UPDATE users SET vip_until=1 WHERE id='u1'")
  const result=await a(pull,base)
  expect(result.reset).toBe(true)
  expect(result.events).toHaveLength(0)
  const source=(await a("/sources")).items.find(s=>s.id==="s2")
  await a("/sources/s2/monitor",{enabled:false,version:source.version},"PUT")
  await a("/boards?source=s2",undefined,"GET",404)
  expect((await b("/boards?source=s2")).stats.mentions).toBeGreaterThan(0)
  db.close()
})

test("群主独立授权、审核员分权、先上架后订阅、过期自动停止",async()=>{
  const {db,client}=setup()
  const a=client(),c=client(),ops=client()
  await a("/auth/demo",{userId:"u1"})
  await c("/auth/demo",{userId:"u3"})
  await ops("/auth/demo",{userId:"ops"})
  db.run("UPDATE chats SET owner_id='101' WHERE id='c1'")
  const form={name:"匿名别名",policy:"anonymous-v1"}
  await c("/distribution/s1",form,"POST",404)
  const grant=await a("/distribution/s1",form)
  const visible=async()=> (await c("/sources")).items.some(s=>s.id===grant.id)
  expect(await visible()).toBe(false)
  db.run("UPDATE admin_roles SET permission='review' WHERE user_id='ops'")
  await ops("/admin/services/bot/state",{enabled:false},"POST",403)
  await ops("/admin/sources/"+grant.id+"/publication",{enabled:true})
  expect(await visible()).toBe(true)
  await c("/sources/"+grant.id+"/subscription",{enabled:true},"PUT")
  await a("/demo/signal",signal)
  expect((await c("/search?q="+ca)).events[0].actor).toBe("匿名成员")
  db.run("UPDATE public_grants SET expires_at=0")
  expect(await visible()).toBe(false)
  expect((await c("/search?q="+ca)).events).toHaveLength(0)
  expect((await a("/search?q="+ca)).events).toHaveLength(1)
  db.close()
})

test("已有主机器人的私人群可复用接入码，非成员及旧码不能接入",async()=>{
  const {db,client}=setup()
  const a=client(),b=client(),c=client()
  for(const [send,userId] of [[a,"u1"],[b,"u2"],[c,"u3"]])await send("/auth/demo",{userId})
  const prior=await a("/invites/s1",{})
  const invite=await a("/invites/s1",{})
  await b("/invites/join",{code:prior.code},"POST",404)
  await c("/invites/join",{code:invite.code},"POST",403)
  await b("/invites/join",{code:invite.code})
  await b("/boards?source=s1",undefined,"GET",404)
  const item=(await b("/sources")).items.find(s=>s.id==="s1")
  expect(item.enabled).toBeFalse()
  await b("/sources/s1/monitor",{enabled:true,version:item.version},"PUT")
  expect((await b("/boards?source=s1")).stats.mentions).toBe(0)
  await a("/demo/signal",signal)
  expect((await b("/boards?source=s1")).stats.mentions).toBe(1)
  expect(db.query("SELECT count(*) n FROM sources WHERE chat_id='c1'").get().n).toBe(1)
  db.close()
})

test("非演示官网可用，工作台路由不变，评审素材及模拟登录不随之开放", async () => {
  const db = openDb()
  const live = createHandler(db, {demo:false})
  const preview = createHandler(db, {demo:true})
  const request = path => new Request("http://localhost" + path)
  try {
    const landing = await live(request("/site/"))
    expect(landing.status).toBe(200)
    expect(await landing.text()).toContain('class="cat"')
    for (const name of ["blue.html","scope.html","cat.html","site.css","palette.css","site.js","art.js","coins.webp","cat.webp","mark.svg"]) {
      const response = await live(request("/site/" + name))
      expect([name,response.status]).toEqual([name,200])
      expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'")
      if (name.endsWith("html")) expect(await response.text()).not.toContain("data-review")
    }
    for (const name of ["index.html","review.css","cat-phone.jpg","scope.jpg","server.js"]) {
      expect((await live(request("/site/" + name))).status).toBe(404)
    }
    expect(await (await live(request("/"))).text()).toContain("/assets/desk.js")
    expect(await (await live(request("/admin"))).text()).toContain("/assets/admin.js")
    expect(await (await preview(request("/site/"))).text()).toContain("官网设计评审")
    expect(await (await preview(request("/site/cat.html"))).text()).toContain("data-review")
    const login = await live(new Request("http://localhost/api/v2/auth/demo", {
      method:"POST",headers:{"X-Radar":"v2","Content-Type":"application/json"},body:JSON.stringify({userId:"ops"}),
    }))
    expect(login.status).toBe(404)
    expect(db.query("SELECT COUNT(*) AS n FROM users").get().n).toBe(0)
    expect(db.query("SELECT COUNT(*) AS n FROM sessions").get().n).toBe(0)
  } finally {
    db.close()
  }
})

test("本机正式版工作台和管理会话与其他端口演示隔离", async () => {
  const db = openDb()
  seed(db)
  const origin = "http://127.0.0.1:4261"
  const config = {origin,localProduction:true}
  const handle = createHandler(db,config)
  const response = await handle(new Request(origin+"/api/v2/config"))
  expect(await response.json()).toMatchObject({demo:false,localProduction:true,botUrl:""})
  for (const kind of ["web","admin"]) {
    const user = db.query("SELECT * FROM users WHERE id=?").get(kind==="admin"?"ops":"u1")
    const ctx = {db,config,now:Date.now()}
    const cookie = issue(ctx,user,kind).headers.get("set-cookie").split(";")[0]
    expect(cookie.startsWith("radar_local_v2_"+kind+"=")).toBe(true)
    const req = new Request(origin,{headers:{cookie,"X-Radar-Admin":kind==="admin"?"1":"0"}})
    expect(identify({...ctx,req}).user.id).toBe(user.id)
    expect(identify({...ctx,req,config:{demo:true}}).user).toBeUndefined()
  }
  db.close()
})
