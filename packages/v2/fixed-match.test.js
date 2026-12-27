import {beforeEach,afterEach,test,expect} from "bun:test"
import {Database} from "bun:sqlite"
import {openDb,seed} from "./db.js"
import {orders,finance,receive} from "./orders.js"
import {fixedCheckout,configureWallet,fixedInstructions} from "./fixed-wallet.js"
import {payerChallenge,provePayment,settleFixed,recordWithdrawal,matchFixed} from "./fixed-match.js"
import {testPayer} from "./payer-fixture.js"
import {word,sig} from "./collection-fixtures.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  const fixed=fixedCheckout()
  ctx={db,now:Math.floor(Date.now()/1000)*1000,config:{origin:"http://localhost",demo:true,checkout:fixed}}
  for(const network of ["bsc","solana"])configureWallet({...ctx,user:{id:"ops",role:"admin"}},
    {network,address:"DEMO-"+network.toUpperCase()+"-A",enabled:true})
})
afterEach(()=>db.close())
const who=id=>({...ctx,user:db.query("SELECT * FROM users WHERE id=?").get(id)})
const order=(id,network="bsc",key="same")=>orders({...who(id),now:ctx.now-20000,method:"POST",path:"/orders",
  req:new Request("http://localhost",{headers:{"Idempotency-Key":key}}),body:{network,plan:"plus",channel:"transfer"}})
const status=row=>db.query("SELECT status FROM orders WHERE id=?").get(row.id).status
const alice=testPayer("bsc")
const bob=testPayer("bsc")
const payerA=alice.address
const payerB=bob.address
function deposit(id,n,payer,network="bsc",offset=-10000){
  const wallet=db.query("SELECT * FROM fixed_wallets WHERE network=?").get(network)
  db.query("INSERT INTO fixed_deposits VALUES(?,?,?,?,?,?,?,?,?)").run(id,network,wallet.id,
    network==="bsc"?word(n):sig(n),1,network==="bsc"?"9900000000000000000":"9900000",ctx.now+offset,payer,ctx.now)
}
function attest(uid,row,d){
  const customer=who(uid)
  const token=payerChallenge(customer,row.id,d)
  const wallet=JSON.parse(token.message).payer===payerA?alice:bob
  return provePayment(customer,token.id,wallet.sign(token.message))
}
test("两个同价账号只有一个付款，哈希抢认无效，绑定具体交易后仅发给已验证账号",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("d1",1,payerA)
  const result=fixedInstructions({...who("u3"),method:"POST",body:{tx:word(1)}},b.id)
  expect(result).toMatchObject({submitted:true,located:true,address:null})
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(status(b)).toBe("pending")
  attest("u2",a,"d1")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(1)
  expect(status(a)).toBe("active")
  expect(status(b)).toBe("pending")
  expect(fixedInstructions({...who("u3"),method:"GET"},b.id).located).toBe(false)
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(finance(ctx).events).toHaveLength(1)
})
test("同额两单反序付款、票据重放、服务暂停和内存快照恢复",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("db",2,payerB)
  deposit("da",1,payerA)
  const token=payerChallenge(who("u3"),b.id,"db")
  expect(()=>provePayment(who("u2"),token.id,bob.sign(token.message))).toThrow()
  expect(()=>provePayment(who("u3"),token.id,bob.sign("other"))).toThrow()
  provePayment(who("u3"),token.id,bob.sign(token.message))
  expect(()=>provePayment(who("u3"),token.id,bob.sign(token.message))).toThrow()
  attest("u2",a,"da")
  ctx.config.features={quota:false}
  expect(settleFixed(ctx,"bsc").deferred).toBe(2)
  expect(status(a)).toBe("paid")
  const copy=db.serialize()
  db.close()
  db=new Database(copy,{strict:true})
  ctx.db=db
  ctx.config.features.quota=true
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(2)
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(finance(ctx).events).toHaveLength(2)
})
test("同一热钱包的两个同价记录、付款人未知和冲突证据不自动发放",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("d1",1,payerA)
  deposit("d2",2,payerA)
  deposit("d3",3,null)
  expect(()=>attest("u2",a,"d3")).toThrow()
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(()=>recordWithdrawal(ctx,"d1",a.id,{verify:()=>false})).toThrow()
  attest("u2",a,"d1")
  attest("u3",b,"d1")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(status(a)).toBe("pending")
  expect(status(b)).toBe("pending")
})
test("跨链、过期、他人订单、伪造普通回执不能绕过匹配",()=>{
  const a=order("u2","solana")
  deposit("d1",1,payerA)
  deposit("d2",2,"C".repeat(44),"solana",-30000)
  expect(()=>attest("u2",a,"d1")).toThrow()
  expect(()=>attest("u2",a,"d2")).toThrow()
  expect(()=>attest("u3",a,"d2")).toThrow()
  const q=JSON.parse(db.query("SELECT quote FROM orders WHERE id=?").get(a.id).quote)
  expect(()=>receive(ctx,{...q,authenticated:true,type:"transfer_finalized",tx:sig(1),index:1,event:"x",success:true,final:true})).toThrow()
  expect(status(a)).toBe("pending")
})

test("即使内部服务持有提现证明也不能绕开财务双人复核",()=>{
  const a=order("u2")
  deposit("d1",1,payerA)
  recordWithdrawal(ctx,"d1",a.id,{verify:value=>value.tx===word(1)})
  expect(()=>db.transaction(()=>matchFixed(who("ops"),"d1",a.id,"manual")).immediate()).toThrow("双人")
  expect(status(a)).toBe("pending")
})

