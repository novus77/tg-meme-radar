import {score} from "../telegram/ranking.ts"
import {quote,enabled} from "./enrichment.js"
import {validSol} from "../telegram/market.ts"
import {scope} from "./access.js"
import {snapshot} from "./quota.js"
import {hash,fail,service} from "./lib.js"

const networks=["solana","bsc","ethereum","xlayer"]
const key=e=>e.chain+":"+e.ca
const count=(rows,field)=>new Set(rows.map(r=>r[field]).filter(Boolean)).size
function address(chain,ca){
  if(!networks.includes(chain)||!(chain==="solana"?validSol(ca):/^0x[0-9a-fA-F]{40}$/.test(ca)))fail(422,"请检查链和合约地址")
  return chain==="solana"?ca:ca.toLowerCase()
}
function market(ctx,chain,ca){
  const row=service(ctx.db,"market")&&ctx.db.query("SELECT symbol,cap,updated,dispute,name,icon FROM quotes WHERE chain=? AND ca=?").get(chain,ca)
  const field = {cap:"市值",price:"价格",both:"价格和市值"}[row?.dispute]
  const notice = field ? field+"差异超过 20%，"+(row.cap==null?"主行情源未提供市值":"市值采用主行情源数据") : null
  return {chain,ca,notice,symbol:ca.slice(0,5)+"…"+ca.slice(-4),cap:null,updated:null,...row,
    status:!row?"unavailable":ctx.config.demo?"demo":ctx.now-row.updated>60000?"stale":"fresh"}
}
export async function refreshMarket(ctx){
  const match=ctx.path.match(/^\/tokens\/([^/]+)\/([^/]+)$/)
  if(!match||!enabled(ctx))return
  const chain=match[1],ca=address(chain,match[2])
  await quote(ctx,chain,ca)
}
function paths(all,source){
  if(source==="all")return all
  if(["private","public"].includes(source))return all.filter(s=>s.visibility===source)
  const selected=all.filter(s=>s.id===source)
  if(!selected.length)fail(404,"来源不可用")
  return selected
}
export function records(ctx,selected,start,removed=false,ids,until=ctx.now){
  const filter=ids? [JSON.stringify(ids)] : []
  const result=new Map()
  // An edit can add a CA after access began to a message first seen before it.
  const query=ctx.db.query(`SELECT m.* FROM mentions m
    WHERE m.chat_id=? AND m.at>=? AND m.at<=? AND (m.removed=0 OR ?=1)
      ${ids?"AND m.id IN (SELECT value FROM json_each(?))":""}
      AND NOT EXISTS (SELECT 1 FROM mentions original
        WHERE original.chat_id=m.chat_id AND original.message_id=m.message_id AND original.at<?)
    ORDER BY m.at DESC,m.id`)
  // Prefer an eligible private path regardless of source enumeration order.
  for(const s of selected.toSorted((a,b)=>a.visibility.localeCompare(b.visibility))){
    for(const m of query.all(s.chat_id,Math.max(start,s.since),until,Number(removed),...filter,s.since)){
      if(result.has(m.id))continue
      const pub=s.visibility==="public"
      const actorId=pub||!m.actor_id?null:hash(ctx.user.id+"/member/"+m.actor_id)
      result.set(m.id,{id:hash(ctx.user.id+"/"+s.id+"/"+m.id),chain:m.chain,ca:m.ca,at:m.at,
        sourceId:s.id,sourceName:s.name,visibility:s.visibility,actor:pub?"匿名成员":m.actor,actorId,
        person:pub&&m.actor_id?s.id+":"+m.actor_id:actorId,chat:s.chat_id,raw:m})
    }
  }
  return [...result.values()].sort((a,b)=>b.at-a.at)
}
export function board(ctx,token,options={},view=snapshot(ctx)){
  const q=ctx.url.searchParams,window=options.window??Number(q.get("window")??15)
  const chain=token?.chain??options.chain??q.get("chain")??"all"
  if(![5,15,60].includes(window)||chain!=="all"&&!networks.includes(chain))fail(422,"时间或链无效")
  const selected=paths(view.scope,options.source??q.get("source")??"all")
  const left=ctx.now-window*60000,start=left-window*60000
  const complete=selected.length>0&&selected.every(s=>s.since<=start)
  const watches=ctx.db.query("SELECT target FROM watches WHERE user_id=?").all(ctx.user.id)
  const watched=new Set(watches.map(w=>w.target))
  const term=ctx.path==="/search"?(q.get("q")||"").trim().toLowerCase():""
  const quotes=new Map()
  const rows=records(ctx,selected,start).filter(e=>{
    if(chain!=="all"&&chain!==e.chain||token&&token.ca!==e.ca)return false
    if(!quotes.has(key(e)))quotes.set(key(e),market(ctx,e.chain,e.ca))
    return !term||[e.ca,e.actor,e.sourceName,quotes.get(key(e)).symbol,quotes.get(key(e)).name??""].some(v=>v.toLowerCase().includes(term))
  })
  const current=rows.filter(e=>e.at>=left)
  if(enabled(ctx)){
    const seen=new Set()
    for(const e of current){
      const cached=quotes.get(key(e))
      if(seen.has(key(e)) || cached.status==="fresh" && cached.cap!=null)continue
      seen.add(key(e))
      void quote(ctx,e.chain,e.ca)
      if(seen.size===12)break
    }
  }
  const events=current.map(({raw,person,chat,...e})=>({...e,...quotes.get(key(e)),watched:watched.has(key(e)),following:watched.has(e.actorId)}))
  const previous=new Map()
  for(const e of rows)if(e.at<left)previous.set(key(e),(previous.get(key(e))||0)+1)
  const items=Array.from(Map.groupBy(current,key),([k,list])=>{
    const people=count(list,"person"),groups=count(list,"chat"),mentions=list.length,prior=previous.get(k)||0
    return {...quotes.get(k),people,groups,mentions,previous:prior,...score(window,people,groups,mentions,prior,complete),
      firstAt:list.at(-1).at,lastAt:list[0].at,watched:watched.has(k)}
  }).sort((a,b)=>b.heat-a.heat||b.lastAt-a.lastAt)
  return {asOf:ctx.now,accessVersion:view.accessVersion,coverage:complete?"complete":"partial",items,events,
    stats:{mentions:current.length,people:count(current,"person"),tokens:items.length,sources:count(current,"chat")}}
}
export function projection(ctx){
  const {path,method,db,user}=ctx
  if(method==="GET"&&["/boards","/signals","/search"].includes(path))return board(ctx)
  const token=path.match(/^\/tokens\/([^/]+)\/([^/]+)$/)
  if(method==="GET"&&token){
    const quote=market(ctx,token[1],address(token[1],token[2]))
    return {market:quote,discussion:board(ctx,quote)}
  }
  if(!path.startsWith("/watchlists"))return
  const members=new Map(records(ctx,scope(ctx).filter(s=>s.visibility==="private"),0).filter(e=>e.actorId).map(e=>[e.actorId,e.actor]))
  if(method==="GET"&&path==="/watchlists"){
    const items=db.query("SELECT kind,target id,name FROM watches WHERE user_id=?").all(user.id)
    return {items:items.filter(i=>i.kind==="token"||members.has(i.id)).map(i=>({...i,name:members.get(i.id)??i.name}))}
  }
  const match=path.match(/^\/watchlists\/(token|private_member)\/([^/]+)$/)
  if(!match||!["PUT","DELETE"].includes(method))return
  const kind=match[1],value=decodeURIComponent(match[2])
  const [chain,ca,extra]=value.split(":")
  if(kind==="token"&&(!ca||extra!==undefined))fail(422,"代币无效")
  const target=kind==="token"?chain+":"+address(chain,ca):value
  if(method==="DELETE")db.query("DELETE FROM watches WHERE user_id=? AND kind=? AND target=?").run(user.id,kind,target)
  if(method==="PUT"){
    if(kind==="private_member"&&!members.has(target))fail(404,"成员不可用")
    db.query("INSERT OR IGNORE INTO watches VALUES(?,?,?,?)").run(user.id,kind,target,kind==="token"?market(ctx,chain,address(chain,ca)).symbol:"")
  }
  return {ok:true}
}
