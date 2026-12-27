import {afterEach,beforeEach,expect,test} from "bun:test"
import {Database} from "bun:sqlite"
import {openDb,seed} from "./db.js"
import {configureWallet,fixedCheckout} from "./fixed-wallet.js"
import {payerChallenge,provePayment,settleFixed} from "./fixed-match.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {orders,fulfill} from "./orders.js"
import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
import {replayDestination} from "./collection-assets.js"
import {testPayer} from "./payer-fixture.js"
import {bscFixture,solFixture,hex,sig,word} from "./collection-fixtures.js"

const now=Math.floor(Date.now()/1000)*1000-60000
const bsc={id:"DEMO-BSC-A",network:"bsc",amount:"9900000000000000001"}
const sol={id:"DEMO-SOLANA-A",network:"solana",amount:"9900000"}
const target=row=>replayDestination(row.network,row.id)
const signer=testPayer("solana")
const owner=signer.address
const sponsor="D".repeat(44)

function sponsored(){
  const fixture=solFixture(sol,now)
  const {tx,ix}=fixture.data
  tx.transaction.signatures.push(sig(2))
  tx.transaction.message.accountKeys.unshift({pubkey:sponsor,signer:true},{pubkey:owner,signer:true})
  ix.parsed.info.authority=owner
  for(const [balances,amount] of [[tx.meta.preTokenBalances,"9900010"],[tx.meta.postTokenBalances,"10"]]){
    balances[0].accountIndex=3
    balances.push({...balances[0],accountIndex:2,owner,uiTokenAmount:{amount,decimals:6}})
  }
  return fixture
}

test("BSC 仅在请求付款人时带出回执核对过的小写 Transfer 来源",async()=>{
  const {rpc,data,read}=bscFixture(bsc,now)
  const from=word(0xabc).toUpperCase()
  data.log.topics[1]=from
  data.receipt.logs[0].topics[1]=from
  expect((await read()).entries[0]).not.toHaveProperty("payer")
  const page=await bscPage({rpc,target:target(bsc),fromBlock:100,includePayer:true})
  expect(page.entries[0].payer).toBe("0x"+"0".repeat(37)+"abc")
})

const payments=rpc=>solanaPage({rpc,target:target(sol),fromSlot:100,includePayer:true})
test("Solana 由他人代付手续费时仅采信源账户所有者本人签名授权，兼容内部转账",async()=>{
  const {data,rpc,read}=sponsored()
  expect((await read()).entries[0]).not.toHaveProperty("payer")
  expect((await payments(rpc)).entries[0].payer).toBe(owner)
  data.tx.transaction.message.instructions=[{programId:"wrapper"}]
  data.tx.meta.innerInstructions=[{index:0,instructions:[data.ix]}]
  data.ix.parsed.type="transfer"
  data.ix.parsed.info.amount=sol.amount
  expect((await payments(rpc)).entries[0]).toMatchObject({index:1,payer:owner})
})

test("Solana 缺少源账户、授权或签名证明时保留入账，付款人留空",async()=>{
  for(const change of [
    d=>d.tx.meta.preTokenBalances.pop(),
    d=>d.tx.meta.preTokenBalances[1].owner=sponsor,
    d=>d.tx.meta.preTokenBalances[1].mint="other",
    d=>d.tx.meta.postTokenBalances[1].owner=sponsor,
    d=>d.ix.parsed.info.authority=sponsor,
    d=>delete d.ix.parsed.info.authority,
    d=>d.tx.transaction.message.accountKeys[1].signer=false,
    d=>d.tx.transaction.signatures.pop(),
    d=>d.tx.transaction.signatures[1]="invalid",
    d=>{
      d.tx.transaction.message.accountKeys[0].signer=false
      d.tx.transaction.signatures.pop()
    },
    d=>d.tx.transaction.message.accountKeys.push({pubkey:d.ix.parsed.info.source})
  ]){
    const {rpc,data}=sponsored()
    change(data)
    expect((await payments(rpc)).entries[0]).toMatchObject({payer:null,amount:sol.amount})
  }
})

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  ctx={db,now,user:{id:"ops",role:"admin"},config:{demo:true,checkout:fixedCheckout()}}
})
afterEach(()=>db.close())
const setup=(row,enabled=true)=>configureWallet(ctx,{network:row.network,address:row.id,enabled})
const order=user=>orders({...ctx,user,method:"POST",path:"/orders",
  body:{plan:"plus",network:"solana",channel:"transfer"},
  req:new Request("http://localhost",{headers:{"Idempotency-Key":user.id}})})
