import {changeWallet,requireFixed} from "./fixed-wallet.js"
import {matchFixed} from "./fixed-match.js"
import {confirmReview} from "./fixed-review.js"
import {fulfillPending} from "./settlement.js"
import {vote} from "./reviews.js"
import {grant,manual} from "./membership.js"
import {paidPlan} from "./plans.js"
import {authorize,operators,logs} from "./ops.js"
import {finance,fulfill} from "./orders.js"
import { reception } from "./reception.js"
import { reject } from "./quota.js"
import { audit, bool, bump, fail, hash, id, integer, label, service } from "./lib.js"

const day = 86400000

export function admin(ctx) {
  const db = ctx.db
  if (ctx.method === "POST" && ctx.path === "/membership/redeem") {
    if (ctx.config?.features?.quota === false) reject(503, "FEATURE_DISABLED", "会员兑换暂停服务")
    if (!ctx.user || ctx.user.disabled || ctx.user.role !== "user") fail(403, "仅限有效个人账号")
    return db.transaction(() => {
      const value = label(ctx.body.code, 100)
      if (/^demo-/i.test(value) && !(ctx.config?.demo === true && value === "DEMO-2026")) reject(422, "CODE_INVALID", "兑换码无效")
      const code = db.query("SELECT * FROM codes WHERE digest=?").get(hash(value))
      if (!code) reject(422, "CODE_INVALID", "兑换码无效")
      if (code.void) fail(409, "兑换码已作废")
      if (code.used_by) fail(409, "兑换码已使用")
      if (code.expires_at <= ctx.now) fail(410, "兑换码已过期")
      db.query("UPDATE codes SET used_by=? WHERE id=?").run(ctx.user.id, code.id)
      const info=db.query("SELECT plan FROM code_info WHERE code_id=?").get(code.id)
      const result=grant(ctx,ctx.user.id,{mode:"extend",plan:info?.plan??"vip",days:code.days,ref:"code:"+code.id,reason:"会员码兑换"})
      db.query("UPDATE code_info SET redeemed=? WHERE code_id=?").run(ctx.now,code.id)
      audit(db, ctx.user.id, "membership.redeem", code.id)
      return result
    }).immediate()
  }
  if (!ctx.path.startsWith("/admin/")) return
  const permission=authorize(ctx)
  if(ctx.method==="POST"&&ctx.path==="/admin/fixed/wallets")return changeWallet(ctx)
  if(ctx.method==="POST"&&ctx.path==="/admin/fixed/confirm"){
    requireFixed(ctx)
    const key=label(ctx.body.evidenceId,128)
    const result=confirmReview(ctx,key,matchFixed)
    if(result.state==="matched"){
      const deposit=db.query(`SELECT d.network FROM fixed_deposits d JOIN fixed_evidence e
        ON e.deposit_id=d.id WHERE e.id=?`).get(key)
      fulfillPending({db,config:ctx.config,merchant:"fixed"},deposit.network,ctx.now)
    }
    return result
  }
  if(ctx.method==="GET"&&ctx.path==="/admin/audit")return logs(ctx)
  if(ctx.method==="GET"&&ctx.path==="/admin/orders")return finance(ctx)
  if (ctx.method === "GET" && ctx.path === "/admin/reception") {
    const status = reception(ctx.config, service(db,"bot"), ctx.now)
    if (ctx.url?.searchParams.get("monitors") === "1") return {...status, monitoring:monitoring(db,ctx.now)}
    return status
  }
  if(ctx.method==="GET"&&["/admin/users","/admin/sources","/admin/audit","/admin/services"].includes(ctx.path)){
    return {items:overview(ctx,permission)[ctx.path.split("/").at(-1)]}
  }
  if (ctx.method === "GET" && ctx.path === "/admin/overview") return db.transaction(() => overview(ctx,permission))()
  if (ctx.method !== "POST") return
  return db.transaction(()=>{
    const start=db.query("SELECT coalesce(max(id),0) n FROM audit").get().n
    const value=change(ctx)
    db.query("INSERT INTO audit_context SELECT id,?,? FROM audit WHERE id>?")
      .run(ctx.requestId??null,ctx.body.reason?.slice?.(0,160)??null,start)
    return value
  }).immediate()
}

