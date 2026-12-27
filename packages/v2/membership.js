import {audit,bump,fail,id,integer,label} from "./lib.js"
import {endOfTerm} from "./billing.js"
import {paidPlan,period} from "./plans.js"
import {snapshot} from "./quota.js"

// Apply, preview and refund share one time model. Never overwrite a queued term implicitly.
function proposed(current,mode,plan,days,now,cycle) {
  if (mode==="revoke" && days===0) return {plan:"free",from:0,until:0,next:null}
  paidPlan(plan)
  if(!cycle)integer(days,1,3650)
  if (!["extend","reset"].includes(mode)) fail(422,"请选择追加或重设权益")
  const from=current.from || now
  const until=start=>endOfTerm(start,cycle??{days})
  if (mode==="reset" || current.plan==="free") return {plan,from,until:until(now),next:null}
  if (current.next && current.next.plan!==plan) fail(409,"已有待切换权益，请先核对下一期")
  if (current.plan===plan) return {...current,until:until(current.until)}
  return {...current,next:{plan,until:until(current.next?.until??current.until)}}
}

export function preview(ctx,userId,change) {
  const {db,now}=ctx
  const user=db.query("SELECT * FROM users WHERE id=? AND role='user'").get(userId)
  if(!user)fail(404,"用户不存在")
  if(user.disabled && change.mode!=="revoke")fail(409,"账号已停用")
  if(change.version!=null && change.version!==user.version)fail(409,"账号已变化，请重新读取")
  const current=period(db,user,now)
  const result=proposed(current,change.mode,change.plan,change.days,now,change.cycle)
  const limit=db.query("SELECT capacity FROM quota_plans WHERE plan=?").get(result.next?.plan??result.plan).capacity
  const rows=db.query(`SELECT s.name FROM monitors m JOIN sources s ON s.id=m.source_id
    WHERE m.user_id=? AND m.enabled AND s.visibility='private' ORDER BY m.since,s.id`).all(userId)
  const devices=db.query("SELECT count(*) n FROM sessions WHERE user_id=? AND revoked_at IS NULL AND expires_at>?").get(userId,now).n
  return {current,result,limit,devices,version:user.version,paused:rows.slice(limit).map(r=>r.name)}
}

function persist(ctx,userId,change,current,result) {
  const {db,now}=ctx
  const user=db.query("SELECT * FROM users WHERE id=?").get(userId)
  const before=snapshot({...ctx,user})
  db.query("UPDATE users SET vip_from=?,vip_until=? WHERE id=?").run(result.from,result.next?.until??result.until,userId)
  db.query("INSERT OR REPLACE INTO plan_terms VALUES(?,?,?,?)")
    .run(userId,result.plan,result.next?.plan??null,result.next?result.until:null)
  db.query("INSERT INTO entitlements(user_id,at,actor,kind,ref,reason,prior,result) VALUES(?,?,?,?,?,?,?,?)")
    .run(userId,now,ctx.user?.id??"system",change.mode,change.ref,change.reason,JSON.stringify(current),JSON.stringify(result))
  bump(db,userId)
  const after=snapshot({...ctx,user})
  return {vip:after.quota.plan!=="free",expiresAt:result.until,next:result.next,version:after.user.version,
    quota:after.quota,accessVersion:after.accessVersion,affected:[...before.affected,...after.affected]}
}

export function grant(ctx,userId,change) {
  if(!ctx.db.inTransaction) return ctx.db.transaction(()=>grant(ctx,userId,change)).immediate()
  const {current,result}=preview(ctx,userId,change)
  return persist(ctx,userId,change,current,result)
}

export function manual(ctx,userId,simulate=false) {
  const input=ctx.body
  const days=integer(input.days,0,3650)
  const legacy=!ctx.req && input.mode===undefined && input.plan===undefined
  const change={days,mode:legacy?(days?"reset":"revoke"):input.mode,
    plan:legacy?"vip":input.plan,version:input.version}
  if(simulate)return preview(ctx,userId,change)
  if(!legacy && !Number.isSafeInteger(change.version))fail(409,"请先预览并核对版本")
  const reason=legacy?"兼容调用":label(input.reason,160)
  const result=grant(ctx,userId,{...change,reason,ref:"manual:"+id()})
  audit(ctx.db,ctx.user.id,"users.entitlements."+change.mode,userId)
  return result
}

// Automatic reversal is safe only while the original term is still intact.
export function reverse(ctx,order) {
  const entry=ctx.db.query("SELECT * FROM entitlements WHERE user_id=? ORDER BY seq DESC LIMIT 1").get(order.user_id)
  if(entry?.ref!=="order:"+order.id)return false
  const user=ctx.db.query("SELECT * FROM users WHERE id=?").get(order.user_id)
  const current=period(ctx.db,user,ctx.now)
  const result=JSON.parse(entry.result)
  if(current.until!==result.until||current.plan!==result.plan||current.next?.until!==result.next?.until)return false
  const prior=JSON.parse(entry.prior)
  if(prior.plan!=="free"&&prior.until<=ctx.now)return false
  persist(ctx,user.id,{mode:"refund",ref:"refund:"+order.id,reason:"已确认全额退款"},current,prior)
  return true
}

export function history(db,userId) {
  return db.query("SELECT at,kind,result FROM entitlements WHERE user_id=? ORDER BY seq DESC LIMIT 20").all(userId)
    .map(row=>({...row,result:JSON.parse(row.result)}))
}
