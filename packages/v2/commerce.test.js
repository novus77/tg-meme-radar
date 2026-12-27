import {beforeEach,afterEach,expect,test} from "bun:test"
import {openDb,seed} from "./db.js"
import {admin} from "./admin.js"
import {access,quota} from "./access.js"
import {orders,receive,reconcile,fulfill,finance} from "./orders.js"
import {day} from "./plans.js"
import {createHandler} from "./server.js"
import {okxPage,hostSite,frameBatch} from "./extension/web-worker.js"
import {cardLayout} from "../sidepanel/web-cards.js"
import {createAlerts} from "./alerts.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  const transfer={decimals:4,version:"sandbox-1",unit:"USDT",merchant:"test",amount:99000,network:"bsc",asset:"demo"}
  const offers={plus:{transfer:{bsc:transfer}},vip:{transfer:{bsc:{...transfer,amount:199000}}}}
  ctx={db,now:Date.now(),config:{demo:true,checkout:{sandbox:true,offers}},
    user:db.query("SELECT * FROM users WHERE id='u2'").get()}
})
afterEach(()=>db.close())
const ops=(path,body)=>admin({...ctx,user:{id:"ops",role:"admin"},path:"/admin/"+path,body,method:body?"POST":"GET",
  req:new Request("http://localhost"),requestId:"demo-request"})
const read=()=>access({...ctx,path:"/me",method:"GET"})
const order=(channel="transfer",plan="plus",key="order1",extra={})=>orders({...ctx,method:"POST",path:"/orders",
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}}),body:{channel,plan,network:"bsc",...extra}})
function proof(row) {
  return {channel:row.channel,amount:row.amount,unit:row.unit,merchant:"test",reference:row.id,user:"u2",
    authenticated:true,event:"receipt-"+row.id,type:"transfer_finalized",
    network:"bsc",asset:"demo",decimals:4,success:true,final:true,receiver:"isolated:"+row.id,tx:"fixture-"+row.id,index:0}
}

test("默认三档、价格为 USDT、无付款入口，不接受客户端自定金额或快照",()=>{
  ctx.config={}
  const result=orders({...ctx,method:"GET",path:"/membership"})
  expect(result.plans.map(p=>[p.plan,p.limit,p.monthly,p.currency,p.offers.length])).toEqual([
    ["free",3,"0",null,0],["plus",10,"9.9","USDT",0],["vip",20,"19.9","USDT",0]])
  expect(()=>order()).toThrow("尚未开放")
  expect(()=>order("web","plus","key",{amount:1})).toThrow("仅可")
  expect(()=>order("web","free")).toThrow()
  expect(()=>ops("code-batches",{plan:"free",days:1,count:1,purpose:"非法"})).toThrow()
  expect(()=>ops("code-batches",{days:1,count:2})).toThrow()
  expect(db.query("SELECT count(*) n FROM codes").get().n).toBe(1)
})

test("进阶权益 10 群，额度收紧后暂停，跨档到期切换不重开旧群",()=>{
  const year=new Date(ctx.now).getUTCFullYear()+1
  ctx.now=Date.UTC(year,0,5)
  db.run("UPDATE members SET valid_until=? WHERE user_id='u2'",[ctx.now+75*day])
  const row=order()
  receive(ctx,proof(row))
  expect(read()).toMatchObject({vip:true,planName:"进阶版",quota:{plan:"plus",limit:10}})
  for(let i=0;i<10;i++){
    const name="t"+i
    db.run("INSERT INTO chats(id,telegram_id,owner_id,consent_at) VALUES(?,?,?,1)",[name,name,"other"])
    db.run("INSERT INTO sources(id,chat_id,name,visibility,granted_at) VALUES(?,?,?,'private',1)",[name,name,name])
    db.run("INSERT INTO members VALUES('u2',?,1,1,?,0)",[name,ctx.now+75*day])
    const enable=()=>access({...ctx,method:"PUT",path:"/sources/"+name+"/monitor",body:{enabled:true}})
    if(i===9)expect(enable).toThrow("已满")
    else enable()
  }
  expect(quota(ctx).used).toBe(10)
  const expiry=read().expiresAt
  const next=order("transfer","vip","next")
  receive(ctx,proof(next))
  expect(read()).toMatchObject({next:{plan:"vip",until:Date.UTC(year,2,5)},quota:{limit:10}})
  ctx.now=expiry
  expect(read()).toMatchObject({quota:{plan:"vip",limit:20},next:null})
  ctx.now=Date.UTC(year,2,5)
  expect(quota(ctx)).toMatchObject({limit:3,used:3})
  expect(db.query("SELECT count(*) n FROM monitor_state WHERE user_id='u2' AND reason='QUOTA_FULL'").get().n).toBe(7)
})

