import {cardPreferences} from "./web/notification.js"
import {reception} from "./reception.js"
import {snapshot} from "./quota.js"
import {preferences} from "./access.js"
import {board,records} from "./projection.js"
import {fail,id,service} from "./lib.js"

const recoveryMs=30000

export function createAlerts(){
  const streams=new Map()
  // Count only outstanding delivery batches and acknowledged revisions in
  // this process. Neither implies an upstream backlog or a display rate.
  function metrics(now){
    const recent=[...streams.values()].filter(stream=>stream.enabled&&now-stream.at<=120000)
    return {
      streams:recent.length,
      outstanding:recent.reduce((n,s)=>n+[...s.deliveries.values()].filter(b=>b.until>=now).length,0),
      confirmed:recent.reduce((n,s)=>n+[...s.confirmed.values()].filter(until=>until>=now).length,0)
    }
  }
  return Object.assign(alerts,{metrics})
  function alerts(ctx){
    const {db,body,now,session,path,method}=ctx
    if(method!=="POST"||!["/alerts/pull","/alerts/ack"].includes(path))return
    for(const [key,r] of streams)if(now-r.at>120000)streams.delete(key)
    const active=streams.get(session.id)
    const view=snapshot(ctx)
    const accessVersion=view.accessVersion
    if(active&&(active.version!==accessVersion||active.user!==ctx.user.id))streams.delete(session.id)
    const current=streams.get(session.id)
    if(current){
      for(const [key,batch] of current.deliveries)if(batch.until<now)current.deliveries.delete(key)
      for(const [key,until] of current.confirmed)if(until<now)current.confirmed.delete(key)
    }
    if(path==="/alerts/ack"){
      const batch=current?.deliveries.get(body.deliveryId)
      if(!batch)fail(409,"投递已失效")
      for(const key of batch.keys)current.confirmed.set(key,batch.until)
      current.deliveries.delete(body.deliveryId)
      return {ok:true}
    }
    const p=preferences(ctx).prefs
    const prefs=cardPreferences(p)
    const reset=!current||body.accessVersion!==accessVersion||
      body.session!==current.session||!current.positions.has(body.cursor)||!prefs.enabled||!current.enabled
    const stream=reset?{user:ctx.user.id,version:accessVersion,session:id(),positions:new Map(),deliveries:new Map(),confirmed:new Map()}:current
    stream.enabled=prefs.enabled
    stream.at=now
    streams.set(session.id,stream)
    const last=db.query("SELECT COALESCE(MAX(seq),0) seq FROM outbox").get().seq
    const from=reset?{seq:last,deferred:[],unpriced:[]}:stream.positions.get(body.cursor)
    const events=[]
    const deferred=[]
    // A delayed quote can repaint a card, never generate a second delivery.
    const unpriced=new Set()
    const quotes=[]
    const market=service(db,"market")
    if(market&&from.unpriced.length){
      const lookup=db.query("SELECT symbol,cap,icon,updated observedAtMs FROM quotes WHERE chain=? AND ca=?")
      for(const e of records(ctx,view.scope,0,false,from.unpriced)){
        if(e.raw.received<now-recoveryMs)continue
        const quote=lookup.get(e.chain,e.ca)
        if(quote&&!quote.icon)delete quote.icon
        if(!quote)unpriced.add(e.raw.id)
        else quotes.push({eventId:e.id,revision:e.raw.revision,quote})
      }
    }
    if(from.seq<last||from.deferred.length){
      const updates=db.query("SELECT mention_id,MAX(seq) latest FROM outbox WHERE seq>? AND at>=? GROUP BY mention_id ORDER BY latest").all(from.seq,now-recoveryMs)
      const ids=[...new Set([...from.deferred,...updates.map(row=>row.mention_id)])]
      // Keep future Telegram timestamps behind this cursor without blocking later arrivals.
      // Only retain IDs and recheck the live scope and revision on every pull.
      const visible=new Map(records(ctx,view.scope,0,true,ids,now+recoveryMs).map(e=>[e.raw.id,e]))
      const changed=ids.map(id=>visible.get(id)).filter(e=>{
        if(!e||e.raw.received<now-recoveryMs||stream.confirmed.has(e.id+":"+e.raw.revision))return false
        if(e.at<=now)return true
        if(e.at<=e.raw.received+recoveryMs)deferred.push(e.raw.id)
        return false
      })
      if(changed.length){
        const data=board(ctx,null,{window:p.window,source:"all",chain:"all"},view)
        for(const e of changed){
          const matches=r=>r.chain===e.chain&&r.ca===e.ca
          const item=data.items.find(matches)
          const people=new Set(data.events.filter(r=>matches(r)&&r.following).map(r=>r.actorId))
          const eligible=["normal"]
          if(e.actorId&&people.has(e.actorId)){
            eligible.push("person")
            if(people.size>=p.threshold)eligible.push("joint")
          }
          if(market&&!e.raw.removed&&!item?.updated)unpriced.add(e.raw.id)
          events.push({eventId:e.id,revision:e.raw.revision,operation:e.raw.removed?"retract":"upsert",
            actor:e.actor,group:e.sourceName,visibility:e.visibility,sourceId:e.sourceId,chain:e.chain,ca:e.ca,
            sentAtMs:e.at,receivedAtMs:e.raw.received,eligible,quote:item?{symbol:item.symbol,cap:item.cap,observedAtMs:item.updated,...(item.icon&&{icon:item.icon})}:null,
            counts:{people:item?.people??0,mentions:item?.mentions??0,groups:item?.groups??0}})
        }
      }
    }
    const cursor=id(),deliveryId=events.length?id():null
    stream.positions.set(cursor,{seq:last,deferred,unpriced:[...unpriced].slice(-100)})
    // Keep only revision references. Retried cursors must still recheck live access.
    if(deliveryId)stream.deliveries.set(deliveryId,{
      keys:events.map(e=>e.eventId+":"+e.revision),until:now+recoveryMs
    })
    for(const map of [stream.positions,stream.deliveries])if(map.size>64)map.delete(map.keys().next().value)
    return {monitoring:view.monitoring,reception:reception(ctx.config,service(db,"bot"),now).state,prefs,reset,accessVersion,session:stream.session,cursor,events,quotes,deliveryId,hasMore:false}
  }
}
