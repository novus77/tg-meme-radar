import {requireFixed,configureWallet} from "./fixed-wallet.js"
import {orders} from "./orders.js"
import {recordWithdrawal} from "./fixed-match.js"
import {bscFixture,word} from "./collection-fixtures.js"
import {createCollectionMonitor} from "./collection-monitor.js"

// CLI only. The demo login cannot create, inject or alter any transfer evidence.
export async function prepareFixedDemo(ctx,example=false){
  requireFixed(ctx)
  const db=ctx.db
  db.exec(`INSERT INTO users(id,name,role) VALUES('fin','演示财务','admin');
    INSERT INTO admin_roles VALUES('fin','billing')`)
  if(!example)return
  const now=Math.floor(Date.now()/1000)*1000-10000
  const actor=id=>({...ctx,now,user:db.query("SELECT * FROM users WHERE id=?").get(id)})
  const address="DEMO-BSC-A"
  configureWallet(actor("ops"),{network:"bsc",address,enabled:true})
  const rows=["u2","u1"].map(user=>orders({...actor(user),path:"/orders",method:"POST",
    body:{plan:"plus",channel:"transfer",network:"bsc"},
    req:new Request(ctx.config.origin,{headers:{"Idempotency-Key":"fixed-example"}})}))
  const sample=bscFixture({id:address,network:"bsc",amount:rows[0].amount},now)
  const job=createCollectionMonitor(ctx,{bsc:sample.rpc,fromBlock:100})
  await job.tick()
  await job.stop()
  const deposit=db.query("SELECT id FROM fixed_deposits WHERE network='bsc' AND tx=? AND idx=2").get(word(999))
  recordWithdrawal({...ctx,now:Date.now()},deposit.id,rows[0].id,{verify:item=>
    item.account==="u2"&&item.order===rows[0].id&&item.tx===word(999)&&item.index===2&&item.amount===rows[0].amount})
}
