import {fail} from "./lib.js"
import {period} from "./plans.js"
import {marketMetrics} from "./enrichment.js"
import {finance} from "./orders.js"

export function logs({db,url}) {
  const term=(url?.searchParams.get("q")??"").trim()
  const before=url?.searchParams.get("before")
  if(term.length>120 || (before!=null&&(!Number.isSafeInteger(+before)||+before<=0)))fail(422,"检索条件无效")
  const rows=db.query(`SELECT a.id,a.at,a.actor,a.action,a.target,x.request_id requestId,x.reason
    FROM audit a LEFT JOIN audit_context x ON x.audit_id=a.id
    WHERE a.id < ? AND instr(lower(a.actor||' '||a.action||' '||a.target||' '||coalesce(x.request_id,'')||' '||coalesce(x.reason,'')),lower(?))
    ORDER BY a.id DESC LIMIT 51`).all(before?+before:Number.MAX_SAFE_INTEGER,term)
  return {items:rows.slice(0,50),before:rows.length>50?rows[49].id:null}
}

export function operators(ctx,permission,base) {
  const {db,now}=ctx
  const full=permission==="full"
  const billing=full||permission==="billing"
  const review=full||permission==="review"
  const ops=full||permission==="operations"
  const auditing=full||permission==="audit"
  const accounts=db.query("SELECT id,name,disabled,version,vip_from,vip_until FROM users WHERE role='user'").all()
    .map(user=>{
      const term=period(db,user,now)
      const plan=user.disabled?"free":term.plan
      const item={id:user.id,name:user.name,disabled:!!user.disabled}
      return billing||ops?{...item,version:user.version,vip:plan!=="free",plan,expiresAt:term.until,next:term.next}:item
    })
  const sources=db.query(`SELECT s.id,s.name,s.visibility,s.enabled,s.chat_id chatId,s.revoked_at revoked,
    s.granted_at starts,c.consent_at consent,c.bot_ok bot,c.revoked_at withdrawn,g.expires_at expires,g.approved_at approved,g.alias,g.policy,
    (SELECT count(*) FROM monitors m WHERE m.source_id=s.id AND subscribed) subscribers,
    (SELECT count(*) FROM monitors m WHERE m.source_id=s.id AND enabled) switches,
    (SELECT count(*) FROM monitor_state v WHERE v.source_id=s.id AND v.reason='MEMBER_REQUIRED') reverify
    FROM sources s JOIN chats c ON s.chat_id=c.id LEFT JOIN public_grants g ON g.source_id=s.id`).all()
    .map(s=>{
      const allowed=s.visibility!=="public" || (s.expires==null?!!ctx.config.demo:s.expires>now&&s.alias===s.name&&s.approved<=now&&s.policy==="anonymous-v1")
      const granted=!!(s.revoked==null&&s.withdrawn==null&&s.consent>0&&s.consent<=now&&allowed)
      const on=!!s.enabled&&granted
      const blocked=!granted?"许可无效":!s.enabled?"来源暂停":!s.bot?"机器人不在群":!base.services.bot?"服务暂停":
        s.starts>now?"尚未生效":["stopped","interrupted","delayed"].includes(base.reception.state)?"收信异常":null
      return {...s,granted,on,available:!blocked,blocked}
    })
  const audit=auditing?logs(ctx):{items:[]}
  const metrics=ops?{...diagnostics(db,now),lookups:marketMetrics(db,now),delivery:ctx.alerts?.metrics(now)??null}:null
  const business=billing?finance(ctx):null
  return {
    permission,services:base.services,reception:base.reception,monitoring:base.monitoring,
    series:ops?base.series:[],metrics,business,
    users:billing||review?accounts:[],sources:review?sources:[],audit:audit.items,before:audit.before,
    counts:{
      ...(billing||ops?{users:accounts.length,vip:accounts.filter(row=>row.vip).length,
        plus:accounts.filter(row=>row.plan==="plus").length,professional:accounts.filter(row=>row.plan==="vip").length}:{}),
      ...(review||ops?{sources:sources.filter(row=>row.on).length,available:sources.filter(row=>row.available).length}:{}),
      ...(ops?{mentions:base.series.reduce((a,b)=>a+b,0)}:{})
    },
    requests:review?db.query(`SELECT r.id,name,CASE WHEN status='binding' AND expires_at<=? THEN 'expired' ELSE status END status,
        user_id userId,r.created_at created,r.expires_at expires,r.chat_id chatId,d.reason
        FROM requests r LEFT JOIN decisions d ON d.request_id=r.id ORDER BY created_at DESC`).all(now):[],
    permits:review?db.query(`SELECT substr(p.telegram_id,-4) suffix,p.consent_at since,p.revoked_at revoked,
      (length(p.evidence)>0) proof, c.id chatId,c.bot_ok bot FROM bot_permits p LEFT JOIN chats c ON c.telegram_id=p.telegram_id`).all():[],
    codes:billing?db.query(`SELECT c.id,c.mask,c.days,c.expires_at deadline,c.used_by userId,i.batch,coalesce(i.plan,'vip') plan,
        i.operator,i.created,i.purpose,i.redeemed,CASE WHEN c.used_by IS NOT NULL THEN 'used' WHEN c.void THEN 'void'
        WHEN c.expires_at<=? THEN 'expired' ELSE 'unused' END AS status FROM codes c LEFT JOIN code_info i ON i.code_id=c.id ORDER BY c.rowid DESC`).all(now):[],
  }
}

