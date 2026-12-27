// Design evidence only. No network, file DB, private keys, wallet addresses or persistent user changes.
import assert from "node:assert/strict"
import {openDb} from "../../packages/v2/db.js"
import {orders,finance} from "../../packages/v2/orders.js"
import {replayCheckout,replayDestination} from "../../packages/v2/collection-assets.js"
import {createCollectionMonitor} from "../../packages/v2/collection-monitor.js"
import {bscFixture,solFixture,sig} from "../../packages/v2/collection-fixtures.js"

async function run(network,plan,paid){
  const db=openDb()
  const config={demo:true,checkout:replayCheckout()}
  const now=Math.floor(Date.now()/1000)*1000-60000
  const ids=["A","B"]
  function create(id){
    db.query("INSERT INTO users(id,name,telegram_id,role,vip_from,vip_until) VALUES(?,?,?,'user',0,0)").run(id,id,id)
    const user=db.query("SELECT * FROM users WHERE id=?").get(id)
    const context={db,user,config,now,path:"/orders",method:"POST",body:{plan,network,channel:"transfer"},
      req:new Request("http://localhost",{headers:{"Idempotency-Key":"same-key"}})}
    const row=orders(context)
    assert.equal(orders(context).id,row.id)
    return row
  }
  const rows=ids.map(create)
  assert.notEqual(rows[0].id,rows[1].id)
  assert.equal(rows[0].amount,rows[1].amount)
  const destinations=rows.map(row=>replayDestination(network,row.id))
  assert.notEqual(destinations[0],destinations[1])
  const fixtures=rows.map(row=>(network==="bsc"?bscFixture:solFixture)(row,now))
  if(network==="bsc"){
    // Same sender, time and transaction hash. Each transfer has its own log index.
    fixtures[1].data.log.logIndex="0x3"
    const logs=fixtures.flatMap((item,i)=>paid.includes(ids[i])?[item.data.log]:[])
    fixtures.forEach((item,i)=>{
      item.data.logs=logs.filter(log=>log===fixtures[i].data.log)
      item.data.receipt.logs=logs
    })
  }else{
    // Same source account, time and slot, separate signatures.
    fixtures.forEach((item,i)=>{
      item.data.tx.transaction.signatures=[sig(i+1)]
      item.data.lines=paid.includes(ids[i])?[{...item.data.lines[0],signature:sig(i+1)}]:[]
    })
  }
  const deny=()=>assert.fail("unexpected network")
  function rpc(method,params){
    if(method==="eth_getLogs"){
      const i=destinations.findIndex(value=>params[0].topics[2].endsWith(value.slice(2)))
      return fixtures[i].rpc(method,params)
    }
    if(method==="getSignaturesForAddress")return fixtures[destinations.indexOf(params[0])].rpc(method,params)
    if(method==="getTransaction")return fixtures.find(f=>f.data.tx.transaction.signatures[0]===params[0]).rpc(method,params)
    return fixtures[0].rpc(method,params)
  }
  const job=createCollectionMonitor({db,config},{bsc:deny,solana:deny,[network]:rpc,fromBlock:100,fromSlot:100})
  try{
    for(const round of [1,2]){
      if(round===2)db.run("UPDATE collection_watch SET checkpoint=NULL")
      for(const i of [0,1]){
        const result=(await job.tick())[network]
        assert.equal(result.retry,0)
        assert.equal(result.fulfilled,Number(round===1&&paid.includes(ids[i])))
      }
      const report=finance({db,config,now:Date.now()})
      assert.equal(report.issues.length,0)
      assert.equal(report.events.length,paid.length)
      assert.equal(report.entries.length,paid.length)
      for(const id of ids){
        const user=db.query("SELECT * FROM users WHERE id=?").get(id)
        const own=orders({db,user,config,path:"/membership",method:"GET",now:Date.now()})
        assert.equal(own.orders.length,1)
        assert.equal(own.orders[0].status,paid.includes(id)?"active":"pending")
        assert.equal(own.active.plan,paid.includes(id)?plan:"free")
      }
    }
    return {network,price:rows[0].display,paid,granted:paid,repeatGrants:0}
  }finally{
    await job.stop()
    db.close()
  }
}
const results=[]
for(const network of ["bsc","solana"])
  for(const plan of ["plus","vip"])
    for(const paid of ["A","B","AB"])results.push(await run(network,plan,paid))
console.log(JSON.stringify({mode:"in-memory synthetic replay",passed:results.length,results},null,2))
