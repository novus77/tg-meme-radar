import {beforeEach,afterEach,test,expect} from "bun:test"
import {issue} from "./auth.js"
import {createHandler} from "./server.js"
import {openDb,seed} from "./db.js"
import {fixedCheckout} from "./fixed-wallet.js"
import {recordWithdrawal} from "./fixed-match.js"
import {word} from "./collection-fixtures.js"

let db,config,api
beforeEach(()=>{
  db=openDb()
  seed(db)
  db.run("INSERT INTO users(id,name,telegram_id,role) VALUES('fin','财务','204','admin'),('rev','审核','205','admin')")
  db.run("INSERT INTO admin_roles VALUES ('fin','billing'),('rev','review')")
  config={demo:true,origin:"http://localhost",checkout:fixedCheckout()}
  api=createHandler(db,config)
})
afterEach(()=>db.close())
function session(id,age=0,device="web"){
  const user=db.query("SELECT * FROM users WHERE id=?").get(id)
  const kind=user.role==="admin"?"admin":device
  const auth=issue({db,now:Date.now()-age,config},user,kind)
  const headers={"X-Radar":"v2","content-type":"application/json",cookie:auth.headers.get("set-cookie").split(";")[0]}
  if(kind==="admin")headers["X-Radar-Admin"]="1"
  return (path,body,key)=>api(new Request(config.origin+"/api/v2"+path,
    {method:body?"POST":"GET",headers:key?{...headers,"Idempotency-Key":key}:headers,body:JSON.stringify(body)}))
}
const wallet="/admin/fixed/wallets"
const confirm="/admin/fixed/confirm"
const setup={network:"bsc",address:"DEMO-BSC-A",version:0,enabled:true,confirmed:true}
const buy={network:"bsc",channel:"transfer",plan:"plus"}