function diagnostics(db,now) {
  const market=db.query(`WITH active AS (
    SELECT DISTINCT chain,ca FROM mentions WHERE removed=0 AND at BETWEEN ? AND ?
    UNION SELECT chain,ca FROM quotes WHERE updated BETWEEN ? AND ?
  ) SELECT a.chain,count(*) total,count(q.cap) covered,sum(q.cap IS NULL) missing,
      sum(q.updated IS NOT NULL AND q.updated<?) stale, sum(q.dispute IS NOT NULL) conflicts,
      sum(q.icon IS NULL) noIcon,max(q.updated) latest
    FROM active a LEFT JOIN quotes q ON a.chain=q.chain AND a.ca=q.ca GROUP BY a.chain`)
    .all(now-3600000,now,now-3600000,now,now-60000)
  const bot=db.query(`SELECT max(received) latest,count(*) messages,
    round(avg(max(0,received-at))) delay FROM mentions WHERE removed=0 AND received BETWEEN ? AND ?`).get(now-3600000,now)
  const retries=db.query("SELECT cause,count(*) n,min(next_at) next FROM monitor_retry GROUP BY cause").all()
  const waiting=db.query("SELECT count(*) n FROM bot_requests WHERE state IN ('pending','pending_challenge') AND expires_at>?").get(now).n
  return {market,bot,retries,waiting}
}

export function authorize(ctx) {
  const {user,db,path,method}=ctx
  if(user?.role!=="admin"||user.disabled)fail(403,"需要管理员权限")
  const permission=db.query("SELECT permission FROM admin_roles WHERE user_id=?").get(user.id)?.permission
  if(!permission)fail(403,"无运营权限")
  if(permission==="full")return permission
  if(path.startsWith("/admin/fixed/")){
    if(method==="POST"&&path==="/admin/fixed/confirm"&&permission==="billing")return permission
    fail(403,"无固定收款操作权限")
  }
  const allows=method==="GET" ? {
    "/admin/overview":true,"/admin/reception":true,
    "/admin/users":["review","billing"].includes(permission),
    "/admin/orders":permission==="billing","/admin/sources":permission==="review",
    "/admin/audit":permission==="audit","/admin/services":permission==="operations",
  }[path] : permission===(path.startsWith("/admin/services/")?"operations":
    /^\/admin\/(codes|code-batches|orders|reviews)(\/|$)|\/(entitlements|preview)$/.test(path)?"billing":"review")
  if(!allows)fail(403,"当前管理角色无权操作")
  return permission
}
