import {afterEach,beforeEach,expect,test} from "bun:test"
import {openDb} from "./db.js"
import {orders} from "./orders.js"
import {fixedCheckout,configureWallet,fixedInstructions} from "./fixed-wallet.js"
import {recordWithdrawal,matchFixed} from "./fixed-match.js"
import {confirmReview,reviewQueue} from "./fixed-review.js"

let db,ctx,one
const tx="0x"+"a".repeat(56)+"89abcdef"
const now=1800000000000
beforeEach(()=>{
  db=openDb()
  db.exec(`INSERT INTO users(id,name,role) VALUES('ops','甲','admin'),('fin','乙','admin'),
    ('support','丙','admin'),('buyer','丁','user'),('other','戊','user');
    INSERT INTO admin_roles VALUES('ops','full'),('fin','billing'),('support','review')`)
  ctx={db,now:now-5000,user:{id:"ops",role:"admin"},config:{demo:true,checkout:fixedCheckout()}}
  configureWallet(ctx,{network:"bsc",address:"DEMO-BSC-A",enabled:true})
  one=order("buyer")
  ctx.now=now
  deposit("d1",3)
})
afterEach(()=>db.close())

function order(id,network="bsc",plan="plus"){
  return orders({...ctx,now:now-5000,user:{id,role:"user"},method:"POST",path:"/orders",
    body:{plan,channel:"transfer",network},req:new Request("http://localhost",{headers:{"Idempotency-Key":network}})})
}
function deposit(id,index,row=one){
  db.query(`INSERT INTO fixed_deposits SELECT ?,?,json_extract(quote,'$.walletId'),?,?,?,?,'demo-payer',?
    FROM orders WHERE id=?`).run(id,row.network,row.network==="bsc"?tx:"A".repeat(85)+"B2",index,row.amount,now-1000,now,row.id)
}
function evidence(id="e1",deposit="d1",row=one,kind="withdrawal"){
  db.query("INSERT INTO fixed_evidence VALUES(?,?,?,?,?)").run(id,deposit,row.id,kind,now)
}
const second=()=>({...ctx,user:{id:"fin",role:"admin"}})
const vote=(context=ctx,key="e1")=>confirmReview(context,key,matchFixed)
const reviewLog=()=>db.query("SELECT actor,action,target FROM audit WHERE action LIKE 'fixed.review.%' ORDER BY id").all()

test("两张同额单与同一交易不同序号独立待核，哈希、截图和手输订单都不能认领",()=>{
  const two=order("other")
  deposit("d2",4)
  const query=fixedInstructions({...ctx,user:{id:"other",role:"user"},method:"POST",body:{tx}},two.id)
  expect(query.located).toBe(true)
  const queue=reviewQueue(ctx)
  expect(queue).toHaveLength(2)
  expect(queue.find(row=>row.id==="d1")).toEqual({id:"d1",network:"bsc",amountDisplay:"9.9 USDT",
    observed:now-1000,reference:"…89abcdef#3",version:1,state:"unmatched",evidenceId:null,
    orderId:null,firstBy:null,canVote:false})
  expect(queue[0].reference).not.toBe(queue[1].reference)
  const target=db.query("SELECT target FROM fixed_wallets").get().target
  for(const value of [tx,"demo-payer",target,"DEMO-BSC-A"])expect(JSON.stringify(queue)).not.toContain(value)
  for(const key of [tx,one.id,"d1","screenshot",null,{orderId:two.id}])expect(()=>vote(ctx,key)).toThrow()
  evidence()
  for(const extra of [{tx},{orderId:two.id},{screenshot:"file"},{evidenceId:"another"}])
    expect(()=>vote({...ctx,body:{evidenceId:"e1",...extra}})).toThrow()
  expect(reviewLog()).toEqual([])
})

