import {afterEach,beforeEach,expect,test} from "bun:test"
import {openDb,seed} from "./db.js"
import {createHandler} from "./server.js"
import {finance,fulfill,orders,receive} from "./orders.js"
import {createSettlement} from "./settlement.js"
import {channels,configuration} from "./billing.js"
import {hash} from "./lib.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  const transfer={merchant:"fixture",version:"offline",unit:"USDT",network:"bsc",asset:"test-token",decimals:6,amount:9900000}
  const plus={transfer:{bsc:transfer},web:{...transfer},telegram:{...transfer,unit:"XTR",decimals:0}}
  const vip={transfer:{bsc:{...transfer,amount:19900000}}}
  const checkout={sandbox:true,cycle:{months:1,zone:"UTC"},offers:{plus,vip}}
  ctx={db,config:{demo:true,checkout},now:Date.now(),user:db.query("SELECT * FROM users WHERE id='u2'").get()}
})
afterEach(()=>db.close())
const member=()=>orders({...ctx,method:"GET",path:"/membership"})
const request=(channel="transfer",key="key")=>orders({...ctx,method:"POST",path:"/orders",body:{plan:"plus",channel,network:"bsc"},
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}})})

test("USDT 目录与两档报价唯一，旧月价、旧渠道配置不可覆盖",()=>{
  ctx.config.monthly={plus:"17",vip:"1"}
  expect(member().plans.map(p=>[p.monthly,p.currency,p.offers.map(o=>o.channel)])).toEqual([
    ["0",null,[]],["9.9","USDT",["transfer"]],["19.9","USDT",["transfer"]]])
  expect(channels).toEqual(["transfer"])
  expect(configuration(ctx,"free","transfer","bsc")).toBeUndefined()
  expect(configuration(ctx,"plus","transfer","bsc")?.amount).toBe("9900000")
  const setup=finance(ctx).readiness
  expect(setup.live).toBe(false)
  expect(setup.offers.filter(o=>o.ready).map(o=>o.display)).toEqual(["9.9 USDT","19.9 USDT"])
  expect(JSON.stringify(setup)).not.toContain("test-token")
  for(const channel of ["web","telegram","other",null,["transfer"]]){
    expect(configuration(ctx,"plus",channel,"bsc")).toBeUndefined()
    expect(()=>request(channel)).toThrow("链上转账")
    expect(()=>createSettlement(ctx,channel,()=>({items:[]}))).toThrow()
  }
  ctx.config.displayCurrency="TEST"
  expect(member().plans[1]).toMatchObject({currency:"USDT",offers:[]})
  expect(()=>request()).toThrow("尚未开放")
  expect(member().orders).toHaveLength(0)
})

test("同名资产、精度和金额严格校验，缺项或非安全整数不提供订单",()=>{
  const offer=ctx.config.checkout.offers.plus
  const original=offer.transfer.bsc
  for(const patch of [{unit:"USDC"},{unit:"usdt"},{amount:9900001},{amount:"9.9e6"},{amount:"09900000"},{decimals:5},
      {decimals:0},{decimals:18,amount:9900000000000000000},{network:""},{asset:""},{asset:"USDT"},
      {version:""},{merchant:null},{expiresAt:ctx.now}]){
    offer.transfer.bsc={...original,...patch}
    expect(member().plans[1].offers).toHaveLength(0)
    expect(()=>request()).toThrow("尚未开放")
  }
  offer.transfer.bsc={...original,decimals:1,amount:99}
  expect(request().display).toBe("9.9 USDT")
})