test("旧 VIP 与既有示例码兼容，进阶元数据只应用一次，预览不生效，冲突重读",()=>{
  expect(ops("overview").users.find(u=>u.id==="u1").plan).toBe("vip")
  db.run("INSERT INTO code_info VALUES('demo','fixture','plus','ops',1,'fixture',NULL)")
  const redeem=()=>admin({...ctx,method:"POST",path:"/membership/redeem",body:{code:"DEMO-2026"}})
  expect(redeem().quota.plan).toBe("plus")
  expect(redeem).toThrow()
  const before=read().expiresAt
  const data={mode:"extend",plan:"plus",reason:"fixture",days:3,version:ops("overview").users.find(u=>u.id==="u2").version}
  expect(ops("users/u2/preview",data).result.until).toBe(before+3*day)
  expect(read().expiresAt).toBe(before)
  ops("users/u2/entitlements",data)
  expect(()=>ops("users/u2/entitlements",data)).toThrow("已变化")
  expect(read().expiresAt).toBe(before+3*day)
  expect(ops("overview").codes[0]).toMatchObject({plan:"plus",userId:"u2",status:"used"})
  expect(JSON.stringify(ops("overview"))).not.toContain("DEMO-2026")
})

for(const channel of ["web","telegram"])test("拒绝旧渠道建单、到账或退款 · "+channel,()=>{
  expect(()=>order(channel)).toThrow("链上转账")
  const row=order()
  for(const type of ["pre_checkout_query","successful_payment","payment_confirmed","refund"]){
    expect(()=>receive(ctx,{...proof(row),channel,type,signatureVerified:true,serverStatus:"paid"})).toThrow("链上转账")
  }
  expect(finance(ctx).events).toHaveLength(0)
  expect(finance(ctx).entries).toHaveLength(0)
})

test("链上唯一入账与重复通知，重试只开通一次",()=>{
  const channel="transfer"
  const row=order(channel)
  expect(order(channel).id).toBe(row.id)
  expect(()=>order(channel,"vip")).toThrow("已变化")
  const event=proof(row)
  expect(()=>receive(ctx,{...event,authenticated:false})).toThrow("验证")
  expect(read().vip).toBe(false)
  expect(receive(ctx,event).status).toBe("active")
  expect(receive(ctx,{...event,event:"repeat"}).status).toBe("active")
  expect(fulfill(ctx,row.id).status).toBe("active")
  const second=order(channel,"vip","two")
  expect(()=>receive(ctx,{...event,event:"reuse",reference:second.id})).toThrow("凭证")
  expect(finance(ctx).entries).toHaveLength(1)
  expect(orders({...ctx,path:"/orders",method:"GET",user:{id:"u1",role:"user"}}).items).toHaveLength(0)
})

test("不合规回执拒绝自动开通，过期、金额、归属、网络、精度、收款人和最终性可对账",()=>{
  const bad=[{amount:98999},{amount:99001},{user:"u1"},{network:"wrong"},{asset:"other"},{decimals:3},{receiver:"wrong"},{success:false},{unit:"OTHER"}]
  bad.forEach((fields,i)=>{
    const row=order("transfer","plus","sample"+i)
    expect(receive(ctx,{...proof(row),...fields}).status).toBe("review")
    expect(()=>fulfill(ctx,row.id)).toThrow()
  })
  const row=order()
  expect(()=>receive(ctx,{...proof(row),type:"payment_confirmed"})).toThrow("已付款")
  ctx.now=row.deadline
  expect(receive(ctx,proof(row)).detail).toBe("过期到账")
  expect(finance(ctx).entries.length).toBe(0)
  expect(finance(ctx).events.length).toBe(10)
})

