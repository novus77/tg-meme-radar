import {enabled,quote,resolveChain} from "./enrichment.js"
import { botId, deliver, expireCodes, lookup, ordinary, owner, present } from "./bot-api.js"
import { challenge, finish, invalidate, membership, pause, prepare, start } from "./bot-members.js"
import { privateChat } from "./bot.js"
import { timingSafeEqual } from "node:crypto"
import { scope } from "./access.js"
import { audit, bump, label, fail, hash, id, service } from "./lib.js"

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


function solana(value) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false
  const number = [...value].reduce((n, digit) => n * 58n + BigInt(alphabet.indexOf(digit)), 0n)
  return value.match(/^1*/)[0].length + (number ? Math.ceil(number.toString(2).length / 8) : 0) === 32
}

function extract(text,bare) {
  const tokens = new Map()
  for (const line of text.split(/\r?\n/)) {
    if (/\b(?:testnet|1952)\b|测试网/i.test(line) && /\bx[ -]?layer\b/i.test(line)) continue
    const labels = [...line.matchAll(/\b(bsc|bnb|eth|ethereum|x[ -]?layer)\b|币安链|以太坊/gi)]
    const chains = new Set(labels.map(match => /^x/i.test(match[0]) ? "xlayer" : /eth|以太/i.test(match[0]) ? "ethereum" : "bsc"))
    for (const match of line.matchAll(/(?<![a-zA-Z0-9])(0x[\da-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![a-zA-Z0-9])/g)) {
      const ca = match[0].startsWith("0x") ? match[0].toLowerCase() : match[0]
      const chain = ca.startsWith("0x") ? chains.size === 1 && [...chains][0] : solana(ca) && "solana"
      if (!chains.size && ca.startsWith("0x")) bare.add(ca)
      if (chain) tokens.set(chain + ":" + ca, { chain, ca })
    }
  }
  return tokens
}

function eligible(ctx,chat,at,now) {
  const db = ctx.db
  if (!chat) return false
  if (!chat.bot_ok || chat.revoked_at != null || !chat.consent_at || at < chat.consent_at ||
    !db.query(`SELECT 1 FROM sources s WHERE chat_id=? AND enabled=1 AND revoked_at IS NULL AND granted_at<=?
      AND ((visibility='public' AND (EXISTS(SELECT 1 FROM public_grants g WHERE g.source_id=s.id AND g.expires_at>? AND g.alias=s.name AND g.approved_at<=? AND g.policy='anonymous-v1')
        OR (? AND NOT EXISTS(SELECT 1 FROM public_grants g WHERE g.source_id=s.id))))
      OR (visibility='private' AND EXISTS(SELECT 1 FROM monitors p JOIN users u ON p.user_id=u.id
        JOIN members m ON m.user_id=u.id AND m.chat_id=s.chat_id WHERE p.source_id=s.id AND p.enabled
        AND NOT u.disabled AND m.valid AND m.valid_until>? AND max(m.since,p.since)<=?)))`)
      .get(chat.id, at, now, at, Number(!!ctx.config.demo), now, at)) return false
  return true
}

function record(ctx, chat, message, update, text) {
  const { db, now } = ctx
  const mid = String(message.message_id)
  const at = Math.round(message.date * 1000)
  if (!eligible(ctx,chat,at,now)) return
  if (!db.query(`INSERT INTO messages(chat_id,message_id,update_id) VALUES(?,?,?)
    ON CONFLICT(chat_id,message_id) DO UPDATE SET update_id=excluded.update_id
    WHERE messages.update_id<excluded.update_id`).run(chat.id, mid, update).changes) return
  const bare = new Set()
  const tokens = extract(text,bare)
  const actor = !message.sender_chat && message.from?.id ? message.from : null
  const name = actor ? [actor.first_name, actor.last_name].filter(Boolean).join(" ") || actor.username || "成员" : "匿名成员"
  for (const old of db.query("SELECT id,chain,ca FROM mentions WHERE chat_id=? AND message_id=? AND removed=0").all(chat.id, mid)) {
    if (tokens.delete(old.chain + ":" + old.ca)) continue
    db.query("UPDATE mentions SET removed=1,revision=revision+1,received=? WHERE id=?").run(now, old.id)
  }
  function save(token,received) {
    db.query(`INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(chat_id,message_id,chain,ca)
      DO UPDATE SET removed=0,revision=revision+1,received=excluded.received,at=excluded.at`)
      .run(id(), chat.id, mid, token.chain, token.ca, actor ? String(actor.id) : null, name, at, received)
  }
  for (const token of tokens.values()) save(token,now)
  if (!enabled(ctx)) return
  for (const token of tokens.values()) void quote(ctx,token.chain,token.ca)
  for (const ca of bare) {
    if (tokens.has("bsc:"+ca) || tokens.has("ethereum:"+ca) || tokens.has("xlayer:"+ca)) continue
    void complete(ca).catch(()=>console.warn("裸 CA 补全失败"))
  }

  async function complete(ca) {
    for (const delay of [0,3000,15000]) {
      if (delay) await Bun.sleep(delay)
      if (!current()) return
      const chain = await resolveChain(ctx,ca)
      if (!chain) continue
      // An edit or revocation may have arrived while RPC was in flight.
      const saved = db.transaction(()=>{
        if (!current()) return false
        save({ca,chain},Date.now())
        return true
      }).immediate()
      if (saved) void quote(ctx,chain,ca)
      return
    }
  }

  function current() {
    return enabled(ctx) && service(db,"bot") &&
      db.query("SELECT update_id FROM messages WHERE chat_id=? AND message_id=?").get(chat.id,mid)?.update_id === update &&
      eligible(ctx,db.query("SELECT * FROM chats WHERE id=?").get(chat.id),at,Date.now())
  }
}

function stage(ctx, request, telegram, creator) {
  const { db } = ctx
  db.query(`INSERT OR IGNORE INTO chats(id,telegram_id,owner_id,consent_at) VALUES(?,?,?,0)`).run(id(), telegram, creator)
  const chat = db.query("SELECT * FROM chats WHERE telegram_id=?").get(telegram)
  if (chat.owner_id !== creator || chat.revoked_at != null || !chat.bot_ok) return
  db.query("UPDATE requests SET chat_id=?,bind_hash=NULL WHERE id=?").run(chat.id, request)
  audit(db, creator, "binding.command", request)
  return chat.id
}

function confirm(ctx, request, chat, actor) {
  ctx.db.query("UPDATE chats SET consent_at=? WHERE id=? AND consent_at=0").run(ctx.now, chat)
  ctx.db.query("UPDATE requests SET status='pending' WHERE id=?").run(request)
  audit(ctx.db, actor, "binding.private.confirm.v1", request)
  return { status: "pending" }
}

async function webhook(ctx) {
  const { db, config, body, now } = ctx
  const secret = config.webhookSecret || (!config.demo && Bun.env.TELEGRAM_WEBHOOK_SECRET)
  const header = ctx.req.headers.get("X-Telegram-Bot-Api-Secret-Token")
  if (!secret || !header || !timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(header)))) fail(403, "Webhook 验证失败")
  const update = body.update_id
  if (!Number.isSafeInteger(update) || update < 0) fail(422, "更新编号无效")
  const bot = String(botId(ctx) || "main")
  if (db.query("SELECT 1 FROM updates WHERE bot=? AND update_id=?").get(bot, update)) return { ok: true }
  const callback = body.callback_query
  const event = body.my_chat_member || body.chat_member || body.edited_message || body.message || callback?.message
  const menu = config.features?.menu !== false
  const groups = config.features?.groups !== false
  const available = service(db, "bot") && menu
  const telegram = String(event?.chat?.id)
  const group = ["group", "supergroup"].includes(event?.chat?.type) && Number.isSafeInteger(event.chat.id)
  const text = event?.text ?? event?.caption ?? ""
  const check = available && groups && await prepare(ctx, event, group)
  const command = groups && group && body.message && typeof text === "string" && text.match(/^\/bind(?:@\w+)?\s+(\S+)\s*$/)
  const creator = String(event?.from?.id)
  const binding = command && !event.sender_chat && !event.from?.is_bot && Number.isSafeInteger(event.from?.id) && service(db, "bot") &&
    db.query("SELECT id FROM requests WHERE bind_hash=? AND status='binding' AND expires_at>?").get(hash(command[1]), now)
  const allowed = binding && await owner(ctx, telegram, creator)
  const restoring = body.my_chat_member && group && event.new_chat_member?.status === "member" &&
    db.query("SELECT 1 FROM chats WHERE telegram_id=? AND bot_ok=0 AND update_id<?").get(telegram, update)
  const restored = !restoring || (config.demo && !config.getChatMember && !config.telegram) || await ordinary(ctx, telegram)
  if (restored === null) fail(503, "等待机器人权限复核")
  const result = db.transaction(() => {
    if (!db.query("INSERT OR IGNORE INTO updates VALUES(?,?,?)").run(bot, update, now).changes) return
    const online = available && service(db, "bot")
    if (online && check) return { chat:check.row.telegram_id, reply:finish({...ctx, now:Math.max(now, Date.now())},check) }
    if (!group) {
      if (!online || event?.chat?.type !== "private" || !(callback || body.message)) return
      if (event.chat_shared) return
      const reply = privateChat(ctx,event,callback)
      if (reply) return { chat:telegram, reply, callback:callback?.id }
      return
    }
    if (callback) return
    if (/^\/verify(?:@|\s|$)/i.test(text)) return
    if (/^\/(?:start|web|extension|login|code|redeem|groups|menu)(?:@|\s|$)/i.test(text)) {
      if (online && body.message) return {chat:telegram,reply:{text:"请在机器人私聊中操作。"}}
      return
    }
    if (command) {
      if (allowed && db.query("SELECT 1 FROM requests WHERE id=? AND bind_hash=? AND status='binding' AND expires_at>?")
        .get(binding.id, hash(command[1]), now)) stage(ctx, binding.id, telegram, creator)
      return
    }
    const chat = db.query("SELECT * FROM chats WHERE telegram_id=?").get(telegram)
    if (body.my_chat_member) {
      if (event.new_chat_member?.user && String(event.new_chat_member.user.id) !== bot) return
      if (!db.query(`INSERT INTO bot_candidates VALUES(?,?,?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET
        status=excluded.status,actor=excluded.actor,update_id=excluded.update_id,at=excluded.at
        WHERE excluded.update_id>bot_candidates.update_id`).run(telegram,event.new_chat_member?.status ?? "unknown",event.from ? creator : null,update,now).changes) return
      invalidate(ctx,telegram,null,update,"BOT_CHANGED")
      if (!chat || chat.revoked_at != null) return
      if (chat.update_id >= update) return
      const ok = Number(restored && event.new_chat_member?.status === "member")
      db.query("UPDATE chats SET bot_ok=?,update_id=? WHERE id=?").run(ok, update, chat.id)
      if (ok === chat.bot_ok) return
      if (!ok) pause(ctx,chat.id)
      if (ok && chat.consent_at) db.query("UPDATE chats SET consent_at=? WHERE id=?").run(now, chat.id)
      if (ok) bump(db)
      audit(db, bot, ok ? "bot.restored" : "bot.paused", chat.id)
      return
    }
    if (body.chat_member || event.left_chat_member || event.new_chat_members) {
      // Service messages can end a lease, but can never grant a new one.
      if (body.chat_member && present(event.old_chat_member) && present(event.new_chat_member)) return
      const affected = body.chat_member ? [event.new_chat_member?.user] : event.left_chat_member ? [event.left_chat_member] : event.new_chat_members
      for (const member of affected) {
        if (!Number.isSafeInteger(member?.id)) continue
        invalidate(ctx,telegram,String(member.id),update)
        if (!chat || chat.revoked_at != null) continue
        const known=db.query("SELECT u.id FROM users u JOIN members m ON m.user_id=u.id WHERE u.telegram_id=? AND m.chat_id=?").get(String(member.id),chat.id)
        if (known) membership(ctx,known.id,chat.id,false,update)
      }
      return
    }
    if (!chat || chat.revoked_at != null || event.from?.is_bot && !event.sender_chat) return
    if (service(db, "bot") && Number.isSafeInteger(event.message_id) && Number.isSafeInteger(event.date) &&
      typeof text === "string" && update > chat.update_id) record(ctx, chat, event, update, text)
  }).immediate()
  if (result?.reply) await deliver(ctx,result.chat,result.reply,result.callback)
  return { ok: true }
}

