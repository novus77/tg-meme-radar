import {afterEach,beforeEach,expect,test} from "bun:test"
import {Database} from "bun:sqlite"
import {openDb,seed} from "./db.js"
import {orders,finance} from "./orders.js"
import {bsc,solana,replayCheckout,replayDestination} from "./collection-assets.js"
import {localRpc} from "./collection-rpc.js"
import {bscFixture,solFixture,hex,word,sig} from "./collection-fixtures.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {snapshot} from "./quota.js"
import {createHandler} from "./server.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  ctx={db,now:Math.floor(Date.now()/1000)*1000-60000,config:{checkout:replayCheckout()}}
})
afterEach(()=>db.close())
const user=()=>db.query("SELECT * FROM users WHERE id='u2'").get()
const member=()=>orders({...ctx,user:user(),method:"GET",path:"/membership",now:Date.now()})
const order=(network,plan="plus",key=network+plan)=>orders({...ctx,user:user(),method:"POST",path:"/orders",
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}}),body:{network,plan,channel:"transfer"}})
const target=row=>replayDestination(row.network,row.id)

test("隔离报价锁定两链资产和最小单位，用户视图不返回收款目标",()=>{
  expect(bsc.contract).toBe("0x55d398326f99059ff775485246999027b3197955")
  expect(bsc.topic).toHaveLength(66)
  expect(solana.mint.startsWith("Es9v")&&solana.mint.endsWith("wNYB")).toBe(true)
  const a=order("bsc")
  const b=order("solana","vip")
  expect(a.amount).toBe("9900000000000000000")
  expect(b.amount).toBe("19900000")
  expect(target(a)).not.toBe(target(order("bsc","plus","other")))
  for(const row of [a,b])expect(JSON.stringify(member())).not.toContain(target(row))
})
test("只读传输拒绝站外、凭据和广播请求",async()=>{
  for(const url of ["https://example.org","http://127.0.0.1:3000/?key=1","http://test@127.0.0.1:3000"])
    expect(()=>localRpc(url)).toThrow()
  await expect(localRpc("http://127.0.0.1:3555")("sendTransaction",[])).rejects.toThrow("只读")
})

const bscData=row=>bscFixture(row,ctx.now)
test("BSC 只扫描已终局区间，保留完整 18 位精度并检查前一断点",async()=>{
  const row=order("bsc","vip")
  const {data,read}=bscData(row)
  data.logs.push(data.log)
  const page=await read()
  expect(page.entries).toEqual([{amount:row.amount,index:2,tx:word(999),observedAt:ctx.now+3000}])
  expect(page.checkpoint).toEqual({height:100,hash:word(200)})
  expect((await read(page.checkpoint)).entries).toHaveLength(0)
  data.block.hash=word(1)
  await expect(read(page.checkpoint)).rejects.toThrow()
})
test("BSC 拒绝错网、伪精度、终局缺失、回执矛盾、移除及越界日志",async()=>{
  const row=order("bsc")
  for(const mutate of [d=>d.chain="0x1",d=>d.decimals=word(6),d=>d.head=null,d=>d.receipt=null,
    d=>d.receipt.logs[0].data=word(0),d=>d.log.removed=true,d=>d.log.blockNumber="0x65",
    d=>d.receipt.blockHash=word(888),d=>d.head.hash=word(12),d=>d.log.data="0x1",d=>d.block.timestamp=null]){
    const {data,read}=bscData(row)
    mutate(data)
    await expect(read()).rejects.toThrow()
  }
})
test("BSC 无关资产、错误目标、失败交易和自转不能成为付款",async()=>{
  const row=order("bsc")
  for(const mutate of [d=>d.log.address="0x"+"f".repeat(40),d=>d.log.topics[2]=word(5),
    d=>d.receipt.status="0x0",d=>d.log.topics[1]=d.log.topics[2]]){
    const {data,read}=bscData(row)
    mutate(data)
    expect((await read()).entries).toHaveLength(0)
  }
})