test("已付与开通分步提交，账号停用时不会丢失入账，恢复后顺延，后续退款需人工复核",()=>{
  ctx.now=Date.UTC(2028,0,15)
  const row=order()
  const event=proof(row)
  db.run("UPDATE users SET disabled=1 WHERE id='u2'")
  expect(()=>receive(ctx,event)).toThrow("停用")
  expect(finance(ctx).orders[0].status).toBe("paid")
  db.run("UPDATE users SET disabled=0 WHERE id='u2'")
  expect(ops("orders/"+row.id+"/retry",{}).status).toBe("active")
  const next=order("transfer","plus","next")
  receive(ctx,proof(next))
  expect(read().expiresAt).toBe(Date.UTC(2028,2,15))
  expect(receive(ctx,{...event,type:"refund",refundId:"r1",refundStatus:"succeeded",event:"refund"}).status).toBe("refund_review")
  expect(read().expiresAt).toBe(Date.UTC(2028,2,15))
})

test("退款冲正独立流水，拒绝无凭证重试，未履约付款可恢复",()=>{
  const row=order()
  expect(()=>ops("orders/"+row.id+"/retry",{})).toThrow("入账")
  const event=proof(row)
  expect(reconcile(ctx,event).status).toBe("paid")
  expect(read().vip).toBe(false)
  fulfill(ctx,row.id)
  const refund={...event,type:"refund",refundId:"r1",refundStatus:"succeeded",event:"refund"}
  expect(receive(ctx,refund).status).toBe("refunded")
  expect(receive(ctx,refund).status).toBe("refunded")
  expect(read().vip).toBe(false)
  expect(finance(ctx).entries).toHaveLength(2)
})

test("审核、财务、运维、审计最小可见字段和权限，绑定过期状态一致",()=>{
  const role=p=>db.run("UPDATE admin_roles SET permission=? WHERE user_id='ops'",[p])
  db.run("UPDATE requests SET status='binding',expires_at=1")
  role("review")
  expect(ops("overview").requests[0].status).toBe("expired")
  expect(access({...ctx,path:"/source-requests",method:"GET"}).items[0].status).toBe("expired")
  expect(ops("overview").codes).toEqual([])
  expect(ops("overview").users[0].plan).toBeUndefined()
  expect(()=>ops("orders")).toThrow()
  expect(()=>ops("users/u2/preview",{})).toThrow()
  role("billing")
  expect(ops("overview").sources).toEqual([])
  expect(()=>ops("sources")).toThrow()
  expect(()=>ops("services/bot/state",{enabled:false})).toThrow()
  role("operations")
  expect(ops("overview").metrics.market.length).toBe(3)
  expect(ops("overview").users).toHaveLength(0)
  expect(()=>ops("users")).toThrow()
  role("audit")
  expect(ops("overview").business).toBeNull()
  expect(()=>ops("services/market/state",{enabled:false})).toThrow()
  for(let i=0;i<103;i++)db.run("INSERT INTO audit(at,actor,action,target) VALUES(1,'ops','check',?)",[String(i)])
  const page=ops("audit")
  const older=admin({...ctx,user:{id:"ops",role:"admin"},method:"GET",path:"/admin/audit",url:new URL("http://localhost/?q=check&before="+page.before)})
  expect(page.items).toHaveLength(50)
  expect(older.items[0].id).toBeLessThan(page.before)
})

test("OKX 入口限制、默认关闭、固定预览与口述候选隔离",()=>{
  const site=url=>hostSite({id:"demo",frameId:0,documentId:"a",documentLifecycle:"active",tab:{id:2},origin:new URL(url).origin,url},"demo")
  for(const path of ["/zh-hans/token/x-layer","/token/x-layer/","/zh-hans/dex-swap?test=1","/dex-swap"])
    expect(site("https://web3.okx.com"+path)).toBe("okx")
  for(const url of ["https://web3.okx.com/wallet","https://web3.okx.com.fake/dex-swap","https://coinmarketcap.com/dexscan","https://web3.okx.com/token/x-layer-unverified"])
    expect(site(url)).toBeUndefined()
  expect(okxPage("https://web3.okx.com/dex-swap/anything")).toBe(false)
  expect(access({...ctx,path:"/preferences",method:"GET"}).prefs.alerts.okx).toBe(false)
  access({...ctx,path:"/preferences",method:"PATCH",body:{version:1,prefs:{alerts:{okx:true},position:"bl"}}})
  const prefs=createAlerts()({...ctx,session:{id:"demo"},path:"/alerts/pull",method:"POST",body:{}}).prefs
  expect(prefs.sites).toContain("okx")
  const frame=frameBatch({prefs},"okx",{})
  expect(cardLayout(1440,900,prefs,frame.context)).toMatchObject({bottom:true,x:12,width:298})
})