test("只有最近登录的完整管理员可改变固定收款配置，不可覆写或越权查流水",async()=>{
  for(const client of [session("ops",310000),session("rev"),session("fin"),session("u2")])
    expect((await client(wallet,setup)).status).toBe(403)
  const admin=session("ops")
  for(const changes of [{confirmed:false},{address:"0x"+"1".repeat(40)},{network:"ethereum"},{address:"DEMO-SOLANA-A"},{token:"no"}])
    expect((await admin(wallet,{...setup,...changes})).status).toBe(422)
  expect((await admin(wallet,setup)).status).toBe(200)
  expect((await admin(wallet,setup)).status).toBe(409)
  expect((await session("rev")("/admin/orders")).status).toBe(403)
  expect((await session("rev")(confirm,{evidenceId:"no"})).status).toBe(403)
  expect((await (await admin("/admin/orders")).json()).fixed.wallets[0].address).toBe(setup.address)
  expect(JSON.stringify(await (await session("fin")("/admin/orders")).json())).not.toContain(setup.address)
  expect(db.query("SELECT count(*) n FROM audit WHERE action='wallet.enable'").get().n).toBe(1)
})
test("HTTP 建单、限本人查旧地址、交易定位不能代替归属证明",async()=>{
  const admin=session("ops")
  const user=session("u2")
  expect((await admin(wallet,setup)).status).toBe(200)
  const saved=await (await user("/orders",buy,"order")).json()
  expect(saved.fixed).toBe(true)
  expect((await user("/orders",{...buy,network:"solana"},"other")).status).toBe(503)
  const path="/orders/"+saved.id
  expect((await admin(wallet,{...setup,version:1,address:"DEMO-BSC-B"})).status).toBe(200)
  expect((await session("u3")(path+"/instructions")).status).toBe(404)
  expect((await (await user(path+"/instructions")).json()).address).toBe("DEMO-BSC-A")
  expect((await user(path+"/lookup",{tx:"invalid"})).status).toBe(422)
  expect((await user(path+"/lookup",{tx:word(222),paid:true})).status).toBe(422)
  const info=await (await user(path+"/lookup",{tx:word(222)},"search")).json()
  expect(info).toMatchObject({status:"pending",address:null,submitted:true,located:false})
  expect(JSON.stringify(info)).not.toContain(word(222))
  expect((await user("/fixed/evidence",{orderId:saved.id})).status).toBe(404)
  expect(db.query("SELECT count(*) n FROM payments").get().n).toBe(0)
})
test("财务复核以独立依据为准，两人通过仅入账一次并自动开通",async()=>{
  const admin=session("ops")
  const billing=session("fin")
  const user=session("u2")
  expect((await admin(wallet,setup)).status).toBe(200)
  const saved=await (await user("/orders",buy,"order")).json()
  const wid=db.query("SELECT id FROM fixed_wallets").get().id
  db.run("UPDATE orders SET created=created-10000 WHERE id=?",[saved.id])
  const now=Date.now()
  db.query("INSERT INTO fixed_deposits VALUES(?,?,?,?,?,?,?,?,?)").run("d","bsc",wid,word(4),1,saved.amount,now-1000,null,now)
  const queue=async()=> (await (await billing("/admin/orders")).json()).fixed.deposits
  expect((await queue())[0].state).toBe("unmatched")
  expect((await user(confirm,{evidenceId:"d"})).status).toBe(403)
  const evidenceId=recordWithdrawal({db,config,now},"d",saved.id,{verify:e=>e.tx===word(4)&&e.index===1&&e.order===saved.id})
  expect((await queue())[0].state).toBe("ready")
  expect((await admin(confirm,{evidenceId,orderId:saved.id})).status).toBe(422)
  const info=async()=> (await (await user("/orders/"+saved.id+"/instructions")).json())
  expect(await info()).toMatchObject({address:null,pendingReview:true,submitted:false})
  const initial={evidenceId,expectedStage:"ready"}
  const second={evidenceId,expectedStage:"first"}
  expect((await admin(confirm,{evidenceId})).status).toBe(422)
  expect((await admin(confirm,second)).status).toBe(409)
  expect((await admin(confirm,initial)).status).toBe(200)
  expect((await queue())[0].state).toBe("first")
  expect((await admin(confirm,second)).status).toBe(409)
  expect((await billing(confirm,initial)).status).toBe(409)
  expect(db.query("SELECT COUNT(*) n FROM payments").get().n).toBe(0)
  expect(await info()).toMatchObject({address:null,pendingReview:true,submitted:false})
  expect((await billing(confirm,second)).status).toBe(200)
  expect(await info()).toMatchObject({address:null,pendingReview:false,status:"active"})
  expect((await queue())[0].state).toBe("matched")
  expect((await (await user("/membership")).json()).active.plan).toBe("plus")
  expect((await billing(confirm,second)).status).toBe(409)
  expect(db.query("SELECT count(*) n FROM entitlements WHERE user_id='u2'").get().n).toBe(1)
})

test("固定网络的对账状态只显示本模式按地址统计的实际结果",async()=>{
  const admin=session("ops")
  await admin(wallet,setup)
  const {createCollectionMonitor}=await import("./collection-monitor.js")
  const {bscFixture}=await import("./collection-fixtures.js")
  const sample=bscFixture({network:"bsc",id:setup.address,amount:"9900000000000000000"},Math.floor(Date.now()/1000)*1000-20000)
  const job=createCollectionMonitor({db,config},{bsc:sample.rpc,fromBlock:100})
  sample.data.chain="0x1"
  await job.tick()
  const checks=async()=> (await (await admin("/admin/orders")).json()).checks
  expect((await checks())[0]).toMatchObject({network:"bsc",error:"identity",blocked:1})
  sample.data.chain="0x38"
  await job.tick()
  expect((await checks())[0]).toMatchObject({network:"bsc",error:null,blocked:0,failures:0})
  await job.stop()
})