test("实际 HTTP 入口拦截旧缓存回放、非链上支付和客户端篡改。确认后重试返回最新状态",async()=>{
  const handler=createHandler(db,ctx.config)
  const headers=new Headers({"X-Radar":"v2","Content-Type":"application/json"})
  const send=(path,body)=>handler(new Request("http://localhost/api/v2"+path,{headers,method:"POST",body:JSON.stringify(body)}))
  const login=await send("/auth/demo",{userId:"u2"})
  headers.set("Cookie",login.headers.get("set-cookie").split(";")[0])
  headers.set("Idempotency-Key","test")
  const old={channel:"web",plan:"plus"}
  db.run("INSERT INTO receipts VALUES(?,?,?,?,?)",["u2","/orders","test",hash(JSON.stringify(old)),'{"unit":"TEST"}'])
  for(const patch of [{channel:"web"},{channel:"telegram"},{unit:"USDT"},{amount:1},{receiver:"bad"},{network:"other"},{plan:"free"}])
    expect((await send("/orders",{channel:"transfer",plan:"plus",network:"bsc",...patch})).status).toBe(422)
  const body={channel:"transfer",plan:"plus",network:"bsc"}
  const r=await send("/orders",body)
  expect(r.status).toBe(200)
  const row=await r.json()
  expect(row).toMatchObject({display:"9.9 USDT",status:"pending"})
  expect(JSON.stringify(row)).not.toContain("isolated:")
  const event={merchant:"fixture",reference:row.id,authenticated:true,channel:"transfer",type:"transfer_finalized",user:"u2",
    unit:"USDT",network:"bsc",asset:"test-token",decimals:6,amount:9900000,success:true,final:true,index:1,tx:"test",event:"t",receiver:"isolated:"+row.id}
  receive(ctx,event)
  expect(await (await send("/orders",body)).json()).toMatchObject({id:row.id,status:"active",receivedDisplay:"9.9 USDT"})
  expect((await send("/orders",{...body,plan:"vip"})).status).toBe(409)
  expect(member().orders).toHaveLength(1)
  expect(member().history).toHaveLength(1)
})

test("历史订单保留原单位，旧回执、旧订单重试均不能开通",()=>{
  for(const channel of ["web","telegram","transfer"]){
    const key="old-"+channel
    const quote={channel,unit:"TEST",decimals:2,amount:991,merchant:"fixture",days:10,user:"u2",plan:"plus",reference:key}
    db.run("INSERT INTO orders(id,user_id,plan,channel,quote,created,deadline,status,client_key) VALUES(?,?,?,?,?,?,?,'paid',?)",
      [key,"u2","plus",channel,JSON.stringify(quote),ctx.now,ctx.now+60000,key])
    db.run("INSERT INTO payments VALUES(?,?,?,?,'paid',991,'TEST','')",[key,key,key,ctx.now])
    expect(()=>request(channel,key)).toThrow()
    expect(()=>fulfill(ctx,key)).toThrow()
    expect(()=>receive(ctx,{...quote,type:"transfer_finalized",authenticated:true,index:0,tx:key,event:key})).toThrow()
  }
  expect(member().orders.map(row=>row.display)).toEqual(["9.91 TEST","9.91 TEST","9.91 TEST"])
  expect(member().history).toHaveLength(0)
})

test("账本缺少最终确认时保留游标，重新读取后只发放一次，按原报价核实",async()=>{
  const row=request()
  const sample={network:"bsc",tx:"caseX",merchant:"fixture",success:true,final:false,logs:[]}
  ctx.config.checkout.providers={transfer:{receipt:()=>sample}}
  const seen=[]
  const job=createSettlement(ctx,"bsc",cursor=>{
    seen.push(cursor)
    return {next:"page-1",items:cursor?[]:[{channel:"transfer",reference:row.id,transaction:sample.tx,index:2}]}
  })
  expect((await job.tick()).retry).toBe(1)
  expect(finance(ctx).issues).toHaveLength(0)
  expect(member().orders[0].status).toBe("pending")
  ctx.config.checkout.offers.plus.transfer.bsc.asset="changed"
  sample.logs=[{index:2,type:"Transfer",receiver:"isolated:"+row.id,unit:"USDT",asset:"test-token",amount:9900000,decimals:6}]
  sample.final=true
  expect((await job.tick()).fulfilled).toBe(1)
  expect((await job.tick()).fulfilled).toBe(0)
  expect(seen).toEqual(["","","page-1"])
  expect(member().history).toHaveLength(1)
  expect(finance(ctx).events[0]).toMatchObject({display:"9.9 USDT",evidence:"ledger"})
  expect(finance(ctx).totals[0]).toMatchObject({paidDisplay:"9.9 USDT",refundedDisplay:"0 USDT"})
})

test("缺模拟配置、使用旧按天周期或未报价都不建单",()=>{
  const config=ctx.config.checkout
  for(const patch of [{sandbox:false},{cycle:{days:30}},{offers:{}},{offers:{plus:{web:config.offers.plus.web}}}]){
    ctx.config.checkout={...config,...patch}
    expect(()=>request()).toThrow("尚未开放")
    expect(member().plans[1].offers).toHaveLength(0)
  }
  expect(member().orders).toHaveLength(0)
})

