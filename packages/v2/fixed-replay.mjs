// Deliberately offline: independent users share a destination, never a private key or a real wallet.
import assert from "node:assert/strict"
import {openDb} from "./db.js"
import {orders} from "./orders.js"
import {configureWallet,fixedCheckout,fixedInstructions} from "./fixed-wallet.js"
import {payerChallenge,provePayment} from "./fixed-match.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {testPayer} from "./payer-fixture.js"
import {bscFixture,solFixture,sig,word} from "./collection-fixtures.js"

async function scenario(network,plan,mode){
  const db=openDb()
  const config={origin:"http://localhost",demo:true,checkout:fixedCheckout()}
  const start=Math.floor(Date.now()/1000)*1000-60000
  const users=["A","B"]
  const ctx={db,config,now:start}
  db.run("INSERT INTO users(id,name,role) VALUES('ops','演示管理员','admin'),('A','演示甲','user'),('B','演示乙','user')")
  db.run("INSERT INTO admin_roles VALUES('ops','full')")
  const actor=user=>({...ctx,user:db.query("SELECT * FROM users WHERE id=?").get(user)})
  const address="DEMO-"+network.toUpperCase()+"-A"
  configureWallet(actor("ops"),{network,address,enabled:true})
  const customerOrders=users.map(user=>orders({...actor(user),path:"/orders",method:"POST",body:{network,plan,channel:"transfer"},
    req:new Request(config.origin,{headers:{"Idempotency-Key":"same-key"}})}))
  const demo={id:address,network,amount:customerOrders[0].amount}
  for(const i of [0,1])assert.equal(fixedInstructions({...actor(users[i]),method:"GET"},customerOrders[i].id).address,address)
  const hot=mode==="shared"
  const payers=[1,0].filter(i=>hot||mode.includes(users[i]))
  const bsc=network==="bsc"
  const signers=users.map(()=>testPayer(network))
  const from=i=>signers[hot?0:i].address
  const fixture=bsc?bscFixture(demo,start):solFixture(demo,start)
  const transactions=new Map()
  if(bsc){
    const data=fixture.data
    data.logs=payers.map((i,index)=>({...data.log,topics:[data.log.topics[0],word(from(i)),data.log.topics[2]],
      logIndex:index===0?"0x2":"0x3"}))
    data.receipt.logs=data.logs
  }else{
    const data=fixture.data
    data.lines=payers.map(i=>{
      const tx=structuredClone(data.tx)
      tx.transaction.signatures=[sig(i+1)]
      const msg=tx.transaction.message
      msg.accountKeys[0].pubkey=i?"G".repeat(44):"H".repeat(44)
      msg.accountKeys.unshift({pubkey:from(i),signer:true})
      msg.instructions[0].parsed.info.source=msg.accountKeys[1].pubkey
      msg.instructions[0].parsed.info.authority=from(i)
      for(const [items,amount] of [[tx.meta.preTokenBalances,demo.amount],[tx.meta.postTokenBalances,"0"]]){
        items[0].accountIndex=2
        items.push({...items[0],accountIndex:1,owner:from(i),uiTokenAmount:{amount,decimals:6}})
      }
      transactions.set(sig(i+1),tx)
      return {...data.lines[0],signature:sig(i+1)}
    })
  }
  const rpc=(name,args)=>name==="getTransaction"?transactions.get(args[0]):fixture.rpc(name,args)
  const monitor=createCollectionMonitor(ctx,{[network]:rpc,fromBlock:100,fromSlot:100})
  try{
    const result=(await monitor.tick())[network]
    assert.equal(result.processed,payers.length)
    assert.equal(result.fulfilled,0)
    assert.equal(db.query("SELECT count(*) n FROM fixed_watch").get().n,1)
    ctx.now=Date.now()
    const deposits=db.query("SELECT * FROM fixed_deposits").all()
    assert.equal(deposits.length,payers.length)
    for(const i of [0,1]){
      const query=fixedInstructions({...actor(users[i]),method:"POST",body:{tx:deposits[0].tx}},customerOrders[i].id)
      assert.equal(query.status,"pending")
    }
    assert.equal((await monitor.tick())[network].fulfilled,0)
    // Only ephemeral test signers see the challenge. Both chains use the regular verifier.
    if(!hot)for(const i of payers){
      const deposit=deposits.find(d=>d.payer===from(i))
      assert(deposit)
      const customer=actor(users[i])
      const challenge=payerChallenge(customer,customerOrders[i].id,deposit.id)
      const proof=JSON.parse(challenge.message)
      assert(proof.account===users[i]&&proof.order===customerOrders[i].id&&proof.tx===deposit.tx&&proof.index===deposit.idx)
      assert.throws(()=>provePayment(customer,challenge.id,signers[1-i].sign(challenge.message)))
      provePayment(customer,challenge.id,signers[i].sign(challenge.message))
    }
    const expected=hot?0:payers.length
    assert.equal((await monitor.tick())[network].fulfilled,expected)
    db.run("UPDATE fixed_watch SET checkpoint=NULL")
    const reread=(await monitor.tick())[network]
    assert.equal(reread.processed,0)
    assert.equal(reread.fulfilled,0)
    assert.equal(db.query("SELECT count(*) n FROM payments").get().n,expected)
    assert.equal(db.query("SELECT count(*) n FROM entitlements").get().n,expected)
    const accounts=users.map((u,i)=>{
      const member=orders({...actor(u),now:Date.now(),path:"/membership",method:"GET"})
      assert.equal(member.active.plan,!hot&&payers.includes(i)?plan:"free")
      return member.active.plan
    })
    return {network,price:customerOrders[0].display,mode,accounts,observed:deposits.length,grants:expected,repeatedGrants:0}
  }finally{
    await monitor.stop()
    db.close()
  }
}

const results=[]
for(const network of ["bsc","solana"])
  for(const plan of ["plus","vip"])
    for(const mode of ["A","B","AB","shared"])results.push(await scenario(network,plan,mode))
console.log(JSON.stringify({type:"synthetic-only",signatures:"verified-ephemeral",passed:results.length,results},null,2))