test("历史地址允许核对，首票不记款、本人不可复投，第二人只记 paid 并保留双方审计",()=>{
  configureWallet(ctx,{network:"bsc",address:"DEMO-BSC-B",enabled:true})
  evidence()
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"ready",orderId:one.id,evidenceId:"e1",canVote:true,version:1})
  expect(vote({...ctx,body:{evidenceId:"e1",expectedStage:"ready"}})).toEqual({state:"first"})
  expect(db.query("SELECT status FROM orders").get().status).toBe("pending")
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"first",firstBy:"ops",canVote:false})
  expect(()=>vote()).toThrow()
  expect(reviewQueue(second())[0].canVote).toBe(true)
  expect(db.transaction(()=>vote(second())).immediate()).toEqual({state:"matched"})
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"matched",orderId:one.id,canVote:false})
  expect(()=>vote(second())).toThrow()
  expect(db.query("SELECT status,applied FROM orders").get()).toEqual({status:"paid",applied:null})
  expect(db.query("SELECT * FROM entitlements").all()).toEqual([])
  expect(reviewLog()).toEqual([
    {actor:"ops",action:"fixed.review.first",target:"e1"},
    {actor:"fin",action:"fixed.review.matched",target:"e1"}
  ])
})

test("仅内存演练模式和库内有效的完整或财务管理员可以读取和审签",()=>{
  evidence()
  for(const config of [{...ctx.config,demo:false},...[{fixed:false},{sandbox:false},{replay:true}]
    .map(change=>({demo:true,checkout:{...ctx.config.checkout,...change}}))]){
    expect(reviewQueue({...ctx,config})).toEqual([])
    expect(()=>vote({...ctx,config})).toThrow()
  }
  db.run("INSERT INTO admin_roles VALUES('buyer','billing')")
  db.run("UPDATE users SET disabled=1 WHERE id='fin'")
  for(const id of ["fin","support","buyer","unknown"]){
    const fake={...ctx,user:{id,role:"admin",permission:"full"}}
    expect(()=>reviewQueue(fake)).toThrow()
    expect(()=>vote(fake)).toThrow()
  }
  expect(reviewLog()).toEqual([])
})

test("钱包验证不能用于手工确认，同一入账有两种证据时仍须拦截",()=>{
  evidence("wallet","d1",one,"wallet")
  expect(()=>vote(ctx,"wallet")).toThrow()
  evidence()
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"conflict",canVote:false,evidenceId:null,orderId:null})
  expect(()=>vote()).toThrow()
  expect(reviewLog()).toEqual([])
})

test("首票后出现第二张同价订单的证据，不按提交先后匹配",()=>{
  evidence()
  vote()
  evidence("e2","d1",order("other"))
  expect(reviewQueue(second())[0]).toMatchObject({state:"conflict",canVote:false})
  for(const key of ["e1","e2"])expect(()=>vote(second(),key)).toThrow()
  expect(reviewLog()).toHaveLength(1)
})

test("两笔不同入账声称对应同一订单，两条都不可投票",()=>{
  evidence()
  deposit("d2",4)
  evidence("e2","d2")
  expect(reviewQueue(ctx).map(row=>row.state)).toEqual(["conflict","conflict"])
  for(const key of ["e1","e2"])expect(()=>vote(ctx,key)).toThrow()
})

test("两次投票之间替换凭证及受益订单不能复用首票",()=>{
  evidence()
  vote()
  db.query("UPDATE fixed_evidence SET id='replacement',order_id=?").run(order("other").id)
  expect(reviewQueue(second())[0]).toMatchObject({state:"conflict",canVote:false})
  expect(()=>vote(second(),"replacement")).toThrow()
  expect(reviewLog()).toHaveLength(1)
})