test("刷新旧管理员会话不延长改址核验窗口",async()=>{
  const refresh=await session("ops",310000)("/auth/refresh",{})
  expect(refresh.status).toBe(200)
  const headers={cookie:refresh.headers.get("set-cookie").split(";")[0],"X-Radar":"v2",
    "X-Radar-Admin":"1","content-type":"application/json"}
  const result=await api(new Request(config.origin+"/api/v2"+wallet,{headers,method:"POST",body:JSON.stringify(setup)}))
  expect(result.status).toBe(403)
  expect(db.query("SELECT COUNT(*) n FROM fixed_wallets").get().n).toBe(0)
})

test("固定演练的已付待开通订单经过两百多张新单后仍能被财务找到",async()=>{
  const admin=session("ops")
  await admin(wallet,setup)
  const row=await (await session("u2")("/orders",buy,"retry")).json()
  db.run("UPDATE orders SET status='paid' WHERE id=?",[row.id])
  db.exec(`WITH RECURSIVE count(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM count WHERE n<210)
    INSERT INTO orders(id,user_id,plan,channel,quote,created,deadline,status,client_key)
    SELECT 'order-'||n,user_id,plan,channel,quote,created+n,deadline+n,'pending','key-'||n FROM orders,count WHERE status='paid'`)
  const result=await (await admin("/admin/orders")).json()
  expect(result.orders).toHaveLength(200)
  expect(result.orders[0]).toMatchObject({id:row.id,status:"paid"})
})

test("第二财务账号只在固定地址演示中可用，指定样本才预置待核记录",async()=>{
  const headers={"X-Radar":"v2","X-Radar-Admin":"1","Content-Type":"application/json"}
  const login=handler=>handler(new Request(config.origin+"/api/v2/auth/demo",
    {headers,method:"POST",body:JSON.stringify({userId:"fin"})}))
  expect((await login(createHandler(db,{demo:true}))).status).toBe(403)
  expect((await login(api)).status).toBe(200)
  const {prepareFixedDemo}=await import("./fixed-demo.js")
  for(const sample of [false,true]){
    const memory=openDb()
    seed(memory)
    await prepareFixedDemo({db:memory,config},sample)
    const handler=createHandler(memory,config)
    const result=await login(handler)
    expect(result.status).toBe(200)
    const request=path=>handler(new Request(config.origin+"/api/v2"+path,
      {headers:{...headers,cookie:result.headers.get("set-cookie").split(";")[0]}}))
    expect((await (await request("/config")).json()).fixed).toBe(true)
    const overview=await (await request("/admin/overview")).json()
    expect(overview.permission).toBe("billing")
    expect(overview.business.orders.length).toBe(sample?2:0)
    expect(overview.business.fixed.deposits.map(d=>d.state)).toEqual(sample?["ready"]:[])
    expect(memory.query("SELECT count(*) n FROM payments").get().n).toBe(0)
    memory.close()
  }
})

test("公开节点核验结果只供固定演示的财务查看，不会启用任何收款网络",async()=>{
  const admin=session("ops")
  expect((await (await admin("/admin/orders")).json()).fixed.probe).toBeUndefined()
  config.publicProbe={scope:"public-asset-only",at:new Date().toISOString(),results:[
    {network:"bsc",provider:"publicnode",identity:true,asset:true,history:true,stage:"complete"}]}
  for(const id of ["ops","fin"]){
    const report=await (await session(id)("/admin/overview")).json()
    expect(report.business.fixed.probe).toEqual(config.publicProbe)
    expect(report.business.readiness.live).toBe(false)
    expect(report.business.fixed.wallets.every(w=>!w.enabled)).toBe(true)
  }
  expect((await (await session("rev")("/admin/overview")).json()).business).toBeNull()
  expect((await (await session("u2")("/membership")).json()).networks).toEqual([])
  expect((await session("u2")("/orders",buy,"probe")).status).toBe(503)
})
