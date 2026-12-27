import {beforeEach,afterEach,expect,test} from "bun:test"
import {openDb,seed} from "./db.js"
import {orders,receive,finance} from "./orders.js"
import {transferPayment} from "./checkout.js"
import {createSettlement} from "./settlement.js"
import {period} from "./plans.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  const shared={unit:"USDT",version:"v2",merchant:"offline"}
  const bsc={...shared,network:"bsc",asset:"sample-bsc",decimals:18,amount:"9900000000000000000"}
  const solana={...shared,network:"solana",asset:"sample-Sol",decimals:6,amount:"9900000"}
  const offers={plus:{transfer:{bsc,solana}},vip:{transfer:{
    bsc:{...bsc,amount:"19900000000000000000"},solana:{...solana,amount:"19900000"}}}}
  ctx={db,user:db.query("SELECT * FROM users WHERE id='u2'").get(),now:Date.now(),
    config:{checkout:{sandbox:true,offers}}}
})
afterEach(()=>db.close())
const member=()=>orders({...ctx,method:"GET",path:"/membership"})
const order=(network,plan="plus",key=plan+"-"+network)=>orders({...ctx,path:"/orders",method:"POST",
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}}),body:{plan,channel:"transfer",network}})
const account=()=>period(db,db.query("SELECT * FROM users WHERE id='u2'").get(),ctx.now)
const proof=row=>({channel:"transfer",type:"transfer_finalized",authenticated:true,user:"u2",reference:row.id,
  unit:"USDT",network:row.network,amount:row.amount,merchant:"offline",tx:"same",index:1,event:"same",
  asset:row.network==="bsc"?"sample-bsc":"sample-Sol",receiver:"isolated:"+row.id,decimals:row.decimals,success:true,final:true})

test("须明确选链，同一幂等键不能换链，单链下线不能串到另一链",()=>{
  for(const network of [undefined,"","sol","eth","ethereum","BSC",["solana"],null])expect(()=>order(network)).toThrow("网络")
  expect(member().networks).toEqual(["bsc","solana"])
  expect(member().plans.map(plan=>plan.offers.length)).toEqual([0,2,2])
  expect(finance(ctx).readiness.offers).toHaveLength(4)
  const first=order("bsc")
  expect(()=>order("solana","plus","plus-bsc")).toThrow("已变化")
  delete ctx.config.checkout.offers.plus.transfer.bsc
  expect(order("bsc").id).toBe(first.id)
  expect(()=>order("bsc","plus","new")).toThrow("尚未开放")
  expect(order("solana").network).toBe("solana")
  expect(member().plans[1].offers.map(item=>item.network)).toEqual(["solana"])
})

test("两档双链报价精确读写，不合并同名交易，汇总与退款不经过浮点数",()=>{
  for(const plan of ["plus","vip"])for(const network of ["bsc","solana"]){
    const row=order(network,plan)
    expect(row).toMatchObject({network,cycle:{months:1,zone:"UTC"},display:plan==="vip"?"19.9 USDT":"9.9 USDT"})
    const event={...proof(row),tx:plan,event:plan}
    expect(receive(ctx,event).received).toBe(row.amount)
    expect(receive(ctx,event).status).toBe("active")
  }
  const totals=finance(ctx).totals
  expect(totals).toHaveLength(2)
  expect(totals.find(t=>t.network==="bsc")).toMatchObject({paid:"29800000000000000000",paidDisplay:"29.8 USDT"})
  expect(totals.find(t=>t.network==="solana")).toMatchObject({paid:"29800000",paidDisplay:"29.8 USDT"})
  expect(member().history).toHaveLength(4)
})

test("BSC 最小单位差一即拦截，大额完整冲正仅一次",()=>{
  const row=order("bsc","vip")
  expect(row.amount).toBe("19900000000000000000")
  expect(receive(ctx,{...proof(row),amount:"19900000000000000001"}).status).toBe("review")
  expect(finance(ctx).events[0].amount).toBe("19900000000000000001")
  const paid=order("bsc")
  const event={...proof(paid),tx:"paid",event:"p"}
  receive(ctx,event)
  const refund={...event,event:"r",type:"refund",refundId:"r",refundStatus:"succeeded"}
  expect(receive(ctx,refund).status).toBe("refunded")
  expect(receive(ctx,refund).status).toBe("refunded")
  expect(finance(ctx).totals[0].refunded).toBe("9900000000000000000")
  expect(finance(ctx).entries).toHaveLength(2)
})