// Count personal switches, not distinct chats. A group can serve several subscribers.
function monitoring(db, now) {
  return db.query(`WITH current AS (
    SELECT p.enabled,v.reason,r.attempts,
      c.bot_ok AND s.enabled AND m.valid AND m.valid_until>? AND p.enabled AND ? AS live
    FROM monitors p JOIN sources s ON s.id=p.source_id JOIN chats c ON c.id=s.chat_id
    JOIN users u ON u.id=p.user_id
    JOIN monitor_state v ON v.user_id=p.user_id AND v.source_id=p.source_id
    LEFT JOIN members m ON m.user_id=p.user_id AND m.chat_id=s.chat_id
    LEFT JOIN monitor_retry r ON r.user_id=p.user_id AND r.source_id=s.id AND r.proof=m.valid_until
    WHERE NOT u.disabled AND s.visibility='private' AND s.revoked_at IS NULL AND c.revoked_at IS NULL
  ) SELECT count(*) FILTER(WHERE live) active,
    count(*) FILTER(WHERE live AND attempts>=2) retrying,
    count(*) FILTER(WHERE NOT coalesce(live,0) AND (enabled OR reason IS NOT NULL)) paused
    FROM current`).get(now,Number(service(db,"bot")))
}

function overview(ctx,permission) {
  const {db,now,config}=ctx
  const series = Array(12).fill(0)
  const start = now - 3600000
  for (const row of db.query(`SELECT (at-?-1)/300000 AS bucket,count(*) AS n FROM mentions
    WHERE at>? AND at<=? AND removed=0 GROUP BY bucket`).all(start, start, now)) series[row.bucket] = row.n
  return operators(ctx,permission,{series,monitoring:monitoring(db,now),
    reception:reception(config,service(db,"bot"),now),services:{bot:service(db,"bot"),market:service(db,"market")}})
}