test("同一付款钱包的同额入账在多个并行订单间仍有歧义，不能按先后自动发放",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("d1",1,payerA)
  deposit("d2",2,payerA)
  attest("u2",a,"d1")
  attest("u3",b,"d2")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect([status(a),status(b)]).toEqual(["pending","pending"])
  expect(db.query("SELECT count(*) n FROM fixed_matches").get().n).toBe(0)
  expect(()=>db.transaction(()=>matchFixed(ctx,"d1",a.id,"wallet")).immediate()).toThrow()
})

test("一笔核验异常不能阻塞其余有效订单和已入账订单重试",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("d1",1,payerA,"bsc",-12000)
  deposit("d2",2,payerB)
  attest("u2",a,"d1")
  attest("u3",b,"d2")
  db.run("UPDATE fixed_challenges SET used=NULL WHERE order_id=?",[a.id])
  ctx.config.features={quota:false}
  expect(settleFixed(ctx,"bsc").deferred).toBeGreaterThanOrEqual(1)
  expect([status(a),status(b)]).toEqual(["pending","paid"])
  ctx.config.features.quota=true
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(1)
  expect([status(a),status(b)]).toEqual(["pending","active"])
  expect(db.query("SELECT count(*) n FROM payments").get().n).toBe(1)
})

test("验证窗口和站点限定，迟付、跨截止秒及多付少付不能进入归属",()=>{
  const a=order("u2")
  deposit("d1",1,payerA)
  const user=who("u2")
  const challenge=payerChallenge(user,a.id,"d1")
  expect(()=>provePayment({...user,now:challenge.expires},challenge.id,alice.sign(challenge.message))).toThrow()
  expect(()=>provePayment({...user,config:{...ctx.config,origin:"http://other.test"}},challenge.id,alice.sign(challenge.message))).toThrow()
  ctx.now=a.deadline+3000
  for(const offset of [0,-1,-999]){
    db.run("UPDATE fixed_deposits SET observed=? WHERE id='d1'",[a.deadline+offset])
    expect(()=>attest("u2",a,"d1")).toThrow()
  }
  for(const delta of [1n,-1n]){
    db.run("UPDATE fixed_deposits SET observed=?,amount=? WHERE id='d1'",[a.deadline-1000,String(BigInt(a.amount)+delta)])
    expect(()=>attest("u2",a,"d1")).toThrow()
  }
  expect(status(a)).toBe("pending")
})

test("真实消息验签拒绝任意验证回调、错误钱包、错误订单及使用过的随机数",()=>{
  const a=order("u2")
  const b=order("u3")
  deposit("d1",1,payerA)
  const one=payerChallenge(who("u2"),a.id,"d1")
  const two=payerChallenge(who("u3"),b.id,"d1")
  const signature=alice.sign(one.message)
  for(const value of [{verify:()=>true},bob.sign(one.message),alice.sign(two.message),"",null])
    expect(()=>provePayment(who("u2"),one.id,value)).toThrow()
  expect(()=>provePayment(who("u3"),two.id,signature)).toThrow()
  expect(db.query("SELECT count(*) n FROM fixed_evidence").get().n).toBe(0)
  provePayment(who("u2"),one.id,signature)
  expect(()=>provePayment(who("u2"),one.id,signature)).toThrow()
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(1)
  expect(status(b)).toBe("pending")
})

test("签名后的收款记录被替换时禁止开通",()=>{
  const row=order("u2")
  deposit("d1",1,payerA)
  attest("u2",row,"d1")
  db.run("UPDATE fixed_deposits SET idx=9 WHERE id='d1'")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(status(row)).toBe("pending")
})

test.each([["同一版本",false],["跨地址版本",true]])("同一付款人两笔并行同额已到账，仅一人先签不能发放，%s",(_,rotate)=>{
  const a=order("u2")
  deposit("d1",1,payerA)
  if(rotate)configureWallet(who("ops"),{network:"bsc",address:"DEMO-BSC-B",enabled:true})
  const b=order("u3")
  deposit("d2",2,payerA)
  db.run("UPDATE fixed_deposits SET wallet_id=(SELECT json_extract(quote,'$.walletId') FROM orders WHERE id=?) WHERE id='d2'",[b.id])
  attest("u3",b,"d2")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  attest("u2",a,"d1")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect([status(a),status(b)]).toEqual(["pending","pending"])
})

test("签名完成到自动结算之间显示待核对，不能手工投票，真实冲突仍须拦截",()=>{
  const a=order("u2")
  deposit("d1",1,payerA)
  attest("u2",a,"d1")
  const read=()=>finance(who("ops")).fixed.deposits[0]
  expect(read()).toMatchObject({state:"verifying",canVote:false,orderId:a.id})
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(1)
  expect(read()).toMatchObject({state:"matched",canVote:false,orderId:a.id})
})
test("同一付款来源多笔并行同额单结算受阻，后台不再显示等待结算",()=>{
  const a=order("u2")
  order("u3")
  deposit("d1",1,payerA)
  deposit("d2",2,payerA)
  attest("u2",a,"d1")
  expect(settleFixed(ctx,"bsc").fulfilled).toBe(0)
  expect(finance(who("ops")).fixed.deposits.find(d=>d.id==="d1")).toMatchObject({state:"conflict",canVote:false})
})