const offline=async()=>{throw Error("unavailable:private-endpoint")}
const monitor=options=>createCollectionMonitor(ctx,{bsc:offline,solana:offline,fromBlock:100,fromSlot:100,...options})
const deposits=()=>db.query(`SELECT w.address,d.network,d.tx,d.idx,d.payer,d.amount,d.observed
  FROM fixed_deposits d JOIN fixed_wallets w ON d.wallet_id=w.id ORDER BY w.address,d.idx`).all()
const watch=row=>db.query(`SELECT checkpoint,problem,failures FROM fixed_watch
  JOIN fixed_wallets ON wallet_id=id WHERE address=?`).get(row.id)

test("固定监听严格限定演练模式，错误配置不建监听表",()=>{
  ctx.config.demo=false
  expect(()=>monitor()).toThrow()
  ctx.config.demo=true
  ctx.config.checkout.sandbox=false
  expect(()=>monitor()).toThrow()
  expect(db.query("SELECT 1 FROM sqlite_master WHERE name='fixed_watch'").get()).toBeNull()
})

test("仅启用 BSC 时无需 Solana 依赖，后续新增的未配置链单独报错并执行回调",async()=>{
  setup(bsc)
  const calls=[]
  const job=createCollectionMonitor(ctx,{bsc:bscFixture(bsc,now).rpc,fromBlock:100,
    afterScan:network=>{calls.push(network)}})
  const single=await job.tick()
  expect(single.bsc.processed).toBe(1)
  expect(single.solana).toEqual({processed:0,fulfilled:0,deferred:0,retry:0})
  setup(sol)
  const dual=await job.tick()
  expect(dual.bsc.retry).toBe(0)
  expect(dual.solana).toMatchObject({processed:0,error:"unavailable",retry:1})
  expect(watch(sol).checkpoint).toBeNull()
  expect(calls.sort()).toEqual(["bsc","bsc","solana","solana"])
})

test("单独启用 Solana 只需要本链起点和读取源，起点无效时不能查询或推进",async()=>{
  setup(sol)
  const {rpc}=solFixture(sol,now)
  for(const fromSlot of [undefined,-1]){
    const invalid=createCollectionMonitor(ctx,{solana:rpc,fromSlot})
    expect((await invalid.tick()).solana.error).toBe("identity")
    expect(watch(sol).checkpoint).toBeNull()
  }
  const job=createCollectionMonitor(ctx,{solana:rpc,fromSlot:100})
  const result=await job.tick()
  expect(result.solana).toMatchObject({processed:1,retry:0})
  expect(result.bsc).toEqual({processed:0,fulfilled:0,deferred:0,retry:0})
})

test("无订单也按链与事件登记，每链写完再回调，重复日志及重启重放不增记",async()=>{
  setup(bsc)
  setup(sol)
  const a=bscFixture(bsc,now)
  const b=sponsored()
  a.data.log.transactionHash=word(0xabcd).toUpperCase()
  const second={...a.data.log,logIndex:"0x3"}
  a.data.logs.push(second,second)
  a.data.receipt.transactionHash=word(0xabcd)
  a.data.receipt.logs=[a.data.log,second]
  const calls=[]
  const options={bsc:a.rpc,solana:b.rpc,afterScan(network){
    calls.push([network,deposits().filter(row=>row.network===network).length])
    return {fulfilled:1,deferred:2}
  }}
  const job=monitor(options)
  const result=await job.tick()
  expect(result.bsc).toEqual({processed:2,fulfilled:1,deferred:2,retry:0})
  expect(result.solana.processed).toBe(1)
  expect(calls.sort()).toEqual([["bsc",2],["solana",1]])
  expect(deposits()).toEqual([
    ...[2,3].map(idx=>({address:bsc.id,network:"bsc",tx:word(0xabcd),idx,
      payer:"0x"+"0".repeat(38)+"2a",amount:bsc.amount,observed:now+3000})),
    {address:sol.id,network:"solana",tx:sig(1),idx:0,payer:owner,amount:sol.amount,observed:now+5000}
  ])
  for(const table of ["orders","payments","fixed_matches","entitlements"])
    expect(db.query("SELECT count(*) n FROM "+table).get().n).toBe(0)
  await job.stop()
  const image=db.serialize()
  db.close()
  ctx.db=db=new Database(image,{strict:true})
  expect(JSON.parse(watch(bsc).checkpoint).height).toBe(100)
  expect(JSON.parse(watch(sol).checkpoint).signature).toBe(sig(1))
  const restarted=monitor(options)
  expect((await restarted.tick()).solana.processed).toBe(0)
  db.run("UPDATE fixed_watch SET checkpoint=NULL")
  expect((await restarted.tick()).bsc.processed).toBe(0)
  expect(deposits()).toHaveLength(3)
  expect(calls).toHaveLength(6)
})

