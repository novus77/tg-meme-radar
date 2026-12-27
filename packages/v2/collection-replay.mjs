// Single-process offline demonstration. No server, files, env settings or real chain connections.
import assert from "node:assert/strict"
import {openDb} from "./db.js"
import {replayCheckout} from "./collection-assets.js"
import {bscFixture,solFixture} from "./collection-fixtures.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {finance,orders} from "./orders.js"
import {snapshot} from "./quota.js"

const db=openDb()
const config={checkout:replayCheckout(),demo:true}
const now=Math.floor(Date.now()/1000)*1000-60000
function purchase(network,plan){
  db.query("INSERT INTO users(id,name,telegram_id,role,vip_from,vip_until) VALUES(?,?,?,'user',0,0)")
    .run(network,plan,network)
  const user=db.query("SELECT * FROM users WHERE id=?").get(network)
  return orders({db,user,config,now,method:"POST",path:"/orders",body:{network,plan,channel:"transfer"},
    req:new Request("http://localhost",{headers:{"Idempotency-Key":network}})})
}

const a=bscFixture(purchase("bsc","plus"),now)
const b=solFixture(purchase("solana","vip"),now)
const job=createCollectionMonitor({db,config},{bsc:a.rpc,solana:b.rpc,fromBlock:100,fromSlot:100})
try{
  const receipt=a.data.receipt
  a.data.receipt=null
  const interrupted=await job.tick()
  assert.equal(interrupted.bsc.retry,1)
  assert.equal(interrupted.solana.fulfilled,1)
  a.data.receipt=receipt
  const recovered=await job.tick()
  assert.equal(recovered.bsc.fulfilled,1)
  const replayed=await job.tick()
  const summary=finance({db,config,now:Date.now()})
  assert.equal(summary.events.length,2)
  assert.equal(summary.entries.length,2)
  const results=summary.orders.map(row=>{
    const user={id:row.userId}
    const context={db,user,config,now:Date.now()}
    const quota=snapshot(context).quota
    assert.equal(row.status,"active")
    assert.equal(quota.plan,row.plan)
    assert.equal(quota.limit,row.network==="bsc"?10:20)
    return {network:row.network,plan:row.plan,amount:row.receivedDisplay,status:row.status,groups:quota.limit,
      startUTC:new Date(row.applied).toISOString(),endUTC:new Date(db.query("SELECT vip_until FROM users WHERE id=?").get(row.userId).vip_until).toISOString()}
  })
  console.log(JSON.stringify({mode:"offline-synthetic",interrupted,recovered,replayed,results},null,2))
}finally{
  await job.stop()
  db.close()
}
