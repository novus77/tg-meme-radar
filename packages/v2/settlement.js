import {fail,label} from "./lib.js"
import {networks,policy} from "./billing.js"
import {fulfill} from "./orders.js"
import {transferPayment} from "./checkout.js"

// This is an injectable, non-networked ledger reader. No scheduler is started by the server.
export function createSettlement(ctx,network,readPage) {
  const {db,config}=ctx
  if(!networks.includes(network)||config.checkout?.sandbox!==true||db.query("PRAGMA database_list").get().file)
    fail(503,"对账仅限内存演练")
  const cursorKey="transfer:"+network
  const get=db.query("SELECT cursor,failures FROM settlement_cursor WHERE channel=?")
  const save=db.query("INSERT OR REPLACE INTO settlement_cursor VALUES(?,?,?,?)")
  let running
  let timer
  let enabled=false

  function tick(){
    if(running)return Promise.resolve({busy:true})
    running=run().finally(()=>{running=undefined})
    return running
  }

  async function run(){
    const previous=get.get(cursorKey)
    const cursor=previous?.cursor??""
    const stats={processed:0,fulfilled:0,deferred:0,retry:0}
    try{
      const page=await readPage(cursor,50)
      if(!Array.isArray(page.items)||page.items.length>50)fail(422,"渠道分页无效")
      const next=page.items.length||page.commit?label(page.next,240):cursor
      if(page.items.length&&!page.commit&&next===cursor)fail(409,"对账游标未推进")
      for(const item of page.items){
        if(item.channel!=="transfer"||item.network!==undefined&&item.network!==network)fail(409,"账本渠道错误")
        if(item.issue&&ctx.recordReview){
          ctx.recordReview(item)
          continue
        }
        const sample={db,config,network,now:Date.now(),defer:true,ledger:true}
        const result=await transferPayment(sample,item.reference,item.transaction,item.index,item.refundId)
        if(result.confirming)fail(409,"等待最终确认")
        stats.processed++
      }
      // Empty finalized ranges also carry a per-destination checkpoint.
      db.transaction(()=>{
        page.commit?.()
        save.run(cursorKey,next,Date.now(),0)
      }).immediate()
    }catch(error){
      if(ctx.onFailure){
        stats.error=error?.status===422?"identity":error?.status===409?"evidence":"unavailable"
        ctx.onFailure(stats.error)
      }
      stats.retry=(previous?.failures??0)+1
      save.run(cursorKey,cursor,Date.now(),stats.retry)
    }
    // A delayed provider must not block already verified orders from a previous batch.
    Object.assign(stats,fulfillPending(ctx,network))
    return stats
  }

  function start(interval){
    if(!Number.isSafeInteger(interval)||interval<10||interval>86400000)fail(422,"请指定有效的对账间隔")
    if(enabled)return
    enabled=true
    async function cycle(){
      const result=await tick().catch(()=>({retry:1}))
      if(enabled)timer=setTimeout(cycle,Math.min(86400000,interval*2**Math.min(result.retry??0,5)))
    }
    void cycle()
  }
  async function stop(){
    enabled=false
    clearTimeout(timer)
    await running
  }
  return {tick,start,stop}
}

// Reuse the same retry ledger for both the historical order reader and fixed destinations.
export function fulfillPending(ctx,network,now=Date.now()){
  const {db,config}=ctx
  const stats={fulfilled:0,deferred:0}
  const rows=db.query(`SELECT o.id,coalesce(r.attempts,0) attempts FROM orders o
    LEFT JOIN fulfillment_retry r ON r.order_id=o.id
    WHERE o.channel='transfer' AND json_extract(o.quote,'$.policy')=? AND json_extract(o.quote,'$.network')=?
      AND (? IS NULL OR json_extract(o.quote,'$.merchant')=?)
      AND o.status='paid' AND coalesce(r.next_at,0)<=? ORDER BY o.paid LIMIT 50`)
    .all(policy,network,ctx.merchant??null,ctx.merchant??null,now)
  for(const row of rows){
    if(config.features?.quota===false){stats.deferred++;continue}
    try{
      ctx.guardOrder?.(row.id)
      fulfill({db,config,now},row.id)
      stats.fulfilled++
    }catch{
      db.query("INSERT OR REPLACE INTO fulfillment_retry VALUES(?,?,?)")
        .run(row.id,row.attempts+1,now+Math.min(3600000,15000*2**Math.min(row.attempts,8)))
      stats.deferred++
    }
  }
  return stats
}