test("换址并暂停后同一目标的多单仍只扫一次，旧目标失败不阻塞新目标",async()=>{
  setup(sol)
  for(const id of ["u1","u2"])order({id,role:"user"})
  const current={...sol,id:"DEMO-SOLANA-B"}
  const old=solFixture(sol,now)
  const next=solFixture(current,now)
  next.data.tx.transaction.signatures[0]=next.data.lines[0].signature=sig(3)
  const calls=[]
  let failed=true
  const job=monitor({solana(method,params){
    if(method==="getSignaturesForAddress"){
      calls.push(params[0])
      if(params[0]===target(sol))return failed?offline():old.rpc(method,params)
    }
    if(method==="getTransaction"&&params[0]===sig(1))return old.data.tx
    return next.rpc(method,params)
  },afterScan:()=>{}})
  setup(current)
  setup(current,false)
  expect((await job.tick()).solana).toMatchObject({processed:1,retry:1,error:"unavailable"})
  expect(calls.sort()).toEqual([target(sol),target(current)].sort())
  expect(watch(sol)).toMatchObject({checkpoint:null,problem:"unavailable",failures:1})
  expect(deposits()[0]).toMatchObject({address:current.id,payer:null})
  failed=false
  expect((await job.tick()).solana).toMatchObject({processed:1,retry:0})
  expect(watch(sol).problem).toBeNull()
  expect(deposits().map(d=>d.address)).toEqual([sol.id,current.id])
  expect(db.query("SELECT count(*) n FROM orders WHERE status='pending'").get().n).toBe(2)
  expect(db.query("SELECT count(*) n FROM fixed_matches").get().n).toBe(0)
})

test("自定义回调覆盖默认结算，默认回调按每轮当前时间处理空轮和节点失败时的补发",async()=>{
  setup(sol)
  ctx.config.origin="http://localhost"
  const user={id:"u2",role:"user"}
  const row=order(user)
  const {rpc}=sponsored()
  const job=monitor({solana:rpc})
  expect((await job.tick()).solana).toMatchObject({processed:1,fulfilled:0})
  const customer={...ctx,user,now:now+10000}
  const token=payerChallenge(customer,row.id,db.query("SELECT id FROM fixed_deposits").get().id)
  provePayment(customer,token.id,signer.sign(token.message))
  await monitor({solana:rpc,afterScan:()=>{}}).tick()
  expect(db.query("SELECT status FROM orders").get().status).toBe("pending")
  ctx.config.features={quota:false}
  expect((await job.tick()).solana).toMatchObject({processed:0,deferred:1})
  expect(db.query("SELECT status FROM orders").get().status).toBe("paid")
  ctx.config.features.quota=true
  const before=Date.now()
  expect((await monitor().tick()).solana).toMatchObject({retry:1,fulfilled:1})
  expect(db.query("SELECT applied FROM orders WHERE status='active'").get().applied).toBeGreaterThanOrEqual(before)
  expect(ctx.now).toBe(now)
  expect((await job.tick()).solana.fulfilled).toBe(0)
})