test("自然月从生效时刻顺延，跨年和月末按 UTC 逐期截短，固定天数报价拒绝",()=>{
  ctx.now=Date.UTC(2026,11,31,23,51,12)
  for(const [i,until] of [Date.UTC(2027,0,31,23,51,12),Date.UTC(2027,1,28,23,51,12),Date.UTC(2027,2,28,23,51,12)].entries()){
    const row=order(i===1?"solana":"bsc","plus","renew-"+i)
    receive(ctx,{...proof(row),tx:row.id,event:row.id})
    expect(account().until).toBe(until)
  }
  ctx.config.checkout.cycle={days:30}
  expect(()=>order("solana","vip")).toThrow("尚未开放")
})

test("双链账本独立推进，SPL 指令匹配、延迟确认及游标重启",async()=>{
  const bsc=order("bsc")
  const sol=order("solana")
  const b={...proof(bsc),final:false,logs:[{...proof(bsc),type:"Transfer"}]}
  const s={...proof(sol),instructions:[{type:"TransferChecked",program:"spl-token",index:1,
    destination:"isolated:"+sol.id,mint:"sample-Sol",amount:"9900000",decimals:6,unit:"USDT"}]}
  ctx.config.checkout.providers={transfer:{receipt:n=>n==="bsc"?b:s}}
  const run=row=>createSettlement(ctx,row.network,cursor=>({next:"1",items:cursor?[]:[
    {channel:"transfer",reference:row.id,transaction:"same",index:1}]})).tick()
  expect((await run(bsc)).retry).toBe(1)
  expect((await run(sol)).fulfilled).toBe(1)
  expect((await run(sol)).processed).toBe(0)
  b.final=true
  expect((await run(bsc)).fulfilled).toBe(1)
  expect(finance(ctx).checks.map(c=>c.network).sort()).toEqual(["bsc","solana"])
  expect(finance(ctx).entries).toHaveLength(2)
})

test("Solana 不采信 EVM 日志或错误指令，mint 区分大小写",async()=>{
  const row=order("solana")
  const event=proof(row)
  const instruction={type:"TransferChecked",program:"spl-token",index:1,destination:event.receiver,
    mint:"sample-Sol",amount:row.amount,decimals:6,unit:"USDT"}
  const receipt={...event,logs:[{...event,type:"Transfer"}],instructions:[]}
  ctx.config.checkout.providers={transfer:{receipt:()=>receipt}}
  for(const instructions of [[],[instruction,instruction],[{...instruction,program:"fake"}],[{...instruction,destination:"other"}]]){
    receipt.instructions=instructions
    await expect(transferPayment(ctx,row.id,"same",1)).rejects.toThrow("唯一")
  }
  receipt.instructions=[{...instruction,mint:"sample-sol"}]
  expect((await transferPayment(ctx,row.id,"same",1)).status).toBe("review")
  expect(member().history).toHaveLength(0)
})

test("Solana 签名大小写敏感，跨网络账本不能处理另一链的待发放权益",async()=>{
  const first=order("solana")
  const second=order("solana","plus","again")
  const bsc=order("bsc")
  const one={...proof(first),tx:"CaseSensitive",event:"receipt-1"}
  receive(ctx,one)
  expect(()=>receive(ctx,{...proof(second),tx:one.tx,event:"duplicate"})).toThrow("凭证")
  expect(receive(ctx,{...proof(second),tx:"casesensitive",event:"receipt-2"}).status).toBe("active")
  receive({...ctx,defer:true},proof(bsc))
  const empty=()=>({items:[]})
  expect((await createSettlement(ctx,"solana",empty).tick()).fulfilled).toBe(0)
  expect((await createSettlement(ctx,"bsc",empty).tick()).fulfilled).toBe(1)
  expect(member().history).toHaveLength(3)
})

test("显式错链报价、过期和按天覆盖均逐项阻断，未授权网络不出现在目录",()=>{
  const offers=ctx.config.checkout.offers.plus.transfer
  const valid=offers.bsc
  offers.ethereum={...valid,network:"ethereum"}
  for(const patch of [{network:"solana"},{expiresAt:ctx.now},{days:30},{unit:"BNB"},{amount:"9900000000000000001"}]){
    offers.bsc={...valid,...patch}
    expect(member().plans[1].offers.map(o=>o.network)).toEqual(["solana"])
    expect(()=>order("bsc")).toThrow("尚未开放")
  }
  expect(member().orders).toHaveLength(0)
})

