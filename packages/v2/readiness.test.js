import {beforeEach,afterEach,test,expect} from "bun:test"
import {openDb,seed} from "./db.js"
import {orders,receive,finance,reconcile} from "./orders.js"
import {createHandler} from "./server.js"
import {period,day} from "./plans.js"
import {admin} from "./admin.js"
import {access} from "./access.js"
import {hash} from "./lib.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  const transfer={unit:"USDT",amount:990,decimals:2,version:"fixture",merchant:"lab",asset:"test",network:"bsc"}
  const checkout={sandbox:true,cycle:{months:1,zone:"UTC"},offers:{
    plus:{transfer:{bsc:transfer}},vip:{transfer:{bsc:{...transfer,amount:1990}}}}}
  ctx={db,config:{demo:true,checkout},now:Date.now(),
    user:db.query("SELECT * FROM users WHERE id='u2'").get()}
})
afterEach(()=>db.close())
const order=(key="fixture",plan="plus",channel="transfer")=>orders({...ctx,path:"/orders",method:"POST",body:{plan,channel,network:"bsc"},
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}})})
const account=()=>period(db,db.query("SELECT * FROM users WHERE id='u2'").get(),ctx.now)
const proof=row=>({channel:"transfer",type:"transfer_finalized",authenticated:true,network:"bsc",asset:"test",
  success:true,final:true,receiver:"isolated:"+row.id,tx:"tx-"+row.id,index:1,decimals:2,
  amount:row.amount,unit:row.unit,reference:row.id,event:"event-"+row.id,merchant:"lab",user:"u2"})
const ledgerEntry=row=>({channel:"transfer",transaction:proof(row).tx,index:1,reference:row.id})
function ledger(row) {
  const p=proof(row)
  ctx.config.checkout.providers={transfer:{receipt:()=>({...p,logs:[{...p,type:"Transfer"}]})}}
}
const operator=(path,body,id="ops")=>admin({...ctx,user:{id,role:"admin"},path:"/admin/"+path,method:body?"POST":"GET",body,
  req:new Request("http://localhost")})

test("沙箱 HTTP 档次码一次返回，重放无明文，跨角色拒绝，不影响正式用户",async()=>{
  const api=createHandler(db,{demo:true})
  const headers=new Headers({"X-Radar":"v2","X-Radar-Admin":"1","Content-Type":"application/json"})
  const send=(path,body)=>api(new Request("http://localhost/api/v2"+path,{method:"POST",headers,body:JSON.stringify(body)}))
  const auth=await send("/auth/demo",{userId:"ops"})
  headers.set("Cookie",auth.headers.get("set-cookie").split(";")[0])
  headers.set("Idempotency-Key","test1")
  const batch=()=>send("/admin/code-batches",{plan:"plus",days:5,count:1,purpose:"一次性内存用例"})
  const first=await(await batch()).json()
  expect(first.codes?.length).toBe(1)
  const row=db.query("SELECT i.plan,c.digest FROM code_info i JOIN codes c ON c.id=i.code_id").get()
  expect(row.plan==="plus"&&row.digest===hash(first.codes[0])).toBe(true)
  expect(await(await batch()).json()).toEqual({alreadyIssued:true})
  expect(JSON.stringify(finance(ctx)).includes(first.codes[0])).toBe(false)
  db.run("UPDATE admin_roles SET permission='audit'")
  expect((await batch()).status).toBe(403)
  expect(db.query("SELECT count(*) n FROM code_info").get().n).toBe(1)
})

test("冲突币种或非自然月周期不开放，双档链上预检脱敏，拒绝无效精度及过期报价",()=>{
  const c=ctx.config.checkout
  const summary=()=>finance(ctx).readiness
  expect(summary().offers.length).toBe(4)
  expect(summary().live).toBe(false)
  expect(JSON.stringify(summary())).not.toContain('"lab"')
  expect(summary().offers.filter(item=>item.ready).length).toBe(2)
  ctx.config.displayCurrency=null
  expect(()=>order()).toThrow("尚未开放")
  ctx.config.displayCurrency="USDT"
  c.cycle=undefined
  expect(summary().cycle).toEqual({months:1,zone:"UTC"})
  for(const cycle of [{days:0},{days:30,months:1,zone:"UTC"},{months:1,zone:"local"},{days:2,renew:true}]){
    c.cycle=cycle
    expect(()=>order()).toThrow()
  }
  c.cycle={months:1,zone:"UTC"}
  const item=c.offers.plus.transfer.bsc
  item.decimals=1.25
  expect(()=>order()).toThrow()
  item.decimals=2
  item.expiresAt=ctx.now
  expect(()=>order()).toThrow()
  item.expiresAt=ctx.now+1
  expect(order().deadline).toBe(ctx.now+1)
})