test.each([
  ["首审权限撤回","UPDATE admin_roles SET permission='review' WHERE user_id='ops'"],
  ["首审账号停用","UPDATE users SET disabled=1 WHERE id='ops'"],
  ["撤销证据","DELETE FROM fixed_evidence"],
  ["证据时间改变","UPDATE fixed_evidence SET created=created-1"],
  ["入账事件变化","UPDATE fixed_deposits SET idx=idx+1"],
  ["账户与快照同时变更","UPDATE orders SET user_id='other',quote=json_set(quote,'$.user','other')"],
  ["订单窗口延长","UPDATE orders SET deadline=deadline+1"],
  ["受益订单已入账","UPDATE orders SET status='paid',paid=created"]
])("二审重新查库，%s 时禁止记款",(_,change)=>{
  evidence()
  vote()
  db.run(change)
  expect(reviewQueue(second())[0]).toMatchObject({state:"conflict",canVote:false})
  expect(()=>vote(second())).toThrow()
  expect(reviewLog()).toHaveLength(1)
  expect(db.query("SELECT * FROM fixed_matches").all()).toEqual([])
})

test.each([
  ["早付","UPDATE fixed_deposits SET observed=(SELECT created-1 FROM orders)"],
  ["迟付","UPDATE fixed_deposits SET observed=(SELECT deadline FROM orders)"],
  ["错链","UPDATE fixed_deposits SET network='solana'"],
  ["少一个最小单位","UPDATE fixed_deposits SET amount='9899999999999999999'"],
  ["多一个最小单位","UPDATE fixed_deposits SET amount='9900000000000000001'"],
  ["非指定资产","UPDATE orders SET quote=json_set(quote,'$.asset','other')"],
  ["错误目标","UPDATE orders SET quote=json_set(quote,'$.receiver','different')"],
  ["版本不符","UPDATE orders SET quote=json_set(quote,'$.walletId','other')"]
])("首审拒绝%s",(_,change)=>{
  evidence()
  db.run(change)
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"conflict",canVote:false})
  expect(()=>vote()).toThrow()
  expect(reviewLog()).toEqual([])
})

test.each(["初审","二审"])("按时入账在订单截止后%s仍能记款，时间以最终区块为准",stage=>{
  const late=one.deadline+86400000
  if(stage==="初审")ctx.now=late
  const key=recordWithdrawal(ctx,"d1",one.id,{verify:e=>e.tx===tx&&e.index===3&&e.order===one.id})
  expect(vote(ctx,key)).toEqual({state:"first"})
  ctx.now=late+1000
  expect(reviewQueue(second())[0]).toMatchObject({state:"first",canVote:true})
  expect(vote(second(),key)).toEqual({state:"matched"})
  expect(db.query("SELECT status,paid FROM orders").get()).toEqual({status:"paid",paid:now-1000})
  expect(db.query("SELECT outcome FROM payments").all()).toEqual([{outcome:"paid"}])
})

test("实际区块时间达到或晚于截止时间，即使稍后提供证据也不能认款",()=>{
  ctx.now=one.deadline+3600000
  evidence()
  db.query("UPDATE fixed_evidence SET created=?").run(ctx.now)
  for(const at of [one.deadline,one.deadline+1000]){
    db.query("UPDATE fixed_deposits SET observed=?,created=?").run(at,at)
    expect(reviewQueue(ctx)[0]).toMatchObject({state:"conflict",canVote:false})
    expect(()=>vote()).toThrow()
  }
  expect(reviewLog()).toEqual([])
})

test("二审前入账已被自动关联，不得再认款",()=>{
  evidence()
  vote()
  db.query("INSERT INTO fixed_matches VALUES('d1',?,'wallet',?)").run(one.id,now)
  expect(reviewQueue(second())[0]).toMatchObject({state:"matched",canVote:false})
  expect(()=>vote(second())).toThrow()
  expect(reviewLog()).toHaveLength(1)
})

