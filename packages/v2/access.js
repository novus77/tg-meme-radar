import {skinNames} from "./web/skins.js"
import {kinds,layoutOptions} from "./web/notification.js"
import { reception } from "./reception.js"
import {audit,bool,bump,fail,hash,id,integer,label,service} from "./lib.js"

import {period,planNames} from "./plans.js"
import {reject,snapshot,vip} from "./quota.js"

export {vip}
export const scope=ctx=>snapshot(ctx).scope
export const version=ctx=>snapshot(ctx).accessVersion
export const quota=ctx=>snapshot(ctx).quota

const defaults={
  window:15,chain:"all",theme:"auto",alertsEnabled:true,alerts:{gmgn:true,debot:true,dex:false,okx:false},
  background:"panel",side:"left",max:3,seconds:8,threshold:2,types:Object.keys(kinds),
  position:"tr",size:"compact",newest:"top",safe:true,merge:true,sound:false,
}
const sites=["gmgn","debot"]
const profileKeys=["mode","side","width","gap","background"]
export function preferences({db,user}){
  const row=db.query("SELECT * FROM prefs WHERE user_id=?").get(user.id)
  const data=row?JSON.parse(row.data):{}
  const prefs={...defaults,...data,alerts:{...defaults.alerts,...data.alerts}}
  const fallback={mode:"follow",side:prefs.side,width:"compact",gap:8,background:prefs.background}
  prefs.docking=Object.fromEntries(sites.map(site=>[site,{...fallback,...data.docking?.[site]}]))
  return {version:row?.version??1,prefs}
}
function validateOptions(profile,keys){
  for(const key of keys){
    const value=profile[key]
    if(typeof value!==(key==="gap"?"number":"string")||!Object.hasOwn(layoutOptions[key],value))fail(422,"弹窗选项无效")
  }
}
function save(ctx){
  const {body,db,user}=ctx
  const current=preferences(ctx)
  if(body.version!==current.version)reject(409,"VERSION_CONFLICT","偏好已更新，请重新读取")
  const p=body.prefs
  const object=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k))
  if(!object(p,Object.keys(current.prefs)))fail(422,"偏好无效")
  if("alerts" in p){
    if(!object(p.alerts,Object.keys(defaults.alerts)))fail(422,"站点无效")
    Object.values(p.alerts).forEach(v=>bool(v))
  }
  if("docking" in p&&!object(p.docking,sites))fail(422,"吸附站点无效")
  const prefs={...current.prefs,...p,alerts:{...current.prefs.alerts,...p.alerts},docking:{}}
  for(const site of sites){
    const patch=p.docking?.[site]
    if(patch!==undefined&&!object(patch,profileKeys))fail(422,"吸附设置无效")
    const profile={...current.prefs.docking[site],...patch}
    // Older panels submit all their fields even if only the theme changed.
    for(const key of ["side","background"]){
      if(!patch&&key in p&&p[key]!==current.prefs[key])profile[key]=p[key]
    }
    validateOptions(profile,profileKeys)
    prefs.docking[site]=profile
  }
  validateOptions(prefs,["side","background","size","position","newest"])
  for(const k of ["alertsEnabled","safe","merge","sound"])bool(prefs[k])
  if(!Array.isArray(prefs.types)||!prefs.types.length||new Set(prefs.types).size!==prefs.types.length||
    prefs.types.some(t=>typeof t!=="string"||!Object.hasOwn(kinds,t)))fail(422,"请至少选择一种有效提醒")
  for(const [k,values] of Object.entries({window:[5,15,60],chain:["all","solana","bsc","ethereum","xlayer"],theme:Object.keys(skinNames)})){
    if(!values.includes(prefs[k]))fail(422,"选项无效")
  }
  integer(prefs.max,1,5)
  integer(prefs.seconds,0,60)
  integer(prefs.threshold,2,50)
  db.query("INSERT OR REPLACE INTO prefs VALUES(?,?,?)").run(user.id,current.version+1,JSON.stringify(prefs))
  return preferences(ctx)
}
export function access(ctx){
  const {db,user,path,body,method,now}=ctx
  if((ctx.config?.features?.quota===false||method!=="GET"&&ctx.config?.features?.groups===false)&&/^\/(sources|source-requests)(\/|$)/.test(path))
    reject(503,"FEATURE_DISABLED","个人来源暂停服务")
  if(method==="GET"){
    if(path==="/me"){
      const state=snapshot(ctx)
      const bot=service(db,"bot")
      const active=period(db,state.user,now)
      return {id:user.id,name:user.name,role:user.role,vip:state.quota.plan!=="free",expiresAt:active.until,
        planName:planNames[state.quota.plan],next:active.next,
        quota:state.quota,monitoring:state.monitoring,accessVersion:state.accessVersion,bot,reception:reception(ctx.config,bot,now),market:service(db,"market")}
    }
    if(path==="/sources"){
      const state=snapshot(ctx)
      const params=ctx.url?.searchParams
      const q=params?.get("q")?.trim().toLowerCase()??""
      const visibility=params?.get("visibility")||"all"
      const status=params?.get("status")||"all"
      const items=state.items.filter(s=>(visibility==="all"||visibility===s.visibility)&&s.name.toLowerCase().includes(q)&&
        (status==="all"||status===s.state||status===(s.enabled?"enabled":"disabled"))).map(({chat_id,since,...safe})=>{
        if(!safe.owner)return safe
        const grant=db.query("SELECT s.id,s.name,s.enabled,g.expires_at expiresAt FROM sources s JOIN public_grants g ON g.source_id=s.id WHERE s.chat_id=? AND s.revoked_at IS NULL AND g.expires_at>? AND g.alias=s.name AND g.approved_at<=? AND g.policy='anonymous-v1'").get(chat_id,now,now)
        return {...safe,grant}
      })
      return {items,quota:state.quota,accessVersion:state.accessVersion}
    }
    if(path==="/preferences")return preferences(ctx)
    if(path==="/source-requests")return {items:db.query("SELECT id,name,(SELECT reason FROM decisions WHERE request_id=requests.id) reason,CASE WHEN status='binding' AND expires_at<=? THEN 'expired' ELSE status END status FROM requests WHERE user_id=? ORDER BY created_at DESC").all(now,user.id)}
  }
  if(method==="PATCH"&&path==="/preferences")return db.transaction(()=>save(ctx)).immediate()
  if(method==="POST"&&path==="/source-requests"){
    const key=id(),bindCode=id().replaceAll("-","")
    db.query("INSERT INTO requests VALUES(?,?,?,'binding',?,?,NULL,?)").run(key,user.id,label(body.name),hash(bindCode),now+900000,now)
    audit(db,user.id,"apply",key)
    return {id:key,bindCode}
  }
  const match=path.match(/^\/sources\/([^/]+)\/(monitor|subscription)$/)
  if(method==="PUT"&&match)return db.transaction(()=>{
    const state=snapshot(ctx)
    const s=state.items.find(x=>x.id===match[1])
    const subscribe=match[2]==="subscription"
    if(!s||subscribe&&s.visibility!=="public")reject(404,"SOURCE_UNAVAILABLE","来源不可用")
    if(state.user.disabled||state.user.role!=="user")fail(403,"当前无权限")
    const enabled=bool(body.enabled)
    if(!subscribe&&ctx.req?.method==="PUT"&&body.version===undefined)reject(409,"VERSION_CONFLICT","请重新读取来源版本")
    const result=(view,item)=>({ok:true,sourceId:item.id,enabled:item.enabled,subscribed:item.subscribed,state:item.state,
      version:item.version,quota:view.quota,accessVersion:view.accessVersion})
    if(!!enabled===(subscribe?s.subscribed:s.enabled))return result(state,s)
    if(body.version!==undefined&&body.version!==s.version)reject(409,"VERSION_CONFLICT","来源已更新，请重新读取")
    if(enabled&&(subscribe?state.quota.plan==="free":!s.allowed))reject(403,"MEMBER_REQUIRED","当前无权限，请重新验证")
    if(enabled&&s.visibility==="private"&&!state.quota.remaining)
      reject(409,"QUOTA_FULL","监控额度已满",{quota:state.quota})
    db.query("INSERT OR REPLACE INTO monitors VALUES(?,?,?,?,?)").run(user.id,s.id,enabled,subscribe?enabled:Number(s.subscribed),now)
    bump(db,user.id)
    audit(db,user.id,match[2]+"."+enabled,s.id)
    const updated=snapshot(ctx)
    return result(updated,updated.items.find(item=>item.id===s.id))
  }).immediate()
  const revoke=path.match(/^\/grants\/([^/]+)\/revoke$/)
  if(method==="POST"&&revoke){
    const s=db.query("SELECT s.* FROM sources s JOIN chats c ON s.chat_id=c.id WHERE s.id=? AND c.owner_id=? AND s.revoked_at IS NULL").get(revoke[1],user.telegram_id)
    if(!s)fail(404,"来源不可用")
    if(s.visibility==="private"){
      db.query("UPDATE chats SET revoked_at=? WHERE id=?").run(now,s.chat_id)
      db.query("UPDATE sources SET revoked_at=?,enabled=0 WHERE chat_id=?").run(now,s.chat_id)
    }else db.query("UPDATE sources SET revoked_at=?,enabled=0 WHERE id=?").run(now,s.id)
    audit(db,user.id,"owner.revoke",s.id)
    bump(db)
    return {ok:true}
  }
}