const solData=row=>solFixture(row,ctx.now)
test("Solana 解析顶层 TransferChecked 与 CPI 内部 Transfer 并核对目标净增",async()=>{
  const row=order("solana")
  const {read,data}=solData(row)
  const result=await read()
  expect(result.entries).toEqual([{tx:sig(1),amount:row.amount,index:0,observedAt:ctx.now+5000,type:"TransferChecked"}])
  expect((await read(result.checkpoint)).entries).toEqual([])
  data.tx.transaction.message.instructions=[{programId:"other"}]
  data.ix.parsed={type:"transfer",info:{source:"B".repeat(44),destination:target(row),amount:row.amount}}
  data.tx.meta.innerInstructions=[{index:0,instructions:[data.ix]}]
  expect((await read()).entries[0]).toMatchObject({type:"Transfer",index:1,amount:row.amount})
})
test("Solana 断页、缺失交易、签名槽号冲突、网络与程序不符时保留断点",async()=>{
  const row=order("solana")
  for(const mutate of [d=>d.genesis="other",d=>d.account.owner="other",d=>d.account.data.parsed.info.decimals=9,
    d=>d.tx=null,d=>d.tx.slot++,d=>d.tx.blockTime=null,d=>d.tx.transaction.signatures[0]=sig(2),
    d=>d.lines[0].confirmationStatus="confirmed"]){
    const {data,read}=solData(row)
    mutate(data)
    await expect(read()).rejects.toThrow()
  }
  const {read}=solData(row)
  await expect(read({signature:sig(2),slot:101})).rejects.toThrow()
})
test("Solana 错 mint、混合入账、净增差额、缺少余额或伪程序均不发放",async()=>{
  const row=order("solana")
  for(const mutate of [d=>d.ix.parsed.info.mint="other",d=>d.ix.programId="other",
    d=>d.tx.transaction.message.instructions.push(d.ix),d=>d.tx.meta.postTokenBalances=[],
    d=>d.tx.meta.preTokenBalances[0].uiTokenAmount.amount="1",d=>d.lines[0].err={InstructionError:1},
    d=>d.tx.meta.err={InstructionError:1},d=>d.ix.parsed.info.tokenAmount.decimals=9]){
    const {data,read}=solData(row)
    mutate(data)
    expect((await read()).entries).toEqual([])
  }
})
test("Solana 超过一页按最早签名推进，重读不漏最新转账",async()=>{
  const {data,read}=solData(order("solana"))
  data.lines.push(...Array.from({length:51},(_,i)=>({signature:sig(i+2),slot:101,err:{failed:true},confirmationStatus:"finalized"})))
  const page=await read()
  expect(page.entries).toEqual([])
  expect(page.checkpoint.signature).toBe(sig(3))
  expect((await read(page.checkpoint)).entries[0].tx).toBe(sig(1))
})