test("真实接口校验登录、交易池归属、歧义、注入和绕过支付入口",async()=>{
  const ca="0x"+"a".repeat(40),pair="0x"+"b".repeat(40)
  const row={chainId:"bsc",pairAddress:pair,baseToken:{address:ca}}
  const handler=createHandler(db,{demo:true,pairSample:async(chain,id)=>({pairs:[row,{...row,chainId:"ethereum"},...(chain==="ethereum"?[{...row,chainId:"ethereum",baseToken:{address:pair}}]:[])]})})
  const headers=new Headers({"X-Radar":"v2","Content-Type":"application/json"})
  const send=(path,body)=>handler(new Request("http://localhost/api/v2"+path,{headers,method:body?"POST":"GET",body:JSON.stringify(body)}))
  expect((await send("/pairs/bsc/"+pair)).status).toBe(401)
  const login=await send("/auth/demo",{userId:"u2"})
  headers.set("Cookie",login.headers.get("set-cookie").split(";")[0])
  expect((await (await send("/pairs/bsc/"+pair)).json()).ca).toBe(ca)
  expect((await (await send("/pairs/ethereum/"+pair)).json()).ca).toBeNull()
  expect((await send("/pairs/invalid/"+pair)).status).toBe(422)
  expect((await send("/membership")).status).toBe(200)
  headers.set("Idempotency-Key","test")
  expect((await send("/orders",{channel:"web",plan:"plus"})).status).toBe(422)
  expect((await send("/orders",{channel:"transfer",plan:"plus",network:"bsc"})).status).toBe(503)
  expect((await send("/orders/paid",{authenticated:true})).status).toBe(404)
  expect((await send("/admin/orders")).status).toBe(403)
})

test("同笔交易的同一日志不可复用，不同日志可区分",()=>{
  const first=order()
  const other=order("transfer","plus","other")
  receive(ctx,{...proof(first),tx:"0xabc"})
  expect(()=>receive(ctx,{...proof(other),tx:"0xABC"})).toThrow("凭证")
  expect(receive(ctx,{...proof(other),tx:"0xabc",index:1}).status).toBe("active")
  expect(finance(ctx).entries).toHaveLength(2)
})

test("链上回执必须属于订单网络、商户和查询交易",async()=>{
  const {transferPayment}=await import("./checkout.js")
  const row=order()
  const sample={merchant:"test",network:"bsc",tx:"sample",success:true,final:true,logs:[{...proof(row),type:"Transfer"}]}
  for(const patch of [{merchant:"wrong"},{network:"other"},{tx:"changed"}]){
    ctx.config.checkout.providers={transfer:{receipt:()=>({...sample,...patch})}}
    await expect(transferPayment(ctx,row.id,"sample",0)).rejects.toThrow("尚无")
  }
  expect(finance(ctx).entries).toHaveLength(0)
})

test("转账按收款单、网络及唯一事件复查，等待确认不占用最终凭证",async()=>{
  const {transferPayment}=await import("./checkout.js")
  const row=order("transfer")
  const log={index:1,type:"Transfer",receiver:"isolated:"+row.id,asset:"demo",unit:row.unit,decimals:4,amount:row.amount}
  const receipt={tx:"sample",merchant:"test",network:"bsc",logs:[log],success:true,final:false}
  ctx.config.checkout.providers={transfer:{receipt:()=>receipt}}
  const check=()=>transferPayment(ctx,row.id,"sample",1)
  receipt.final=true
  receipt.logs.push(log)
  await expect(check()).rejects.toThrow("唯一")
  receipt.logs.pop()
  receipt.final=false
  expect(await check()).toMatchObject({status:"pending",confirming:true})
  expect(finance(ctx).events.length).toBe(0)
  receipt.final=true
  expect((await check()).status).toBe("active")
  expect((await check()).status).toBe("active")
  expect(finance(ctx).entries.length).toBe(1)
})