export async function ingest(ctx) {
  if (ctx.method !== "POST") return
  const { db, path, body, user, config, now } = ctx
  if (config.features?.quota === false) fail(503,"监控服务维护中")
  if (path === "/telegram/webhook") return webhook(ctx)
  if (config.features?.groups === false && /^\/(sources|bindings|invites)\//.test(path)) fail(503,"群接入暂停")
  if(path.startsWith("/invites/")){
    if(!service(db,"bot"))fail(503,"机器人暂停中")
    const join=path==="/invites/join"
    const row=db.query(`SELECT s.id,c.id chat,c.telegram_id,c.update_id,c.owner_id,i.digest,m.update_id member_update
      FROM sources s JOIN chats c ON c.id=s.chat_id LEFT JOIN invites i ON i.source_id=s.id
      LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=?
      WHERE s.visibility='private' AND s.enabled AND c.bot_ok AND c.revoked_at IS NULL AND s.revoked_at IS NULL
      AND ${join?"i.digest=? AND i.expires_at>?":"s.id=? AND c.owner_id=?"}`)
      .get(user.id,join?hash(label(body.code,64)):path.slice(9),join?now:user.telegram_id)
    if(!row)fail(404,"接入码或来源不可用")
    if(!join){
      if(!config.demo&&!await owner(ctx,row.telegram_id,user.telegram_id))fail(403,"需要群主身份")
      const code=id().replaceAll("-","")
      db.query("INSERT OR REPLACE INTO invites VALUES(?,?,?)").run(row.id,hash(code),now+900000)
      audit(db,user.id,"invite.create",row.id)
      return {sourceId:row.id,code,expiresAt:now+900000}
    }
    const valid=config.demo?row.member_update!=null||row.chat==="c1"&&user.id==="u2":
      await ordinary(ctx,row.telegram_id) && present(await lookup(ctx,row.telegram_id,user.telegram_id))
    if(!valid)fail(403,"未能核实在群身份，请联系群主")
    return db.transaction(()=>{
      const at=Date.now()
      if(!service(db,"bot")||!db.query(`SELECT 1 FROM invites i JOIN sources s ON s.id=i.source_id
        JOIN chats c ON c.id=s.chat_id LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=?
        WHERE i.digest=? AND i.expires_at>? AND c.bot_ok AND c.update_id=? AND m.update_id IS ?
        AND c.revoked_at IS NULL AND s.revoked_at IS NULL AND s.enabled`)
        .get(user.id,row.digest,at,row.update_id,row.member_update))fail(409,"接入状态已变化，请重新验证")
      return membership({...ctx,now:at},user.id,row.chat,true)
    })()
  }
  const distribution = path.match(/^\/distribution\/([^/]+)$/)
  if (distribution) {
    const s = db.query(`SELECT s.*,c.owner_id,c.telegram_id FROM sources s JOIN chats c ON c.id=s.chat_id
      WHERE s.id=? AND s.visibility='private' AND c.owner_id=? AND s.enabled=1 AND c.bot_ok=1
      AND c.revoked_at IS NULL AND s.revoked_at IS NULL`).get(distribution[1],user.telegram_id)
    if (!s) fail(404,"来源不可用")
    const name = label(body.name)
    if (name === s.name || body.policy !== "anonymous-v1") fail(422,"请使用独立别名并确认匿名分发范围")
    if (!config.demo && !await owner(ctx,s.telegram_id,user.telegram_id)) fail(403,"请群主本人授权")
    return db.transaction(()=>{
      if (!db.query(`SELECT 1 FROM chats c JOIN sources s ON s.chat_id=c.id JOIN users u ON u.telegram_id=c.owner_id
        WHERE s.id=? AND c.bot_ok AND s.enabled AND c.revoked_at IS NULL AND s.revoked_at IS NULL
        AND u.id=? AND NOT u.disabled`).get(s.id,user.id)) fail(409,"身份或采集许可已变化")
      const prior=db.query("SELECT s.id,s.revoked_at,g.expires_at FROM sources s LEFT JOIN public_grants g ON g.source_id=s.id WHERE s.chat_id=? AND s.visibility='public'").get(s.chat_id)
      if (prior && prior.revoked_at==null && (prior.expires_at??Infinity)>now) fail(409,"已存在分发许可")
      const key=prior?.id??id()
      db.query(`INSERT INTO sources VALUES(?,?,?,'public',0,?,NULL) ON CONFLICT(id)
        DO UPDATE SET name=excluded.name,enabled=0,granted_at=excluded.granted_at,revoked_at=NULL`).run(key,s.chat_id,name,now)
      db.query("INSERT OR REPLACE INTO public_grants VALUES(?,?,?,?,?,?)").run(key,user.id,name,now,now+30*86400000,body.policy)
      audit(db,user.id,"distribution.anonymous-v1",key)
      bump(db)
      return {id:key,status:"pending"}
    })()
  }
  const verify = path.match(/^\/sources\/([^/]+)\/verify$/)
  const binding = path.match(/^\/bindings\/([^/]+)\/confirm$/)
  if (!verify && !binding && !["/demo/bind", "/demo/leave", "/demo/signal"].includes(path)) return
  if (!config.demo && path.startsWith("/demo/")) fail(404, "不可用")
  if (!user || user.disabled || user.role !== "user") fail(403, "需要用户身份")
  if (path !== "/demo/leave" && !service(db, "bot")) fail(503, "机器人暂停中")

  if (binding || path === "/demo/bind") {
    const key = binding ? binding[1] : body.requestId
    if (typeof key !== "string") fail(422, "申请编号无效")
    const request = db.query(`SELECT r.*,c.owner_id,c.telegram_id FROM requests r LEFT JOIN chats c ON c.id=r.chat_id
      WHERE r.id=? AND r.status='binding' AND r.expires_at>?`).get(key, now)
    if (!request || !user.telegram_id) fail(404, "申请不可用")
    if (!binding) {
      if (request.user_id !== user.id || request.chat_id || !request.bind_hash) fail(404, "申请不可用")
      return db.transaction(() => {
        const chat = stage(ctx, key, "demo-" + id(), user.telegram_id)
        return confirm(ctx, key, chat, user.id)
      })()
    }
    if (request.owner_id !== user.telegram_id || !await owner(ctx, request.telegram_id, user.telegram_id)) fail(403, "需要群主确认")
    return db.transaction(() => {
      if (!db.query(`SELECT 1 FROM requests r JOIN chats c ON r.chat_id=c.id
        WHERE r.id=? AND r.status='binding' AND c.bot_ok=1 AND c.revoked_at IS NULL AND c.owner_id=?`)
        .get(key, user.telegram_id)) fail(409, "授权状态已变化")
      return confirm(ctx, key, request.chat_id, user.id)
    })()
  }

  if (path === "/demo/signal") {
    const source = scope(ctx).find(item => item.id === body.sourceId)
    if (!source) fail(404, "来源不可用")
    if (typeof body.ca !== "string" || !["solana", "ethereum", "bsc", "xlayer"].includes(body.chain) ||
      !(body.chain === "solana" ? solana(body.ca) : /^0x[\da-fA-F]{40}$/.test(body.ca))) fail(422, "链或地址无效")
    const chat = db.query("SELECT * FROM chats WHERE id=?").get(source.chat_id)
    db.transaction(() => record(ctx, chat, {
      message_id: id(), date: now / 1000, from: { id: user.telegram_id, first_name: user.name }
    }, 0, body.chain + " " + body.ca))()
    return { ok: true }
  }

  const source = verify ? verify[1] : body.sourceId
  if (typeof source !== "string") fail(422, "来源编号无效")
  const chat = db.query(`SELECT c.*,m.update_id AS member_update FROM sources s JOIN chats c ON c.id=s.chat_id
    LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=?
    WHERE s.id=? AND s.visibility='private' AND s.enabled=1 AND s.revoked_at IS NULL AND c.revoked_at IS NULL
    AND (m.user_id IS NOT NULL OR (?=1 AND s.id='s6') OR c.owner_id=? OR EXISTS
      (SELECT 1 FROM requests r WHERE r.chat_id=c.id AND r.user_id=? AND r.status='approved'))`)
    .get(user.id, source, Number(!!config.demo), config.demo ? null : user.telegram_id, user.id)
  if (!chat || !user.telegram_id) fail(404, "来源不可用")
  if (!verify) return db.transaction(() => membership(ctx, user.id, chat.id, false))()
  if (!chat.bot_ok) fail(503, "请确认机器人以普通成员身份在群内，再从机器人重新选群")
  const simulated = config.demo && !config.getChatMember && !config.telegram
  let failure
  const check = {...ctx, onCheckError(value){failure=value}}
  const self = simulated || await ordinary(check, chat.telegram_id)
  const valid = simulated || (self ? present(await lookup(check,chat.telegram_id,user.telegram_id)) : null)
  const at = simulated ? now : Math.max(now, Date.now())
  const result = db.transaction(() => {
    if (!db.query(`SELECT 1 FROM chats c LEFT JOIN members m ON m.chat_id=c.id AND m.user_id=?
      WHERE c.id=? AND c.update_id=? AND c.bot_ok=1 AND c.revoked_at IS NULL AND m.update_id IS ? AND EXISTS (SELECT 1 FROM sources WHERE id=? AND enabled=1 AND revoked_at IS NULL) AND EXISTS (SELECT 1 FROM users WHERE id=? AND disabled=0)`)
      .get(user.id, chat.id, chat.update_id, chat.member_update,source,user.id) || !service(db, "bot")) fail(409, "授权状态已变化")
    if (ctx.renew) {
      // A response may race a manual pause, a fresh proof or a leave notification.
      if (!db.query(`SELECT 1 FROM members m JOIN monitors p ON p.user_id=m.user_id
        JOIN monitor_state v ON v.user_id=p.user_id AND v.source_id=p.source_id
        WHERE m.user_id=? AND m.chat_id=? AND m.valid AND m.valid_until=? AND m.valid_until>?
        AND p.source_id=? AND p.enabled AND v.version=?`)
        .get(user.id,chat.id,ctx.renew.proof,at,source,ctx.renew.version)) return { verified:false }
      if (failure && failure.cause !== "denied") {
        const delay = Math.max(15, Math.min(60,15 * 2 ** ctx.renew.attempts),failure.retry)
        const next = Math.min(ctx.renew.proof, at + delay * 1000)
        db.query("INSERT OR REPLACE INTO monitor_retry VALUES(?,?,?,?,?,?,?)")
          .run(user.id,source,ctx.renew.proof,failure.stage,failure.cause,ctx.renew.attempts+1,next)
        audit(db,user.id,"renew."+failure.stage+"."+failure.cause,source)
        return {verified:false,retrying:true,limited:failure.cause==="rate_limit"}
      }
      if (!valid) audit(db,user.id,"renew."+(failure?.stage ?? (self ? "member" : "bot"))+"."+
        (failure?.cause ?? (self===false||valid===false ? "rejected" : "unknown")),source)
      if (valid && ctx.renew.attempts) audit(db,user.id,"renew.recovered",source)
    }
    if (!ctx.renew && failure && failure.cause !== "denied")
      fail(503,"Telegram 暂时无法完成验证，请稍后重试")
    db.query("DELETE FROM monitor_retry WHERE user_id=? AND source_id=?").run(user.id,source)
    const local = {...ctx, now:at}
    invalidate(local,chat.telegram_id,self === false ? null : user.telegram_id,Number.MAX_SAFE_INTEGER)
    if (self === false) pause(local,chat.id)
    const proof = membership(local, user.id, chat.id, valid === true)
    if (self && valid == null && !ctx.renew && config.features?.menu !== false && (config.botUrl || config.telegram)) {
      const row = start(local,"verify")
      return {...proof, state:"pending_challenge", reply:challenge(local,row,chat.telegram_id,null)}
    }
    return proof
  }).immediate()
  if (result.reply) {
    const sent = await deliver(ctx,user.telegram_id,result.reply)
    if (!sent) throw Object.assign(new Error("无法发送验证，请先私聊机器人"),{status:503,code:"TELEGRAM_UNAVAILABLE"})
    return { verified:false, state:result.state }
  }
  if (self === false && !ctx.renew) fail(503, "请检查机器人普通成员身份及隐私设置")
  if (self === null && !ctx.renew)
    throw Object.assign(new Error("暂时无法复核机器人，请稍后重试"), {status:503,code:"TELEGRAM_UNAVAILABLE"})
  return result
}

// Only active monitors need renewal. An expired proof never reopens a monitor.
const renewing = new WeakSet()
export async function renewMembers(db,config){
  if(renewing.has(db))return
  renewing.add(db)
  try {
    await renewDue(db,config)
  } finally {
    renewing.delete(db)
  }
}

async function renewDue(db,config){
  const now=Date.now()
  if(config.features?.quota === false || !service(db,"bot"))return
  if (config.features?.menu !== false) await expireCodes(db,config,now)
  if(config.features?.groups === false || config.demo && !config.getChatMember && !config.telegram)return
  // Expire even when there is no active browser polling /me.
  db.transaction(()=>{
    const expired=db.query(`SELECT m.user_id,m.chat_id FROM members m
      JOIN sources s ON m.chat_id=s.chat_id AND s.visibility='private'
      JOIN monitors p ON p.source_id=s.id AND p.user_id=m.user_id AND p.enabled
      WHERE m.valid AND m.valid_until<=?`).all(now)
    for(const row of expired) membership({db,now},row.user_id,row.chat_id,false)
  }).immediate()
  const due=db.query(`SELECT u.*,s.id source,m.valid_until proof,v.version monitor_version,coalesce(r.attempts,0) attempts FROM members m
    JOIN users u ON m.user_id=u.id JOIN sources s ON m.chat_id=s.chat_id
    JOIN monitors p ON p.user_id=u.id AND p.source_id=s.id JOIN chats c ON c.id=s.chat_id
    JOIN monitor_state v ON v.user_id=u.id AND v.source_id=s.id
    LEFT JOIN monitor_retry r ON r.user_id=u.id AND r.source_id=s.id AND r.proof=m.valid_until
    WHERE (r.next_at IS NULL OR r.next_at<=?) AND m.valid=1 AND m.valid_until>? AND m.valid_until<=? AND u.disabled=0 AND p.enabled
    AND s.visibility='private' AND s.enabled=1 AND s.revoked_at IS NULL AND c.bot_ok AND c.revoked_at IS NULL
    ORDER BY m.valid_until`).all(now,now,now+90000)
  for(let i=0;i<due.length;i+=12){
    const checks=new Map()
    const results=await Promise.all(due.slice(i,i+12).map(user=>{
      if(user.proof<=Date.now())return
      const renew={proof:user.proof,version:user.monitor_version,attempts:user.attempts,checks}
      return ingest({db,config,user,renew,method:"POST",path:"/sources/"+user.source+"/verify",now:Date.now()})
        .catch(error=>{if(!error.status)throw error})
    }))
    if(results.some(result=>result?.limited))break
  }
}