const unavailable=async()=>{throw Error("unavailable:private-endpoint")}
const monitor=(bsc=unavailable,solana=unavailable)=>createCollectionMonitor(ctx,{bsc,solana,fromBlock:100,fromSlot:100})
const status=row=>db.query("SELECT status FROM orders WHERE id=?").get(row.id).status
const position=row=>JSON.parse(db.query("SELECT checkpoint FROM collection_watch WHERE order_id=?").get(row.id).checkpoint)
const entries=()=>db.query("SELECT count(*) total FROM entitlements WHERE user_id='u2'").get().total
test("从原始 BSC 日志自动开通，按区块时间采信按时到账、迟到扫描的订单",async()=>{
  ctx.now-=20*60000
  const row=order("bsc")
  expect(member().orders[0].status).toBe("expired")
  const data=bscData(row)
  const job=monitor(data.rpc)
  expect((await job.tick()).bsc).toMatchObject({processed:1,fulfilled:1,retry:0})
  expect(position(row).height).toBe(100)
  expect(member().active.plan).toBe("plus")
  expect(member().orders[0]).toMatchObject({status:"active",receivedDisplay:"9.9 USDT",paid:ctx.now+3000})
  expect(snapshot({...ctx,user:user(),now:Date.now()}).quota).toMatchObject({plan:"plus",limit:10})
  db.query("UPDATE collection_watch SET checkpoint=NULL").run()
  await job.tick()
  expect(entries()).toBe(1)
  expect(finance(ctx).events).toHaveLength(1)
  expect(finance(ctx).events[0]).toMatchObject({display:"9.9 USDT",evidence:"ledger"})
})
test("Solana 专业版净增确认，重复扫描、重建服务和序列化恢复后不重发",async()=>{
  const row=order("solana","vip")
  const data=solData(row)
  const job=monitor(undefined,data.rpc)
  expect((await job.tick()).solana.fulfilled).toBe(1)
  expect(snapshot({...ctx,user:user(),now:Date.now()}).quota).toMatchObject({plan:"vip",limit:20})
  const image=db.serialize()
  await job.stop()
  db.close()
  db=new Database(image,{strict:true})
  ctx.db=db
  expect(position(row).signature).toBe(sig(1))
  expect((await monitor(undefined,data.rpc).tick()).solana.processed).toBe(0)
  expect(entries()).toBe(1)
  expect(member().orders[0].receivedDisplay).toBe("19.9 USDT")
})
test("差一最小单位、创建前、截止时及之后到账转复核",async()=>{
  ctx.now-=20*60000
  const row=order("bsc")
  const original=db.serialize()
  for(const [delta,offset] of [[-1,2],[1,2],[0,-1],[0,900],[0,901]]){
    db.close()
    db=new Database(original,{strict:true})
    ctx.db=db
    const {data,rpc}=bscData(row)
    data.block.timestamp=hex(ctx.now/1000+offset)
    data.log.data=word(BigInt(row.amount)+BigInt(delta))
    data.receipt.logs=[data.log]
    await monitor(rpc).tick()
    expect(status(row)).toBe("review")
    expect(finance(ctx).issues).toHaveLength(1)
    expect(entries()).toBe(0)
  }
})
test("两条链隔离，临时错误不丢断点，权益暂停后恢复补发、跨档排期",async()=>{
  const first=order("solana")
  const second=order("bsc","vip")
  const a=solData(first)
  const b=bscData(second)
  const job=monitor(b.rpc,a.rpc)
  ctx.config.features={quota:false}
  const receipt=b.data.receipt
  b.data.receipt=null
  const result=await job.tick()
  expect(result.bsc.retry).toBe(1)
  expect(position(second)).toBeNull()
  expect(status(first)).toBe("paid")
  expect(result.solana.deferred).toBe(1)
  ctx.config.features.quota=true
  await job.tick()
  expect(status(first)).toBe("active")
  b.data.receipt=receipt
  await job.tick()
  expect(member().active).toMatchObject({plan:"plus",next:{plan:"vip"}})
  expect(entries()).toBe(2)
  expect(finance(ctx).checks.every(item=>item.failures===0)).toBe(true)
})
test("同一订单两次真实入账只开通一次，第二笔留作复核",async()=>{
  const row=order("bsc","vip")
  const {data,rpc}=bscData(row)
  const next={...data.log,logIndex:"0x3"}
  data.logs.push(next)
  data.receipt.logs.push(next)
  await monitor(rpc).tick()
  const summary=finance(ctx)
  expect(entries()).toBe(1)
  expect(summary.issues[0].reason).toBe("重复到账")
  expect(summary.totals[0].paidDisplay).toBe("19.9 USDT")
})
test("Solana 归属不唯一转复核，重放不重复建单，视图无原始数据",async()=>{
  const row=order("solana")
  const {data,rpc}=solData(row)
  data.tx.transaction.message.instructions.push(data.ix)
  const job=monitor(undefined,rpc)
  await job.tick()
  db.run("UPDATE collection_watch SET checkpoint=NULL")
  await job.tick()
  expect(entries()).toBe(0)
  expect(finance(ctx).issues).toHaveLength(1)
  const view=JSON.stringify([finance(ctx),member()])
  for(const value of [sig(1),target(row),solana.mint,"private-endpoint"])expect(view).not.toContain(value)
})
test("拒绝非隔离配置和错配报价",async()=>{
  const row=order("bsc")
  ctx.config.checkout.replay=false
  expect(()=>monitor()).toThrow()
  ctx.config.checkout.replay=true
  db.query("UPDATE orders SET quote=json_set(quote,'$.asset','wrong')").run()
  const job=monitor(bscData(row).rpc)
  expect((await job.tick()).bsc.retry).toBe(1)
  expect(entries()).toBe(0)
})