test("月末、闰年和异档续期按订单快照发放，已锁定订单不随报价变化",()=>{
  ctx.now=Date.UTC(2028,0,31,15,30)
  const jan=order()
  ctx.config.checkout.cycle={days:7}
  ctx.config.checkout.offers.plus.transfer.bsc.amount++
  expect(order().amount).toBe(jan.amount)
  receive(ctx,proof(jan))
  expect(account().until).toBe(Date.UTC(2028,1,29,15,30))
  expect(()=>order("bad","vip")).toThrow("尚未开放")
  delete ctx.config.checkout.cycle
  const next=order("vip","vip")
  receive(ctx,proof(next))
  expect(account().next).toEqual({plan:"vip",until:Date.UTC(2028,2,29,15,30)})
  ctx.now=Date.UTC(2029,0,31,5)
  ctx.config.checkout.cycle={months:1,zone:"UTC"}
  ctx.config.checkout.offers.plus.transfer.bsc.amount--
  const paid=order("new")
  receive(ctx,proof(paid))
  expect(account().until).toBe(Date.UTC(2029,1,28,5))
})

test("原签名工具仍校验原始字节、环境和时间窗，轮换有效，签名通知不可入账",async()=>{
  const {sandboxVerifier}=await import("./signature.js")
  const {randomBytes,createHmac}=await import("node:crypto")
  const secret=randomBytes(32)
  const row=order()
  const time=Math.floor(ctx.now/1000)
  const event={id:"evt",object:"event",livemode:false,type:"payment_intent.succeeded",
    data:{object:{id:"pi",object:"payment_intent",metadata:{reference:row.id}}}}
  const raw=Buffer.from(JSON.stringify(event))
  const sign=(bytes,stamp=time)=>"t="+stamp+",v1="+"0".repeat(64)+",v1="+createHmac("sha256",secret)
    .update(String(stamp)+".").update(bytes).digest("hex")
  const verify=sandboxVerifier([randomBytes(32),secret],()=>ctx.now)
  for(const [body,sig] of [[Buffer.concat([raw,Buffer.from(" ")]),sign(raw)],[raw,"t=0,v1=x"],[raw,sign(raw,time-301)],
      [raw,sign(raw,time+301)],[raw,sign(raw)+",t="+time],[raw,sign(raw).replaceAll("v1=","v0=")]]){
    expect(()=>verify(body,sig)).toThrow()
  }
  const live=Buffer.from(JSON.stringify({...event,livemode:true}))
  expect(()=>verify(live,sign(live))).toThrow()
  const notification=verify(raw,sign(raw))
  expect(notification).toMatchObject({type:"payment_confirmed",reference:row.id})
  expect(()=>receive(ctx,{...notification,authenticated:true,channel:"web"})).toThrow("链上转账")
  expect(finance(ctx).entries).toHaveLength(0)
})

test("未知款只进脱敏复核，两人独立核对，不更改订单或发放权益",()=>{
  const row=order()
  const lost={...proof(row),reference:"private-reference"}
  expect(receive(ctx,lost).status).toBe("review")
  receive(ctx,lost)
  const financeView=finance(ctx)
  expect(financeView.issues.length).toBe(1)
  expect(JSON.stringify(financeView)).not.toContain("private-reference")
  const path="reviews/"+financeView.issues[0].id+"/vote"
  const vote={reason:"测试凭证不完整",decision:"hold"}
  expect(operator(path,vote).state).toBe("first")
  expect(()=>operator(path,vote)).toThrow("重复")
  db.run("INSERT INTO users(id,name,role) VALUES('ops2','复核','admin')")
  db.run("INSERT INTO admin_roles VALUES('ops2','review')")
  expect(()=>operator(path,vote,"ops2")).toThrow("无权")
  db.run("UPDATE admin_roles SET permission='billing' WHERE user_id='ops2'")
  expect(operator(path,vote,"ops2").state).toBe("held")
  expect(account().plan).toBe("free")
  expect(finance(ctx).orders[0].status).toBe("pending")
  expect(finance(ctx).entries.length).toBe(0)
})