function change(ctx) {
  const {db,path,body,now,user,config}=ctx
  const log = (action, target) => audit(db, user.id, action, target)
  if (path === "/admin/code-batches") {
    const days = integer(body.days, 1, 3650)
    const count = integer(body.count, 1, 100)
    const plan=paidPlan(!ctx.req && !body.plan?"vip":body.plan)
    const purpose=label(!ctx.req && !body.purpose?"兼容批次":body.purpose,120)
    const batch = id()
    const codes = Array.from({ length: count }, () => {
      const codeId=batch+"-"+id()
      const code = id().replaceAll("-", "").toUpperCase()
      db.query("INSERT INTO codes(id,mask,digest,days,expires_at) VALUES(?,?,?,?,?)")
        .run(codeId, "****" + code.slice(-4), hash(code), days, now + 90 * day)
      db.query("INSERT INTO code_info VALUES(?,?,?,?,?,?,NULL)").run(codeId,batch,plan,user.id,now,purpose)
      return code
    })
    log("codes.create", batch + " " + count + "×" + days)
    return { codes }
  }

  const route = /^\/admin\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path)
  if (!route) return
  const key = route[2]
  const action = route[1] + "." + route[3]
  if (action === "codes.void") {
    if (!db.query("UPDATE codes SET void=1 WHERE id=? AND used_by IS NULL AND void=0 AND expires_at>?").run(key, now).changes)
      fail(409, "授权码不可作废")
    log(action, key)
    return { ok: true }
  }
  if(action==="users.entitlements"||action==="users.preview"){
    const result=manual(ctx,key,action==="users.preview")
    if(action==="users.preview"&&authorize(ctx)!=="full")result.paused=result.paused.map(()=>"已隐藏")
    return result
  }
  if(action==="reviews.vote")return vote(ctx,key)
  if(action==="orders.retry")return fulfill(ctx,key)
  if(action==="users.disconnect"||action==="users.invalidate"){
    if(!db.query("SELECT 1 FROM users WHERE role='user' AND id=?").get(key))fail(404,"账号不可用")
    if(action==="users.disconnect")db.query("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(now,key)
    if(action==="users.invalidate")db.query("UPDATE members SET valid=0,valid_until=? WHERE user_id=?").run(now,key)
    bump(db,key)
    log(action,key)
    return {ok:true}
  }
  if (action === "users.status") {
    const disabled = bool(body.disabled)
    const row = db.query("SELECT disabled FROM users WHERE id=? AND role='user'").get(key)
    if (!row) fail(404, "用户不存在")
    if (row.disabled === disabled) return { ok: true }
    db.query("UPDATE users SET disabled=? WHERE id=?").run(disabled, key)
    if (disabled) db.query("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(now, key)
    if (!disabled) {
      db.query("UPDATE monitors SET since=max(since,?) WHERE user_id=?").run(now, key)
      db.query("UPDATE members SET since=max(since,?) WHERE user_id=?").run(now, key)
    }
    bump(db, key)
    log(action, key + " " + disabled)
    return { ok: true }
  }
  if (action === "services.state") {
    if (!["bot", "market"].includes(key)) fail(404, "服务不存在")
    const enabled = bool(body.enabled)
    if (service(db, key) === !!enabled) return { ok: true }
    db.query("UPDATE services SET enabled=? WHERE id=?").run(enabled, key)
    if (key === "bot" && enabled) {
      db.query("UPDATE sources SET granted_at=max(granted_at,?) WHERE revoked_at IS NULL").run(now)
      db.run("UPDATE members SET valid=0")
    }
    log(action, key + " " + enabled)
    bump(db)
    return { ok: true }
  }
  if (action === "requests.decision") {
    const approve = bool(body.approve)
    const request = db.query("SELECT * FROM requests WHERE id=?").get(key)
    if (!request) fail(404, "申请不存在")
    if (request.status !== "pending") fail(409, "申请不在待审核状态")
    if (db.query("SELECT 1 FROM decisions WHERE request_id=?").get(key))
      fail(409,"该申请已有审核记录，请重新申请")
    const reason=label(body.reason??(approve?"已核对采集许可":ctx.req?"":"待补充资料"),160)
    const status = approve ? "approved" : "rejected"
    if (approve) {
      const chat = db.query("SELECT * FROM chats WHERE id=? AND consent_at>0 AND revoked_at IS NULL AND bot_ok=1").get(request.chat_id)
      if (!chat) fail(409, "缺少有效采集许可或机器人权限")
      const source = db.query("SELECT * FROM sources WHERE chat_id=? AND visibility='private'").get(chat.id)
      if (source?.revoked_at != null && chat.consent_at <= source.revoked_at) fail(409, "需要群主重新授权")
      if (!source) db.query("INSERT INTO sources(id,chat_id,name,visibility,granted_at) VALUES(?,?,?,'private',?)")
        .run(id(), chat.id, request.name, now)
      if (source?.revoked_at != null) db.query("UPDATE sources SET enabled=1,revoked_at=NULL,granted_at=? WHERE id=?").run(now, source.id)
    }
    db.query("UPDATE requests SET status=? WHERE id=?").run(status, key)
    db.query("INSERT INTO decisions VALUES(?,?,?,?)").run(key,reason,user.id,now)
    log(action, key + " " + status)
    if (approve) bump(db)
    return { ok: true }
  }
  if (!["sources.public", "sources.publication", "grants.revoke"].includes(action)) return
  const source = db.query("SELECT s.*,c.revoked_at AS revoked FROM sources s JOIN chats c ON c.id=s.chat_id WHERE s.id=?").get(key)
  if (!source) fail(404, "来源不存在")
  if (source.revoked != null || source.revoked_at != null) fail(409, "授权已撤销")
  if (action === "sources.public") {
    if (config.demo !== true) fail(403, "仅演示环境允许模拟授权")
    if (source.visibility !== "private") fail(409, "请选择私人源")
    const name = label(body.name)
    if (name === source.name) fail(422, "请提供独立公开别名")
    const result = db.query(`INSERT INTO sources(id,chat_id,name,visibility,enabled,granted_at) VALUES(?,?,?,'public',0,?)
      ON CONFLICT(chat_id,visibility) DO UPDATE SET name=excluded.name,enabled=0,granted_at=excluded.granted_at,revoked_at=NULL
      WHERE sources.revoked_at IS NOT NULL RETURNING id`).get(id(), source.chat_id, name, now)
    if (!result) fail(409, "已有公共源")
    log("sources.public.demo", result.id)
    bump(db)
    return { id: result.id }
  }
  if (action === "sources.publication") {
    const enabled = bool(body.enabled)
    if(enabled && source.visibility==="public" && (!config.demo || db.query("SELECT 1 FROM public_grants WHERE source_id=?").get(key)) &&
      !db.query("SELECT 1 FROM public_grants WHERE source_id=? AND expires_at>? AND alias=? AND approved_at<=? AND policy='anonymous-v1'").get(key,now,source.name,now))fail(409,"需要群主重新授权")
    if (enabled === source.enabled) return { ok: true }
    db.query("UPDATE sources SET enabled=?,granted_at=CASE WHEN ? THEN max(granted_at,?) ELSE granted_at END WHERE id=?")
      .run(enabled, enabled, now, key)
    log(action, key + " " + enabled)
    bump(db)
    return { ok: true }
  }
  const reason = label(body.reason, 200)
  if (source.visibility === "private") {
    db.query("UPDATE chats SET revoked_at=? WHERE id=?").run(now, source.chat_id)
    db.query("UPDATE sources SET enabled=0,revoked_at=? WHERE chat_id=? AND revoked_at IS NULL").run(now, source.chat_id)
    db.query("UPDATE members SET valid=0 WHERE chat_id=?").run(source.chat_id)
  }
  if (source.visibility === "public") db.query("UPDATE sources SET enabled=0,revoked_at=? WHERE id=?").run(now, key)
  log(action, key + " " + reason)
  bump(db)
  return { ok: true }
}