test("运营权限回收后不能重放旧管理回执，预览不保存敏感读结果",async()=>{
  const handler=createHandler(db,{demo:true})
  const headers=new Headers({"X-Radar":"v2","X-Radar-Admin":"1","Content-Type":"application/json"})
  const send=(path,body)=>handler(new Request("http://localhost/api/v2"+path,{headers,method:"POST",body:JSON.stringify(body)}))
  const login=await send("/auth/demo",{userId:"ops"})
  headers.set("Cookie",login.headers.get("set-cookie").split(";")[0])
  headers.set("Idempotency-Key","receipt")
  const body={mode:"extend",days:1,plan:"plus",reason:"本地验证",version:ctx.user.version}
  expect((await send("/admin/users/u2/preview",body)).status).toBe(200)
  expect(db.query("SELECT count(*) n FROM receipts WHERE op LIKE '%preview'").get().n).toBe(0)
  expect((await send("/admin/users/u2/entitlements",body)).status).toBe(200)
  db.run("UPDATE admin_roles SET permission='review' WHERE user_id='ops'")
  expect((await send("/admin/users/u2/entitlements",body)).status).toBe(403)
  expect((await send("/admin/users/u2/preview",body)).status).toBe(403)
})

test("公共许可的匿名范围、别名、授权起止在用户和审核视图一致",()=>{
  db.run("INSERT INTO public_grants VALUES('s4','u1','北极星精选',?,?,'anonymous-v1')",[ctx.now-500,ctx.now+500])
  const visible=()=>access({...ctx,path:"/sources",method:"GET",url:new URL("http://localhost")}).items.some(s=>s.id==="s4")
  const allowed=()=>ops("overview").sources.find(s=>s.id==="s4").granted
  expect(visible()).toBeTrue()
  expect(allowed()).toBeTrue()
  for(const fields of [["unknown","北极星精选",0],["anonymous-v1","旧别名",0],["anonymous-v1","北极星精选",ctx.now+1]]){
    db.run("UPDATE public_grants SET policy=?,alias=?,approved_at=?",fields)
    expect(visible()).toBeFalse()
    expect(allowed()).toBeFalse()
  }
  ctx.now+=500
  expect(visible()).toBeFalse()
  expect(allowed()).toBeFalse()
})

test("已入账数据经离线副本恢复可追溯，持久库拒绝启用沙箱收款",async()=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import("node:fs")
  const {tmpdir}=await import("node:os")
  const {copyDatabase}=await import("./migrate.js")
  const row=order()
  receive(ctx,proof(row))
  const {createSettlement}=await import("./settlement.js")
  const job=createSettlement(ctx,"bsc",()=>({items:[],next:""}))
  expect((await job.tick()).retry).toBe(0)
  expect(receive(ctx,{...proof(row),reference:"orphan"}).status).toBe("review")
  const dir=mkdtempSync(tmpdir()+"/radar-commerce-")
  try{
    writeFileSync(dir+"/source.db",db.serialize(),{mode:0o600})
    copyDatabase("upgrade",dir+"/source.db",dir+"/copy.db")
    const copy=openDb(dir+"/copy.db")
    try{
      const clone={...ctx,db:copy}
      expect(finance(clone).orders[0].status).toBe("active")
      expect(finance(clone).events).toHaveLength(1)
      expect(finance(clone).issues).toHaveLength(1)
      expect(finance(clone).checks).toHaveLength(1)
      expect(()=>createSettlement(clone,"bsc",()=>({items:[]}))).toThrow("内存")
      expect(copy.query("PRAGMA integrity_check").get().integrity_check).toBe("ok")
      expect(finance(clone).entries).toHaveLength(1)
      expect(quota(clone).limit).toBe(10)
      expect(orders({...clone,method:"GET",path:"/membership"}).plans.flatMap(p=>p.offers)).toHaveLength(0)
      expect(()=>receive(clone,proof(row))).toThrow("内存")
      expect(copy.query("PRAGMA foreign_key_check").all()).toEqual([])
    }finally{copy.close()}
  }finally{rmSync(dir,{recursive:true,force:true})}
})
