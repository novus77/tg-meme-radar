import {networks,policy} from "./billing.js"
import {replayCheckout,replayDestination} from "./collection-assets.js"
import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
import {createSettlement} from "./settlement.js"
import {createFixedMonitor} from "./fixed-monitor.js"
import {settleFixed} from "./fixed-match.js"
import {fail,integer} from "./lib.js"
import {hold} from "./reviews.js"

const profile=replayCheckout()

// Opt-in, isolated replay. No server import, chain credentials, wallet allocation or public evidence route.
export function createCollectionMonitor(ctx,options){
  const db=ctx.db
  const checkout=ctx.config.checkout
  if(checkout?.fixed===true){
    const afterScan=options?.afterScan??(network=>settleFixed({...ctx,now:Date.now()},network))
    return createFixedMonitor(ctx,{...options,afterScan})
  }
  if(checkout?.sandbox!==true||checkout.replay!==true||db.query("PRAGMA database_list").get().file)
    fail(503,"监听仅限内存回放")
  integer(options.fromBlock,0,Number.MAX_SAFE_INTEGER)
  integer(options.fromSlot,0,Number.MAX_SAFE_INTEGER)
  if(networks.some(network=>typeof options[network]!=="function"))fail(422,"缺少只读回放源")
  db.exec(`CREATE TABLE IF NOT EXISTS collection_watch(
    order_id TEXT PRIMARY KEY REFERENCES orders,network TEXT NOT NULL,destination TEXT NOT NULL,
    checkpoint TEXT,problem TEXT,attempt INTEGER NOT NULL DEFAULT 0,UNIQUE(network,destination));
    CREATE INDEX IF NOT EXISTS watch_queue ON collection_watch(network,attempt)`)
  const jobs=networks.map(network=>worker(ctx,options,network))
  return {
    async tick(){
      const results=await Promise.all(jobs.map(job=>job.tick()))
      return Object.fromEntries(networks.map((network,i)=>[network,results[i]]))
    },
    start(interval){jobs.forEach(job=>job.start(interval))},
    async stop(){await Promise.all(jobs.map(job=>job.stop()))}
  }
}

function worker(ctx,options,network){
  const db=ctx.db
  const config=ctx.config
  const receipts=new Map()
  const transfer={receipt:(source,tx)=>source===network?receipts.get(tx):undefined}
  const local=Object.create(config)
  local.checkout={...config.checkout,providers:{transfer}}
  const lookup=db.query("SELECT * FROM orders WHERE id=?")
  const incoming=db.query(`SELECT o.id FROM orders o
    WHERE o.channel='transfer' AND json_extract(o.quote,'$.policy')=?
    AND json_extract(o.quote,'$.network')=? AND json_extract(o.quote,'$.merchant')='replay'
    AND NOT EXISTS(SELECT 1 FROM collection_watch w WHERE w.order_id=o.id)
    ORDER BY o.rowid LIMIT 50`)
  const next=db.query(`SELECT order_id id,destination,checkpoint FROM collection_watch
    WHERE network=? ORDER BY attempt LIMIT 1`)
  const schedule=db.query(`INSERT INTO collection_watch(order_id,network,destination,attempt)
    VALUES(?,?,?,(SELECT coalesce(max(attempt),0)+1 FROM collection_watch WHERE network=?))
    ON CONFLICT(order_id) DO UPDATE SET attempt=excluded.attempt`)
  const save=db.query("UPDATE collection_watch SET checkpoint=?,problem=NULL WHERE order_id=?")
  const issue=db.query(`UPDATE collection_watch SET problem=? WHERE order_id=(
    SELECT order_id FROM collection_watch WHERE network=? ORDER BY attempt DESC LIMIT 1)`)
  function guardOrder(id){
    const row=lookup.get(id)
    const q=JSON.parse(row.quote)
    const expected=profile.offers[row.plan]?.transfer[network]
    if(config.checkout?.replay!==true||config.checkout.sandbox!==true||!expected||
      Object.entries(expected).some(([key,value])=>q[key]!==value)||
      q.plan!==row.plan||q.channel!=="transfer"||q.policy!==policy||q.reference!==id||
      q.user!==row.user_id||q.receiver!=="isolated:"+id||q.days!==undefined||
      q.cycle?.months!==1||q.cycle.zone!=="UTC"||Object.keys(q.cycle).length!==2)
      fail(422,"隔离订单身份不符")
    return q
  }
  // Append new targets behind all existing watches, including failed targets awaiting their next scan.
  const rotate=db.transaction(()=>{
    for(const order of incoming.all(policy,network))
      schedule.run(order.id,network,replayDestination(network,order.id),network)
    const row=next.get(network)
    if(row)schedule.run(row.id,network,row.destination,network)
    return row
  })
  async function readPage(){
    receipts.clear()
    const row=rotate.immediate()
    if(!row)return {items:[]}
    const target=replayDestination(network,row.id)
    if(row.destination!==target)fail(409,"收款目标不一致")
    const q=guardOrder(row.id)
    const reader=network==="bsc"?bscPage:solanaPage
    const page=await reader({...options,rpc:options[network],target,checkpoint:JSON.parse(row.checkpoint),fixed:false})
    if(page.conflict)fail(409,"签名与交易状态冲突")
    guardOrder(row.id)
    const items=page.entries.map(entry=>{
      const receipt=receipts.get(entry.tx)??{tx:entry.tx,observedAt:entry.observedAt,merchant:q.merchant,
        network,success:true,final:true,logs:[],instructions:[]}
      const event={index:entry.index,unit:q.unit,amount:entry.amount,decimals:q.decimals}
      if(network==="bsc")receipt.logs.push({...event,type:"Transfer",asset:q.asset,receiver:q.receiver})
      else receipt.instructions.push({...event,type:entry.type,program:"spl-token",mint:q.asset,destination:q.receiver})
      receipts.set(entry.tx,receipt)
      return {channel:"transfer",network,reference:row.id,transaction:entry.tx,index:entry.index}
    })
    // Apply review decisions in sequence. A page boundary must never change the eligibility of the next credit.
    page.issues?.forEach((issue,i)=>items.splice(issue.before+i,0,{channel:"transfer",network,reference:row.id,issue}))
    function commit(){
      save.run(JSON.stringify(page.checkpoint??null),row.id)
    }
    return {items,next:row.id,commit}
  }
  const review=db.transaction(item=>{
    hold({db,now:Date.now()},"transfer",[network,item.issue.tx,item.reference],item.issue.reason,item.reference)
    db.query("UPDATE orders SET status='review',detail=? WHERE id=? AND status='pending'").run(item.issue.reason,item.reference)
  })
  return createSettlement({db,config:local,merchant:"replay",guardOrder,recordReview:review.immediate,
    onFailure:category=>issue.run(category,network)},network,readPage)
}
