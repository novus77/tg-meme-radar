import {fetchMarket,identify} from "../telegram/market.ts"
import {service} from "./lib.js"

import {identifyEvm,readXLayer} from "./xlayer.js"

const queues = new WeakMap()

export function enabled(ctx) {
  return !ctx.config.demo && ctx.config.marketLive && service(ctx.db,"market")
}

// Polling and HTTP share the same database, even when their config objects differ.
function schedule(db,key,task) {
  if (!queues.has(db)) queues.set(db,{active:0,jobs:new Map(),waiting:[]})
  const queue = queues.get(db)
  if (queue.jobs.has(key)) return queue.jobs.get(key)
  if (queue.waiting.length >= 128) return Promise.resolve()
  const job = Promise.withResolvers()
  queue.jobs.set(key,job.promise)
  function start() {
    queue.active++
    Promise.resolve().then(task).catch(()=>undefined).then(result=>{
      queue.jobs.delete(key)
      queue.active--
      queue.waiting.shift()?.()
      job.resolve(result)
    })
  }
  if (queue.active < 4) start()
  else queue.waiting.push(start)
  return job.promise
}

export function resolveChain(ctx,ca) {
  return schedule(ctx.db,ca,async()=>{
    if (!enabled(ctx)) return
    if (ctx.config.evmRpc) return identifyEvm(ca,ctx.config.evmRpc)
    const proof = await (ctx.config.identify ?? identify)(ca)
    if (proof.ok && ["bsc","ethereum"].includes(proof.chain)) return proof.chain
  })
}

const observations = new WeakMap()
export function marketMetrics(db,now) {
  const samples=(observations.get(db)??[]).filter(row=>now-row.at<3600000)
  return Object.entries(Object.groupBy(samples,row=>row.chain)).map(([chain,items])=>({
    chain,requests:items.length,valid:items.filter(item=>item.valid).length,caps:items.filter(item=>item.cap).length,
    avgMs:Math.round(items.reduce((sum,item)=>sum+item.duration,0)/items.length)
  }))
}

async function measure(ctx,chain,ca) {
  const start=performance.now()
  const entry={chain,valid:false,cap:false}
  try{
    const fields = chain==="xlayer"
      ? readXLayer(await ctx.config.xLayerMarket([{chainIndex:"196",tokenContractAddress:ca}]),ca,Date.now())
      : (await fetchMarket(ca,undefined,{ok:true,status:"selected",chain},undefined,"display"))?.fields
    entry.valid=!!fields
    entry.cap=fields?.cap!=null
    return fields
  }finally{
    if(!observations.has(ctx.db))observations.set(ctx.db,[])
    const rows=observations.get(ctx.db)
    rows.push({...entry,at:Date.now(),duration:performance.now()-start})
    if(rows.length>256)rows.shift()
  }
}

const misses = new WeakMap()
export function quote(ctx,chain,ca) {
  const db = ctx.db
  const key = chain+":"+ca
  if (!misses.has(db)) misses.set(db,new Map())
  const retry = misses.get(db)
  if (!enabled(ctx) || retry.get(key)>Date.now() || chain==="xlayer"&&!ctx.config.xLayerMarket) return
  return schedule(db,key,async()=>{
    if (!enabled(ctx)) return
    const row = db.query("SELECT updated,cap FROM quotes WHERE chain=? AND ca=?").get(chain,ca)
    if (row?.cap != null && row.updated>Date.now()-60000) return
    if (retry.size>=1024) retry.delete(retry.keys().next().value)
    retry.set(key,Date.now()+15000)
    const fields = await measure(ctx,chain,ca)
    if (!fields || !enabled(ctx) || (row?.cap != null && fields.cap == null) || row?.updated > fields.updated) return
    const icon = fields.icon?.startsWith("https://cdn.dexscreener.com/") ? fields.icon : null
    db.query("INSERT OR REPLACE INTO quotes(chain,ca,symbol,cap,updated,dispute,name,icon) VALUES(?,?,?,?,?,?,?,?)")
      .run(chain,ca,fields.symbol?.trim() || fields.name?.trim() || ca.slice(0,6),fields.cap??null,
        fields.updated??Date.now(),fields.dispute??null,fields.name?.trim() || null,icon)
    if (fields.cap != null) retry.delete(key)
  })
}