function loopback(read){
  return Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req){
    const {method,params,id}=await req.json()
    const result=await read(method,params)
    if(result instanceof Response)return result
    return Response.json({jsonrpc:"2.0",id,result})
  }})
}
test("双链 HTTP 回放定时对账，断开后重连，停机不再请求",async()=>{
  const first=order("bsc")
  const second=order("solana")
  const a=bscData(first)
  const b=solData(second)
  let calls=0
  let interrupted=true
  const server=loopback(async(method,params)=>{
    calls++
    if(method==="eth_getLogs"&&interrupted)return new Response("unavailable",{status:503})
    return method.startsWith("eth_")?a.rpc(method,params):b.rpc(method,params)
  })
  const rpc=localRpc(server.url.origin)
  const job=monitor(rpc,rpc)
  try{
    const result=await job.tick()
    expect(result.bsc).toMatchObject({retry:1,error:"unavailable"})
    expect(position(first)).toBeNull()
    expect(status(second)).toBe("active")
    interrupted=false
    job.start(15)
    const until=Date.now()+3000
    while(entries()<2&&Date.now()<until)await Bun.sleep(10)
    await job.stop()
    const count=calls
    await Bun.sleep(50)
    expect(calls).toBe(count)
    expect(entries()).toBe(2)
    expect(status(first)).toBe("active")
    expect(finance(ctx).checks.every(item=>item.failures===0)).toBe(true)
  }finally{
    await job.stop()
    server.stop(true)
  }
})
test("HTTP 错误 ID、JSON-RPC 错误、重定向和超时不接受",async()=>{
  const server=loopback(async method=>{
    if(method==="eth_chainId")return Response.json({jsonrpc:"2.0",id:999,result:"0x38"})
    if(method==="eth_getLogs")return Response.json({jsonrpc:"2.0",id:2,error:{code:-1}})
    if(method==="getGenesisHash")return new Response(null,{status:302,headers:{location:"/redirected"}})
    await Bun.sleep(60)
    return []
  })
  try{
    const rpc=localRpc(server.url.origin)
    for(const method of ["eth_chainId","eth_getLogs","getGenesisHash"])await expect(rpc(method)).rejects.toThrow()
    await expect(localRpc(server.url.origin,5)("getTransaction")).rejects.toThrow()
  }finally{server.stop(true)}
})
test("空区间落断点，下一轮只查新高度，任务重叠时返回 busy",async()=>{
  const row=order("bsc")
  const {data,rpc}=bscData(row)
  data.logs=[]
  const ranges=[]
  const job=monitor(async(method,params)=>{
    if(method==="eth_getLogs")ranges.push([params[0].fromBlock,params[0].toBlock])
    if(method==="eth_getBlockByNumber"&&params[0]==="0x65")return data.head
    return rpc(method,params)
  })
  const first=job.tick()
  expect((await job.tick()).bsc.busy).toBe(true)
  await first
  expect(position(row).height).toBe(100)
  data.head={...data.block,number:"0x65",hash:word(201)}
  await job.tick()
  expect(position(row).height).toBe(101)
  expect(ranges).toEqual([["0x64","0x64"],["0x65","0x65"]])
})
test("页尾写入失败不推进，恢复后重放只履约一次",async()=>{
  const row=order("bsc")
  const job=monitor(bscData(row).rpc)
  db.run("CREATE TRIGGER offline_failure BEFORE UPDATE OF checkpoint ON collection_watch BEGIN SELECT RAISE(ABORT,'interrupted'); END")
  expect((await job.tick()).bsc.retry).toBe(1)
  expect(position(row)).toBeNull()
  db.run("DROP TRIGGER offline_failure")
  expect((await job.tick()).bsc.retry).toBe(0)
  expect(position(row).height).toBe(100)
  expect(entries()).toBe(1)
  expect(finance(ctx).events).toHaveLength(1)
})
test("同价订单仅按目标归属，一单失败另一单仍能核验",async()=>{
  const a=order("solana")
  const b=order("solana","plus","another")
  const src=solData(b)
  const job=monitor(undefined,(method,params)=>params?.[0]===target(a)?unavailable():src.rpc(method,params))
  expect((await job.tick()).solana.retry).toBe(1)
  expect((await job.tick()).solana.fulfilled).toBe(1)
  expect(status(a)).toBe("pending")
  expect(status(b)).toBe("active")
})
test("停用账号保留已核验到账，恢复后补发，不重复计费",async()=>{
  const row=order("bsc")
  const job=monitor(bscData(row).rpc)
  db.run("UPDATE users SET disabled=1 WHERE id='u2'")
  expect((await job.tick()).bsc.deferred).toBe(1)
  expect(status(row)).toBe("paid")
  db.run("UPDATE users SET disabled=0 WHERE id='u2'")
  db.run("UPDATE fulfillment_retry SET next_at=0")
  await job.tick()
  expect(status(row)).toBe("active")
  expect(entries()).toBe(1)
  expect(finance(ctx).events).toHaveLength(1)
})