test("部分退款和乱序退款转复核，已付未发放时不能继续开通",()=>{
  const row=order()
  const event=proof(row)
  reconcile(ctx,event)
  const partial={...event,amount:1,event:"partial",type:"refund",refundStatus:"succeeded",refundId:"refund-1"}
  expect(receive(ctx,partial).status).toBe("refund_review")
  expect(receive(ctx,event).status).toBe("refund_review")
  const other=order("late")
  const pay=proof(other)
  expect(receive(ctx,{...pay,event:"prior",type:"refund",refundStatus:"succeeded",refundId:"refund-1"}).status).toBe("refund_review")
  receive(ctx,pay)
  expect(finance(ctx).entries.length).toBe(0)
  expect(account().plan).toBe("free")
})

test("链上退款状态与原交易绑定，串单、错误资产和未知状态不冲正",async()=>{
  const {transferPayment}=await import("./checkout.js")
  const row=order()
  ledger(row)
  const provider=ctx.config.checkout.providers.transfer
  const p=proof(row)
  await transferPayment(ctx,row.id,p.tx,p.index)
  const refund={...p,status:"succeeded",id:"test-refund"}
  const check=()=>transferPayment(ctx,row.id,p.tx,p.index,refund.id)
  for(const patch of [{tx:"wrong"},{asset:"wrong"},{reference:"wrong"},{amount:1,status:"unknown"},{index:7}]){
    provider.refundStatus=()=>({...refund,...patch})
    await expect(check()).rejects.toThrow("退款与原转账不一致")
  }
  ctx.now=Date.now()
  expect(account().plan).toBe("plus")
  provider.refundStatus=()=>refund
  expect((await check()).status).toBe("refunded")
  expect((await check()).status).toBe("refunded")
  expect(finance(ctx).entries).toHaveLength(2)
})

test("对账拖延不会重叠，失败不推进游标，重试恢复已付权益且不重复",async()=>{
  const {createSettlement}=await import("./settlement.js")
  const row=order()
  let attempts=0
  const seen=[]
  const source=async cursor=>{
    seen.push(cursor)
    if(!attempts++)throw Error("offline")
    return {next:"2",items:cursor?[]:[ledgerEntry(row)]}
  }
  ledger(row)
  const job=createSettlement(ctx,"bsc",source)
  const run=job.tick()
  expect((await job.tick()).busy).toBe(true)
  expect((await run).retry).toBe(1)
  ctx.config.features={quota:false}
  expect((await job.tick()).deferred).toBe(1)
  expect(finance(ctx).orders[0].status).toBe("paid")
  ctx.config.features.quota=true
  const restarted=createSettlement(ctx,"bsc",source)
  expect((await restarted.tick()).fulfilled).toBe(1)
  expect(seen).toEqual(["","","2"])
  expect(finance(ctx).totals[0]).toMatchObject({channel:"transfer",unit:"USDT",paid:row.amount})
  restarted.start(20)
  await Bun.sleep(100)
  await restarted.stop()
  const count=seen.length
  await Bun.sleep(45)
  expect(count).toBeGreaterThan(3)
  expect(seen.length).toBe(count)
  expect(finance(ctx).entries.length).toBe(1)
})
test("两档报价按各自精度换算，同一单位分开汇总，拒绝错价",()=>{
  const offers=ctx.config.checkout.offers
  const vip=offers.vip.transfer.bsc
  Object.assign(vip,{network:"bsc",asset:"other-token",decimals:6,amount:19900000})
  expect(finance(ctx).readiness.offers.filter(item=>item.ready).map(item=>item.display)).toEqual(["9.9 USDT","19.9 USDT"])
  const plus=order()
  const other=order("second","vip")
  receive(ctx,proof(plus))
  receive(ctx,{...proof(other),network:"bsc",asset:"other-token",decimals:6})
  expect(finance(ctx).totals.map(t=>t.decimals).sort()).toEqual([2,6])
  vip.amount++
  expect(()=>order("bad","vip")).toThrow()
  expect(finance(ctx).readiness.offers.find(item=>!item.ready).reason).toBe("price")
})

test("重复凭证改变金额或归属不能重试原单，待退款订单等待最终结果",async()=>{
  const row=order()
  const event=proof(row)
  reconcile(ctx,event)
  expect(()=>receive(ctx,{...event,amount:1})).toThrow("不一致")
  expect(()=>receive(ctx,{...event,user:"u1"})).toThrow("不一致")
  expect(finance(ctx).entries).toHaveLength(0)
  const refund={...event,type:"refund",event:"refund-event",refundId:"unique",refundStatus:"pending"}
  receive(ctx,refund)
  expect(()=>receive(ctx,event)).toThrow("退款处理中")
  receive(ctx,{...refund,refundStatus:"failed"})
  expect(receive(ctx,event).status).toBe("active")
  expect(finance(ctx).entries).toHaveLength(1)
})