test("财务列表最多返回 200 条，优先展示有依据的待核，再按到账时间列出未匹配流水",()=>{
  evidence()
  db.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<205)
    INSERT INTO fixed_deposits SELECT 'next-'||n,network,wallet_id,tx,n+10,amount,observed+n,payer,created
    FROM fixed_deposits,seq WHERE id='d1'`)
  db.query("INSERT INTO fixed_matches VALUES('next-205',?,'wallet',?)").run(order("other").id,now)
  const queue=reviewQueue(ctx)
  expect(queue).toHaveLength(200)
  expect(queue[0]).toMatchObject({id:"d1",state:"ready"})
  expect(queue[1].id).toBe("next-204")
  expect(queue.at(-1).id).toBe("next-6")
})

test("Solana 以六位精度显示，记款失败时二审和入账一起回滚，允许重试",()=>{
  configureWallet({...ctx,now:now-5000},{network:"solana",address:"DEMO-SOLANA-A",enabled:true})
  const row=order("other","solana","vip")
  deposit("sol",1,row)
  evidence("e2","sol",row)
  expect(reviewQueue(ctx).find(d=>d.id==="sol")).toMatchObject({amountDisplay:"19.9 USDT",canVote:true})
  vote(second(),"e2")
  expect(()=>confirmReview(ctx,"e2",(...args)=>{
    matchFixed(...args)
    throw Error("模拟记款故障")
  })).toThrow("模拟记款故障")
  expect(reviewLog()).toHaveLength(1)
  expect(db.query("SELECT * FROM fixed_matches").all()).toEqual([])
  expect(db.query("SELECT * FROM payments").all()).toEqual([])
  expect(reviewQueue(ctx).find(d=>d.id==="sol")).toMatchObject({state:"first",firstBy:"fin",canVote:true})
  expect(vote(ctx,"e2")).toEqual({state:"matched"})
})

test.each([["少付",-1,-2000],["多付",1,-2000],["迟付",0,2000],["跨截止秒",0,-100]])("独立记录证明%s时转异常，哈希不能制造归属或复核意见",(reason,delta,offset)=>{
  ctx.now=one.deadline+10000
  const amount=String(BigInt(one.amount)+BigInt(delta))
  db.run("UPDATE fixed_deposits SET observed=?,amount=?",[one.deadline+offset,amount])
  const buyer={...ctx,user:{id:"buyer",role:"user"}}
  const info=fixedInstructions({...buyer,method:"POST",body:{tx}},one.id)
  expect(info).toMatchObject({located:true,discrepancy:reason,pendingReview:false,address:null})
  expect(reviewQueue(ctx)[0].state).toBe("unmatched")
  expect(db.query("SELECT count(*) n FROM payment_reviews").get().n).toBe(0)
  const source={verify:item=>item.tx===tx&&item.index===3&&item.amount===amount&&item.expectedAmount===one.amount}
  const key=recordWithdrawal(ctx,"d1",one.id,source)
  expect(recordWithdrawal(ctx,"d1",one.id,source)).toBe(key)
  expect(reviewQueue(ctx)[0]).toMatchObject({state:"exception",reason,canVote:false})
  expect(fixedInstructions({...buyer,method:"GET"},one.id)).toMatchObject({pendingReview:true,discrepancy:reason})
  expect(()=>vote(ctx,key)).toThrow()
  expect(db.query("SELECT count(*) n FROM payment_reviews").get().n).toBe(1)
  expect(db.query("SELECT status FROM orders").get().status).toBe("pending")
  expect(db.query("SELECT count(*) n FROM payments").get().n).toBe(0)
})

test("链上冲突期间暂停新订单、旧单支付引导及二审，不影响另一条链",()=>{
  evidence()
  vote()
  db.run("INSERT INTO fixed_holds SELECT wallet_id,network,tx,idx,observed FROM fixed_deposits")
  const buyer={...ctx,user:{id:"buyer",role:"user"},method:"GET"}
  expect(fixedInstructions(buyer,one.id)).toMatchObject({networkBlocked:true,address:null})
  expect(()=>order("other")).toThrow()
  expect(reviewQueue(second())[0]).toMatchObject({state:"exception",canVote:false})
  expect(()=>vote(second())).toThrow()
  configureWallet(ctx,{network:"solana",address:"DEMO-SOLANA-A",enabled:true})
  expect(order("other","solana").network).toBe("solana")
  expect(db.query("SELECT count(*) n FROM payments").get().n).toBe(0)
})