test("登录建单到会员与财务读回，拒绝用户提交凭证，非财务角色无权查账",async()=>{
  const api=createHandler(db,{...ctx.config,demo:true})
  async function session(userId){
    const headers=new Headers({"X-Radar":"v2","content-type":"application/json"})
    if(userId==="ops")headers.set("X-Radar-Admin","1")
    function call(path,body){
      return api(new Request("http://localhost/api/v2"+path,
        {method:body?"POST":"GET",headers,body:JSON.stringify(body)}))
    }
    const login=await call("/auth/demo",{userId})
    headers.set("cookie",login.headers.get("set-cookie").split(";")[0])
    headers.set("idempotency-key","http-collection")
    return call
  }
  const client=await session("u2")
  const admin=await session("ops")
  const body={channel:"transfer",network:"bsc",plan:"plus"}
  expect((await client("/orders",{...body,observedAt:Date.now(),amount:"1",status:"paid"})).status).toBe(422)
  const row=await (await client("/orders",body)).json()
  expect(row.status).toBe("pending")
  expect((await client("/admin/orders")).status).toBe(403)
  const {data,rpc}=bscData(row)
  const job=monitor(rpc)
  data.chain="0x1"
  await job.tick()
  const failure=await (await admin("/admin/orders")).json()
  expect(failure.checks.find(item=>item.network==="bsc")).toMatchObject({error:"identity",failures:1})
  data.chain="0x38"
  const at=(Math.floor(row.created/1000)+1)*1000
  data.block.timestamp=hex(at/1000)
  await Bun.sleep(Math.max(0,at-Date.now()+5))
  expect((await job.tick()).bsc.fulfilled).toBe(1)
  const details=await (await client("/membership")).json()
  expect(details.active.plan).toBe("plus")
  expect((await (await client("/orders",body)).json()).status).toBe("active")
  expect((await (await (await session("u3"))("/orders")).json()).items).toEqual([])
  db.run("UPDATE admin_roles SET permission='billing'")
  const view=await (await admin("/admin/orders")).json()
  expect(view.events[0].display).toBe("9.9 USDT")
  expect(view.checks.find(item=>item.network==="bsc").error).toBeNull()
  expect(view.readiness.live).toBe(false)
  for(const value of [word(999),target(row),bsc.contract])expect(JSON.stringify([details,view])).not.toContain(value)
  for(const role of ["review","operations","audit"]){
    db.query("UPDATE admin_roles SET permission=?").run(role)
    expect((await admin("/admin/orders")).status).toBe(403)
  }
})
test("跨截止秒时保守复核，不以扫描时钟放行",async()=>{
  ctx.now-=20*60000-300
  const row=order("bsc")
  const {rpc,data}=bscData(row)
  data.block.timestamp=hex(Math.floor(row.deadline/1000))
  await monitor(rpc).tick()
  expect(finance(ctx).issues[0].reason).toBe("临界到账待核对")
  expect(entries()).toBe(0)
})

