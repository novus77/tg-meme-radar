import {period} from "./plans.js"
import {audit,bump,hash,service} from "./lib.js"

export const vip=({user,now})=>!user.disabled&&user.vip_from<=now&&user.vip_until>now

export function reject(status,code,message,details){
  throw Object.assign(new Error(message),{status,code,...details})
}

// Callers changing a switch or entitlement hold the same transaction across both reads.
export function snapshot(ctx){
  const {db,now,config}=ctx
  if(!db.inTransaction)return db.transaction(()=>snapshot(ctx)).immediate()
  const user=db.query("SELECT * FROM users WHERE id=?").get(ctx.user.id)
  const paid=vip({user,now})
  const plan=paid?period(db,user,now).plan:"free"
  const limit=db.query("SELECT capacity FROM quota_plans WHERE plan=?").get(plan).capacity
  const paused=config?.features?.quota===false||!!user.disabled
  const online=service(db,"bot")
  const rows=db.query(`SELECT s.*,c.owner_id,c.consent_at,c.bot_ok,m.valid,m.valid_until,m.since member_start,
    p.enabled monitor,p.subscribed,p.since monitor_start,coalesce(v.version,1) version,v.reason pause,r.attempts,r.cause,r.stage,r.next_at
    FROM sources s JOIN chats c ON s.chat_id=c.id
    LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=$uid
    LEFT JOIN monitors p ON p.source_id=s.id AND p.user_id=$uid
    LEFT JOIN monitor_state v ON v.source_id=s.id AND v.user_id=$uid
    LEFT JOIN monitor_retry r ON r.user_id=$uid AND r.source_id=s.id AND r.proof=m.valid_until
    WHERE s.revoked_at IS NULL AND c.revoked_at IS NULL AND c.consent_at>0 AND c.consent_at<=$now AND s.granted_at<=$now AND
    ((s.visibility='public' AND s.enabled AND c.bot_ok AND
      (($local AND NOT EXISTS(SELECT 1 FROM public_grants g WHERE g.source_id=s.id)) OR EXISTS(SELECT 1 FROM public_grants g WHERE g.source_id=s.id AND g.expires_at>$now AND g.alias=s.name AND g.approved_at<=$now AND g.policy='anonymous-v1'))) OR (s.visibility='private' AND
    (m.user_id IS NOT NULL OR s.id=$demo OR c.owner_id=$owner OR EXISTS
    (SELECT 1 FROM requests WHERE user_id=$uid AND chat_id=c.id AND status='approved'))))
    ORDER BY s.visibility,p.since,s.id`).all({now,local:Number(!!config?.demo),uid:user.id,demo:config?.demo?'s6':'',owner:user.telegram_id})
  // UNIQUE(chat_id,visibility) makes each private row one distinct group.
  const affected=[]
  let used=0
  const items=rows.map(s=>{
    const pub=s.visibility==="public"
    const verified=!pub&&!!s.valid&&s.member_start<=now&&s.valid_until>now
    const subscribed=pub&&!!s.subscribed
    const blocked=!online||!s.enabled||!s.bot_ok?"来源暂停":pub?!paid?"需要会员":subscribed?"":"待订阅":verified?"":"请验证群成员身份"
    const allowed=!blocked&&!paused
    if(!pub&&s.monitor&&!paused){
      if(blocked||used>=limit){
        s.pause=!blocked?"QUOTA_FULL":verified?"SOURCE_UNAVAILABLE":"MEMBER_REQUIRED"
        db.query("UPDATE monitors SET enabled=0 WHERE user_id=? AND source_id=?").run(user.id,s.id)
        db.query("UPDATE monitor_state SET reason=? WHERE user_id=? AND source_id=?").run(s.pause,user.id,s.id)
        audit(db,user.id,"monitor.pause."+s.pause,s.id)
        affected.push(s.id)
        s.monitor=0
        s.version++
      }
      if(s.monitor)used++
    }
    const enabled=allowed&&!!s.monitor
    const reason=blocked||(s.pause==="QUOTA_FULL"?"额度调整，监控已暂停":!enabled?"未开启监控":"")
    const retry=enabled&&!pub&&s.attempts?{attempts:s.attempts,cause:s.cause,stage:s.stage,nextAt:s.next_at}:null
    return {retry,owner:!pub&&s.owner_id===user.telegram_id,id:s.id,name:s.name,visibility:s.visibility,verified,subscribed,
      reason,allowed,enabled,version:s.version,validUntil:verified?s.valid_until:null,
      state:enabled?"active":blocked?"unavailable":"paused",pauseReason:s.pause,
      nextAction:enabled?"pause":allowed?"enable":!pub&&online&&s.enabled&&s.bot_ok?"verify":pub&&paid?"subscribe":null,
      chat_id:s.chat_id,since:Math.max(s.consent_at,s.granted_at,s.monitor_start??0,(pub?user.vip_from:s.member_start)??0)}
  })
  if(affected.length){
    bump(db,user.id)
    user.version++
  }
  const quota={plan,used,limit,remaining:limit-used}
  const scope=items.filter(s=>s.enabled)
  const accessVersion=hash(JSON.stringify([user.id,user.version,user.vip_from,user.vip_until,quota,scope.map(s=>[s.id,s.since,s.version])]))
  const monitoring={
    paused:items.filter(s=>s.visibility==="private"&&!s.enabled&&s.pauseReason).length,
    retrying:items.filter(s=>s.retry?.attempts>=2).length
  }
  return {user,items,scope,accessVersion,quota,affected,monitoring}
}