test("空轮、未终局、节点故障均回调，错误隔离且只保存分类，恢复后再推进",async()=>{
  const a=bscFixture(bsc,now)
  const b=solFixture(sol,now)
  const calls=[]
  const job=monitor({bsc:a.rpc,solana:b.rpc,afterScan(network){
    calls.push(network)
    return {fulfilled:0,deferred:1}
  }})
  expect((await job.tick()).bsc.deferred).toBe(1)
  setup(bsc)
  setup(sol)
  a.data.chain="0x1"
  b.data.lines[0].confirmationStatus="confirmed"
  const rejected=await job.tick()
  expect(rejected.bsc).toMatchObject({error:"identity",deferred:1,retry:1})
  expect(rejected.solana).toMatchObject({error:"evidence",deferred:1,retry:1})
  expect(watch(sol).checkpoint).toBeNull()
  a.data.chain="0x38"
  b.data.lines[0].confirmationStatus="finalized"
  const receipt=a.data.receipt
  a.data.receipt=null
  const partial=await job.tick()
  expect(partial.bsc).toMatchObject({retry:2,error:"evidence"})
  expect(watch(bsc).checkpoint).toBeNull()
  expect(partial.solana.processed).toBe(1)
  a.data.receipt=receipt
  expect((await job.tick()).bsc).toMatchObject({retry:0,processed:1})
  expect(calls.filter(n=>n==="bsc")).toHaveLength(4)
  expect(calls.filter(n=>n==="solana")).toHaveLength(4)
  expect(deposits()).toHaveLength(2)
})