test("同一批转账的未匹配凭据独立挂起，不阻塞明确归属的最终入账",async()=>{
  const {createSettlement}=await import("./settlement.js")
  const service=ctx.config.checkout
  const row=order("transfer","plus","transfer")
  const log={index:1,type:"Transfer",receiver:"isolated:"+row.id,unit:row.unit,asset:"test",amount:row.amount,decimals:2}
  service.providers={transfer:{receipt:(network,tx)=>({tx,network,merchant:"lab",logs:[log],success:true,final:true})}}
  const one={channel:"transfer",transaction:"fixture",index:1,reference:row.id}
  const job=createSettlement(ctx,"bsc",cursor=>({next:"1",items:cursor?[]:[
    {...one,reference:"unknown-ref",transaction:"another"},one]}))
  expect(await job.tick()).toMatchObject({retry:0,processed:2,fulfilled:1})
  expect(finance(ctx).issues.length).toBe(1)
  expect(JSON.stringify(finance(ctx))).not.toContain("unknown-ref")
  expect((await job.tick()).processed).toBe(0)
  expect(finance(ctx).entries).toHaveLength(1)
})

test("跨页重读仅履约一次，账单复查不视为已收到签名回调",async()=>{
  const {createSettlement}=await import("./settlement.js")
  const row=order()
  const entry=ledgerEntry(row)
  const entries=[entry,{...entry,transaction:"wrong"}]
  ledger(row)
  const job=createSettlement(ctx,"bsc",()=>({items:entries,next:"done"}))
  expect((await job.tick()).retry).toBe(1)
  entries.pop()
  expect((await job.tick()).retry).toBe(0)
  expect(finance(ctx).entries).toHaveLength(1)
  expect(finance(ctx).events[0].evidence).toBe("ledger")
  expect(finance(ctx).checks[0].failures).toBe(0)
})

test("双人复核意见冲突保持隔离，非财务角色不可读、不可写",()=>{
  receive(ctx,{...proof(order()),reference:"orphan"})
  const issue=finance(ctx).issues[0]
  const path="reviews/"+issue.id+"/vote"
  const review={decision:"hold",reason:"测试归属不明"}
  expect(operator(path,review).state).toBe("first")
  db.run("INSERT INTO users(id,name,role) VALUES('staff','测试','admin')")
  db.run("INSERT INTO admin_roles VALUES('staff','audit')")
  for(const role of ["operations","review","audit"]){
    db.run("UPDATE admin_roles SET permission=? WHERE user_id='staff'",[role])
    expect(()=>operator(path,review,"staff")).toThrow()
    expect(()=>operator("orders",null,"staff")).toThrow()
    expect(operator("overview",null,"staff").business).toBeNull()
  }
  db.run("UPDATE admin_roles SET permission='billing' WHERE user_id='staff'")
  expect(operator(path,{...review,decision:"investigate"},"staff").state).toBe("conflict")
  expect(()=>operator(path,review)).toThrow()
  expect(operator("orders",null,"staff").issues[0].state).toBe("conflict")
  expect(finance(ctx).entries).toHaveLength(0)
})

test("退款待确认时不自动履约，失败后按重试时点恢复，最终确认可冲正一次",async()=>{
  const {createSettlement}=await import("./settlement.js")
  const row=order()
  const p=proof(row)
  const refund={...p,id:"refund-test",status:"pending"}
  const events=[ledgerEntry(row),{...ledgerEntry(row),refundId:refund.id}]
  ledger(row)
  ctx.config.checkout.providers.transfer.refundStatus=()=>refund
  const job=createSettlement(ctx,"bsc",cursor=>({next:String(Number(cursor)+1),items:events}))
  expect(await job.tick()).toMatchObject({processed:2,deferred:1,fulfilled:0})
  expect(account().plan).toBe("free")
  expect(finance(ctx).refunds[0].status).toBe("pending")
  refund.status="failed"
  events.shift()
  db.run("UPDATE fulfillment_retry SET next_at=0")
  expect((await job.tick()).fulfilled).toBe(1)
  refund.status="succeeded"
  expect((await job.tick()).retry).toBe(0)
  expect((await job.tick()).retry).toBe(0)
  expect(finance(ctx).orders[0].status).toBe("refunded")
  expect(finance(ctx).entries.length).toBe(2)
  expect(finance(ctx).totals[0]).toMatchObject({refunded:row.amount,refundedDisplay:row.display})
  expect(finance(ctx).refunds[0].display).toBe(row.display)
})