test("BSC 同一回执另有更早的转账，日志漏报时不得入账或推进",async()=>{
  const row=order("bsc")
  const {data,rpc}=bscData(row)
  const small={...data.log,data:word(3),logIndex:"0x1"}
  data.receipt.logs.unshift(small)
  const job=monitor(rpc)
  expect((await job.tick()).bsc.error).toBe("evidence")
  expect(position(row)).toBeNull()
  expect(entries()).toBe(0)
  data.logs.push(small)
  await job.tick()
  expect(status(row)).toBe("review")
  expect(entries()).toBe(0)
})
function solPair(row){
  const {data,rpc}=solData(row)
  const early=structuredClone(data.tx)
  early.slot=101
  early.transaction.signatures[0]=sig(2)
  const newer=data.lines[0]
  data.lines=[{...newer,signature:sig(2),slot:101}]
  const job=monitor(undefined,(method,params)=>method==="getTransaction"&&params[0]===sig(2)?early:rpc(method,params))
  return {early,job,add:()=>data.lines.unshift(newer)}
}
for(const split of [false,true])test("Solana 按签名时间先处理异常再处理足额入账 · "+(split?"分两轮":"同一页"),async()=>{
  const row=order("solana")
  const {early,job,add}=solPair(row)
  early.meta.preTokenBalances=[]
  if(split)await job.tick()
  add()
  await job.tick()
  expect(status(row)).toBe("review")
  expect(entries()).toBe(0)
  expect(finance(ctx).issues.length).toBeGreaterThanOrEqual(1)
})
test("Solana 内部指令缺失但余额增加时必须停留，补齐后可开通",async()=>{
  const row=order("solana")
  const {data,rpc}=solData(row)
  const job=monitor(undefined,rpc)
  data.tx.transaction.message.instructions=[{programId:"wrapper"}]
  data.tx.meta.innerInstructions=null
  expect((await job.tick()).solana.error).toBe("evidence")
  expect(position(row)).toBeNull()
  data.tx.meta.innerInstructions=[{index:0,instructions:[data.ix]}]
  expect((await job.tick()).solana.fulfilled).toBe(1)
})
test("Solana 目标先收到原生 SOL，后收到 USDT，不影响有效入账",async()=>{
  const row=order("solana")
  const {early,job,add}=solPair(row)
  early.transaction.message.instructions=[{program:"system",programId:"1".repeat(32),parsed:{
    type:"transfer",info:{source:"B".repeat(44),destination:target(row),lamports:55}}}]
  early.meta.preTokenBalances=[]
  early.meta.postTokenBalances=[]
  await job.tick()
  expect(status(row)).toBe("pending")
  add()
  expect((await job.tick()).solana.fulfilled).toBe(1)
  expect(finance(ctx).issues).toEqual([])
})
test("每轮有新订单时，已失败的老订单仍能及时重试",async()=>{
  const row=order("solana")
  const {data,rpc}=solData(row)
  const job=monitor(undefined,(method,params)=>params?.[0]&&method==="getSignaturesForAddress"&&params[0]!==target(row)
    ?[]:rpc(method,params))
  const tx=data.tx
  data.tx=null
  expect((await job.tick()).solana.retry).toBe(1)
  data.tx=tx
  for(let i=0;i<5;i++){
    order("solana","plus","new-"+i)
    await job.tick()
  }
  expect(status(row)).toBe("active")
  expect(entries()).toBe(1)
})

test("双链任务不履约或改写其它演练商户的已付订单",async()=>{
  const row=order("bsc")
  db.query("UPDATE orders SET quote=json_set(quote,'$.merchant','another'),status='paid',paid=? WHERE id=?").run(ctx.now,row.id)
  const job=monitor()
  expect((await job.tick()).bsc.deferred).toBe(0)
  expect(db.query("SELECT count(*) n FROM fulfillment_retry").get().n).toBe(0)
  expect(status(row)).toBe("paid")
})
test("报价和付款人的快照被改写时不发放，节点故障不泄漏细节",async()=>{
  const row=order("bsc")
  const job=monitor()
  const patch=db.query("UPDATE orders SET quote=json_set(quote,?,?) WHERE id=?")
  const original=db.query("SELECT quote FROM orders WHERE id=?").get(row.id)
  for(const [name,value] of [["$.user","u1"],["$.amount","1"],["$.decimals",6],["$.cycle.days",30],["$.plan","vip"]]){
    patch.run(name,value,row.id)
    expect((await job.tick()).bsc.error).toBe("identity")
    db.query("UPDATE orders SET quote=? WHERE id=?").run(original.quote,row.id)
  }
  expect((await job.tick()).bsc.error).toBe("unavailable")
  expect(JSON.stringify(finance(ctx))).not.toContain("private-endpoint")
  expect(entries()).toBe(0)
})