test("入账和断点原子提交，写失败整页回滚，补发回调失败不撤销入账",async()=>{
  setup(bsc)
  const observed=[]
  const job=monitor({bsc:bscFixture(bsc,now).rpc,afterScan(network){
    if(network!=="bsc")return
    observed.push(deposits().length)
    if(observed.length===2)throw Error("private-endpoint")
    return {fulfilled:1,deferred:0}
  }})
  db.run(`CREATE TRIGGER offline_failure BEFORE UPDATE OF checkpoint ON fixed_watch
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
  expect((await job.tick()).bsc.retry).toBe(1)
  expect(watch(bsc).checkpoint).toBeNull()
  expect(deposits()).toHaveLength(0)
  db.run("DROP TRIGGER offline_failure")
  const result=await job.tick()
  expect(result.bsc).toMatchObject({processed:1,error:"unavailable"})
  expect(JSON.stringify(result)).not.toContain("private-endpoint")
  expect(JSON.parse(watch(bsc).checkpoint).height).toBe(100)
  expect((await job.tick()).bsc).toMatchObject({processed:0,fulfilled:1,retry:0})
  expect(observed).toEqual([0,1,1])
})

test("断点表写入失败时仍执行当轮回调，另一条链独立提交",async()=>{
  setup(bsc)
  setup(sol)
  const calls=[]
  const job=monitor({bsc:bscFixture(bsc,now).rpc,solana:solFixture(sol,now).rpc,
    afterScan:network=>{calls.push(network)}})
  db.run(`CREATE TRIGGER offline_watch BEFORE INSERT ON fixed_watch
    WHEN NEW.wallet_id IN (SELECT id FROM fixed_wallets WHERE network='bsc')
    BEGIN SELECT RAISE(ABORT,'private-endpoint'); END`)
  const result=await job.tick()
  expect(result.bsc).toMatchObject({processed:0,error:"unavailable",retry:1})
  expect(result.solana.processed).toBe(1)
  expect(calls.sort()).toEqual(["bsc","solana"])
  db.run("DROP TRIGGER offline_watch")
  expect((await job.tick()).bsc.processed).toBe(1)
})

test("SPL 混合入账仅留一条无订单异常记录，重放不重复建复核",async()=>{
  setup(sol)
  const {data,rpc}=sponsored()
  data.tx.transaction.message.instructions.push(data.ix)
  const job=monitor({solana:rpc})
  expect((await job.tick()).solana.processed).toBe(0)
  expect(JSON.parse(watch(sol).checkpoint).signature).toBe(sig(1))
  db.run("UPDATE fixed_watch SET checkpoint=NULL")
  await job.tick()
  expect(deposits()).toHaveLength(0)
  expect(db.query("SELECT order_id,reason FROM payment_reviews").all())
    .toEqual([{order_id:null,reason:"SPL 转账归属不唯一"}])
})

test("同笔 SPL 顶层与内部转账按指令独立入账和识别付款人，旧单仍转复核",async()=>{
  setup(sol)
  const {data,rpc,read}=sponsored()
  const tx=data.tx
  const source="E".repeat(44)
  tx.transaction.message.accountKeys.push({pubkey:source})
  const extra=structuredClone(data.ix)
  extra.parsed={type:"transfer",info:{source,destination:target(sol),authority:sponsor,amount:"71"}}
  tx.transaction.message.instructions.push({programId:"wrapper"})
  tx.meta.innerInstructions=[{index:1,instructions:[extra]}]
  for(const [items,amount] of [[tx.meta.preTokenBalances,"71"],[tx.meta.postTokenBalances,"0"]])
    items.push({...items[0],accountIndex:4,owner:sponsor,uiTokenAmount:{decimals:6,amount}})
  tx.meta.postTokenBalances[0].uiTokenAmount.amount="9900111"
  const legacy=await read()
  expect(legacy.entries).toEqual([])
  expect(legacy.issues).toHaveLength(1)
  const job=monitor({solana:rpc})
  expect((await job.tick()).solana).toMatchObject({processed:2,retry:0})
  expect(deposits().map(d=>[d.tx,d.idx,d.amount,d.payer])).toEqual([
    [sig(1),0,sol.amount,owner],[sig(1),65537,"71",sponsor]
  ])
  expect(db.query("SELECT count(*) n FROM payment_reviews").get().n).toBe(0)
  db.run("UPDATE fixed_watch SET checkpoint=NULL")
  expect((await job.tick()).solana.processed).toBe(0)
  expect(deposits()).toHaveLength(2)
})

test("SPL 同笔两条转账只要一条资产错误，整笔不入账",async()=>{
  setup(sol)
  const {data,rpc}=sponsored()
  const extra=structuredClone(data.ix)
  extra.parsed.info.mint="other"
  data.tx.transaction.message.instructions.push(extra)
  data.tx.meta.postTokenBalances[0].uiTokenAmount.amount="19800040"
  await monitor({solana:rpc}).tick()
  expect(deposits()).toHaveLength(0)
  expect(db.query("SELECT count(*) n FROM payment_reviews").get().n).toBe(1)
})

test("签名成功但详情失败时保留原断点，修复后从原位置恢复",async()=>{
  setup(sol)
  const {data,rpc,read}=sponsored()
  const job=monitor({solana:rpc})
  await job.tick()
  const saved=watch(sol).checkpoint
  data.lines.unshift({...data.lines[0],slot:103,signature:sig(3)})
  data.tx.slot=103
  data.tx.transaction.signatures[0]=sig(3)
  data.tx.meta.err={InstructionError:1}
  expect((await job.tick()).solana).toMatchObject({error:"evidence",retry:1,processed:0})
  expect(watch(sol).checkpoint).toBe(saved)
  expect((await read(JSON.parse(saved))).checkpoint).toEqual(JSON.parse(saved))
  data.tx.meta.err=null
  expect((await job.tick()).solana).toMatchObject({processed:1,retry:0})
  expect(deposits()).toHaveLength(2)
  expect(JSON.parse(watch(sol).checkpoint).signature).toBe(sig(3))
})

test("Solana 超过八页积压，必须找到旧断点并从最早签名追到最新，缺锚时不跳过",async()=>{
  setup(sol)
  const {data,rpc}=solFixture(sol,now)
  const base=data.lines[0]
  const job=monitor({solana(method,args){
    if(method!=="getTransaction")return rpc(method,args)
    const tx=structuredClone(data.tx)
    tx.slot=data.lines.find(item=>item.signature===args[0]).slot
    tx.transaction.signatures[0]=args[0]
    return tx
  }})
  await job.tick()
  const saved=watch(sol).checkpoint
  data.lines=Array.from({length:425},(_,i)=>({...base,slot:527-i,
    signature:"B".repeat(84)+String(i).padStart(3,"0").replaceAll("0","A")}))
  expect((await job.tick()).solana.error).toBe("evidence")
  expect(watch(sol).checkpoint).toBe(saved)
  data.lines.push(base)
  for(let i=0;i<9;i++){
    const result=await job.tick()
    expect(result.solana.retry).toBe(0)
    expect(JSON.parse(watch(sol).checkpoint).slot).toBe(Math.min(527,152+i*50))
  }
  expect((await job.tick()).solana.processed).toBe(0)
  expect(deposits()).toHaveLength(426)
})

test("BSC 单块 73 条合格日志全部登记，旧读单按页续读且不漏尾部",async()=>{
  setup(bsc)
  const {data,rpc,read}=bscFixture(bsc,now)
  data.logs=Array.from({length:73},(_,i)=>({...data.log,logIndex:hex(72-i)}))
  data.receipt.logs=structuredClone(data.logs)
  const job=monitor({bsc:rpc})
  expect((await job.tick()).bsc).toMatchObject({processed:73,retry:0})
  expect(deposits().map(d=>d.idx)).toEqual(Array.from({length:73},(_,i)=>i))
  expect((await job.tick()).bsc.processed).toBe(0)
  const first=await read()
  expect(first.entries).toHaveLength(50)
  const next=await read(first.checkpoint)
  expect(next.entries).toHaveLength(23)
  expect(next.entries[0].index).toBe(50)
  expect((await read(next.checkpoint)).entries).toEqual([])
})

test("BSC 重放变更金额、付款人或时间时整页回滚，凭证恢复后才推进",async()=>{
  setup(bsc)
  const {data,rpc}=bscFixture(bsc,now)
  const job=monitor({bsc:rpc})
  await job.tick()
  const snapshot=deposits()
  const stamp=data.block.timestamp
  const earlier={...data.log,logIndex:"0x1"}
  db.run("UPDATE fixed_watch SET checkpoint=NULL")
  for(const patch of [{data:word(1)},{topics:[data.log.topics[0],word(43),data.log.topics[2]]},{}]){
    data.block.timestamp=Object.keys(patch).length?stamp:hex(now/1000+8)
    data.logs=[earlier,{...data.log,...patch}]
    data.receipt.logs=structuredClone(data.logs)
    expect((await job.tick()).bsc).toMatchObject({processed:0,error:"evidence"})
    expect(watch(bsc).checkpoint).toBeNull()
    expect(deposits()).toEqual(snapshot)
  }
  data.block.timestamp=stamp
  expect((await job.tick()).bsc).toMatchObject({processed:1,retry:0})
  expect(deposits()).toHaveLength(2)
})

test("Solana 未知付款人换源账户或同一事件改投另一目标均不能视作重放",async()=>{
  setup(sol)
  const {data,rpc}=solFixture(sol,now)
  const job=monitor({solana:rpc})
  await job.tick()
  db.run("UPDATE fixed_watch SET checkpoint=NULL")
  const previous=deposits()
  data.tx.transaction.message.accountKeys[0].pubkey=data.ix.parsed.info.source="E".repeat(44)
  expect((await job.tick()).solana.error).toBe("evidence")
  expect(watch(sol).checkpoint).toBeNull()
  const next={...sol,id:"DEMO-SOLANA-B"}
  setup(next)
  const other=solFixture(next,now)
  const both=monitor({solana:(method,args)=>method==="getSignaturesForAddress"&&args[0]===target(sol)?[]:other.rpc(method,args)})
  expect((await both.tick()).solana.error).toBe("evidence")
  expect(watch(next).checkpoint).toBeNull()
  expect(deposits()).toEqual(previous)
})

test("空区间保存高度，重复 tick 返回 busy，已终局块发生变化时保留原断点",async()=>{
  setup(bsc)
  const {data,rpc}=bscFixture(bsc,now)
  data.logs=[]
  const ranges=[]
  const job=monitor({bsc(method,params){
    if(method==="eth_getLogs")ranges.push(params[0].fromBlock)
    if(method==="eth_getBlockByNumber"&&params[0]==="0x65")return data.head
    return rpc(method,params)
  }})
  const pending=job.tick()
  expect((await job.tick()).bsc.busy).toBe(true)
  await pending
  expect(JSON.parse(watch(bsc).checkpoint).height).toBe(100)
  data.head={...data.block,number:"0x65",hash:word(201)}
  await job.tick()
  expect(ranges).toEqual(["0x64","0x65"])
  data.head.hash=word(202)
  expect((await job.tick()).bsc.error).toBe("evidence")
  expect(JSON.parse(watch(bsc).checkpoint).hash).toBe(word(201))
})

test("定时失败后可恢复，停机等待正在进行的扫描且不再调度",async()=>{
  setup(bsc)
  const {rpc}=bscFixture(bsc,now)
  const gate=Promise.withResolvers()
  const started=Promise.withResolvers()
  let calls=0
  const job=monitor({async bsc(method,params){
    if(method==="eth_chainId"){
      calls++
      if(calls===1)return offline()
      started.resolve()
      await gate.promise
    }
    return rpc(method,params)
  }})
  expect(()=>job.start(0)).toThrow()
  job.start(10)
  job.start(10)
  await started.promise
  const stopped=job.stop()
  gate.resolve()
  await stopped
  expect(deposits()).toHaveLength(1)
  await Bun.sleep(40)
  expect(calls).toBe(2)
})

test.each(["bsc","solana","block","paid","head","anchor"])("签名后发现终局冲突，阻断认款与履约直到证据恢复 %s",async mode=>{
  const network=["solana","anchor"].includes(mode)?"solana":"bsc"
  const account=network==="bsc"?testPayer("bsc"):signer
  const target=network==="bsc"?{...bsc,amount:"9900000000000000000"}:sol
  setup(target)
  ctx.config.origin="http://localhost"
  const user={id:"u2",role:"user"}
  const row=orders({...ctx,user,method:"POST",path:"/orders",body:{plan:"plus",network,channel:"transfer"},
    req:new Request(ctx.config.origin,{headers:{"Idempotency-Key":"finality"}})})
  const customer={...ctx,now:now+10000,user}
  const fixture=network==="bsc"?bscFixture(target,now):sponsored()
  const change=payer=>{
    if(network==="bsc"){
      fixture.data.log.topics[1]=word(payer)
      fixture.data.receipt.logs[0].topics[1]=word(payer)
      return
    }
    fixture.data.tx.transaction.message.accountKeys[1].pubkey=payer
    fixture.data.ix.parsed.info.authority=payer
    fixture.data.tx.meta.preTokenBalances[1].owner=payer
    fixture.data.tx.meta.postTokenBalances[1].owner=payer
  }
  change(account.address)
  const job=monitor({[network]:fixture.rpc})
  expect((await job.tick())[network].processed).toBe(1)
  const nonce=payerChallenge(customer,row.id,db.query("SELECT id FROM fixed_deposits").get().id)
  provePayment(customer,nonce.id,account.sign(nonce.message))
  if(mode==="paid"){
    ctx.config.features={quota:false}
    expect((await job.tick()).bsc.deferred).toBe(1)
    ctx.config.features.quota=true
  }
  if(mode==="block")fixture.data.block.hash=word(99999)
  if(mode==="head")fixture.data.head.hash=word(99999)
  if(mode==="anchor")fixture.data.lines[0].err={InstructionError:[1,"InvalidArgument"]}
  if(["bsc","solana","paid"].includes(mode)){
    db.run("UPDATE fixed_watch SET checkpoint=NULL")
    change(testPayer(network).address)
  }
  const result=(await job.tick())[network]
  expect(result.error).toBe("evidence")
  expect(result.fulfilled).toBe(0)
  expect(settleFixed({...ctx,now:Date.now()},network).fulfilled).toBe(0)
  expect(()=>fulfill({...ctx,now:Date.now()},row.id)).toThrow()
  expect((await monitor().tick())[network].fulfilled).toBe(0)
  expect(db.query("SELECT count(*) n FROM entitlements").get().n).toBe(0)
  if(mode==="block")fixture.data.block.hash=word(200)
  if(mode==="head")fixture.data.head.hash=word(200)
  if(mode==="anchor")fixture.data.lines[0].err=null
  change(account.address)
  expect((await job.tick())[network].fulfilled).toBe(1)
  expect((await job.tick())[network].fulfilled).toBe(0)
  await job.stop()
})
