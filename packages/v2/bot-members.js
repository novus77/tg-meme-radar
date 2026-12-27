import { randomBytes } from "node:crypto"
import { access, quota, scope } from "./access.js"
import { audit, bump, fail, hash, id, service } from "./lib.js"
import { lookup, ordinary, present } from "./bot-api.js"

export function membership(ctx, user, chat, valid, update) {
  const { db, now } = ctx
  const old = db.query("SELECT * FROM members WHERE user_id=? AND chat_id=?").get(user, chat)
  if (update != null && old && old.update_id >= update) return
  const active = old?.valid && old.valid_until > now
  const since = active && valid ? old.since : now
  const until = valid ? now + 300000 : now
  // quota_member and quota_chat clear switches on discontinuities.
  db.query(`INSERT INTO members(user_id,chat_id,valid,since,valid_until,update_id) VALUES(?,?,?,?,?,?)
    ON CONFLICT(user_id,chat_id) DO UPDATE SET valid=excluded.valid,since=excluded.since,
    valid_until=excluded.valid_until,update_id=excluded.update_id`)
    .run(user, chat, Number(valid), since, until, update ?? old?.update_id ?? 0)
  if (!!active !== valid || !!old?.valid !== valid) {
    bump(db, user)
    audit(db, user, valid ? "member.verified" : "member.invalid", chat)
  }
  return { verified: valid, since, validUntil: until }
}

export function invalidate(ctx, telegram, actor, update, reason = "MEMBER_REQUIRED") {
  ctx.db.query(`UPDATE bot_requests SET state='failed',reason=?,challenge_digest=NULL
    WHERE target_chat=? AND (? IS NULL OR telegram_id=?) AND state='pending_challenge'
    AND (selection_update IS NULL OR selection_update<?)`).run(reason, telegram, actor, actor, update)
}

export function pause(ctx, chat) {
  ctx.db.query("UPDATE chats SET bot_ok=0 WHERE id=?").run(chat)
  ctx.db.query("UPDATE members SET valid=0,valid_until=? WHERE chat_id=?").run(ctx.now, chat)
  bump(ctx.db)
}

export function start(ctx, mode) {
  if (!["invite", "reuse", "verify"].includes(mode)) fail(422, "请选择接入方式")
  const current = quota(ctx)
  if (mode !== "verify" && current.remaining <= 0)
    throw Object.assign(new Error("监控名额已满"), { status: 409, code: "QUOTA_FULL", quota: current })
  ctx.db.query(`UPDATE bot_requests SET state='cancelled',challenge_digest=NULL
    WHERE user_id=? AND state IN ('pending','pending_challenge')`).run(ctx.user.id)
  return ctx.db.query(`INSERT INTO bot_requests(id,user_id,telegram_id,mode,state,created_at,expires_at)
    VALUES(?,?,?,?,'pending',?,?) RETURNING *`).get(id(), ctx.user.id, ctx.user.telegram_id, mode, ctx.now, ctx.now + 300000)
}

export function intents(ctx) {
  if (!/^\/group-intents(?:\/[^/]+)?$/.test(ctx.path)) return
  const { db, user, path, method, config, now } = ctx
  if (!user?.telegram_id || user.disabled || user.role !== "user") fail(403, "需要个人账号")
  if (!service(db, "bot") || ["groups","quota","menu"].some(k => config.features?.[k] === false)) fail(503, "接入暂停")
  if (method === "POST" && path === "/group-intents") {
    if (!["invite","reuse"].includes(ctx.body.mode)) fail(422, "请选择接入方式")
    return view(start(ctx, ctx.body.mode), config)
  }
  if (!["GET","DELETE"].includes(method)) return
  const row = db.query("SELECT * FROM bot_requests WHERE id=? AND user_id=? AND telegram_id=?")
    .get(path.slice(15), user.id, user.telegram_id)
  if (!row) fail(404, "请求不可用")
  if (["pending","pending_challenge"].includes(row.state) && (row.expires_at <= now || method === "DELETE")) {
    row.state = row.expires_at <= now ? "expired" : "cancelled"
    db.query("UPDATE bot_requests SET state=?,challenge_digest=NULL WHERE id=?").run(row.state, row.id)
  }
  return view(row, config)
}

function view(row, config) {
  return { intentId: row.id, state: row.state, reason: row.reason, expiresAt: row.expires_at,
    botUrl: config.botUrl ? config.botUrl + "?start=" + row.id : "",
    nextAction: ({pending:"open_bot", pending_challenge:"verify", active:"view_groups"})[row.state] ?? "retry" }
}

export function challenge(ctx, row, telegram, update) {
  const token = randomBytes(16).toString("hex")
  ctx.db.query(`UPDATE bot_requests SET state='pending_challenge',challenge_digest=?,target_chat=?,selection_update=? WHERE id=?`)
    .run(hash(token), telegram, update, row.id)
  const name = ctx.config.botUrl?.split("/").pop()
  return { text: "暂时无法核验。请本人在所选群内发送以下命令，限本次请求有效期内使用，不能转发。收不到时请重新选群或联系运营。\n/verify" +
    (name ? "@" + name : "") + " " + token }
}

function permitted(ctx, telegram) {
  const chat = ctx.db.query("SELECT * FROM chats WHERE telegram_id=?").get(telegram)
  if (chat) return chat.revoked_at == null && chat.consent_at > 0 && chat.consent_at <= ctx.now &&
    ctx.db.query("SELECT 1 FROM sources WHERE chat_id=? AND visibility='private' AND enabled AND revoked_at IS NULL AND granted_at<=?").get(chat.id,ctx.now)
  return ctx.db.query("SELECT * FROM bot_permits WHERE telegram_id=? AND consent_at<=? AND revoked_at IS NULL").get(telegram, ctx.now)
}

// Read-only Telegram checks happen before the atomic update claim. Re-read the request at commit.
export async function prepare(ctx, event, group) {
  const { db, body, config, now } = ctx
  if (!body.message || !event || event.sender_chat || event.from?.is_bot || event.forward_origin ||
      event.forward_date || event.forward_from || event.via_bot || event.edit_date || !Number.isSafeInteger(event.from?.id)) return
  const actor = String(event.from.id)
  const shared = event.chat_shared
  const command = group && typeof event.text === "string" && event.text.match(/^\/verify(?:@(\w+))?\s+([a-f0-9]{32})\s*$/)
  if (command && command[1] && command[1].toLowerCase() !== config.botUrl?.split("/").pop().toLowerCase()) return
  if (!command && (group || event.chat?.type !== "private" || event.chat.id !== event.from.id ||
    !Number.isSafeInteger(shared?.chat_id) || shared.chat_id >= 0 || !Number.isSafeInteger(shared.request_id))) return
  const row = db.query(`SELECT r.* FROM bot_requests r JOIN users u ON r.user_id=u.id
    WHERE r.telegram_id=? AND u.telegram_id=? AND u.role='user' AND NOT u.disabled AND r.expires_at>?
    AND ${command ? "r.state='pending_challenge' AND r.challenge_digest=? AND r.target_chat=?" : "r.state='pending' AND r.request_id=?"}`)
    .get(actor, actor, now, ...(command ? [hash(command[2]), String(event.chat.id)] : [shared.request_id]))
  if (!row || (command && (!Number.isSafeInteger(event.message_id) || !Number.isSafeInteger(event.date) ||
    event.date < Math.floor(row.created_at / 1000) || body.update_id <= (row.selection_update ?? -1)))) return
  const telegram = String(command ? event.chat.id : shared.chat_id)
  const allowed = permitted(ctx, telegram)
  const self = allowed ? await ordinary(ctx, telegram) : null
  const member = self ? present(await lookup(ctx, telegram, actor)) : null
  return { row, telegram, self, member, command: !!command, title: shared?.title || event.chat.title }
}

export function finish(ctx, check) {
  const { db, now, body } = ctx
  const { row, telegram, self, member, command, title } = check
  const user = db.query("SELECT * FROM users WHERE id=? AND telegram_id=? AND role='user' AND NOT disabled").get(row.user_id, row.telegram_id)
  if (!user || !db.query("SELECT 1 FROM bot_requests WHERE id=? AND state=? AND expires_at>? AND challenge_digest IS ?")
    .get(row.id, row.state, now, row.challenge_digest)) return
  const local = { ...ctx, user, url:undefined }
  const stop = (reason, text) => {
    db.query("UPDATE bot_requests SET state='failed',reason=?,challenge_digest=NULL WHERE id=?").run(reason, row.id)
    audit(db, user.id, "group." + reason, row.id)
    return { text }
  }
  const permit = permitted(ctx, telegram)
  if (!permit) return stop("PERMISSION_REQUIRED", "待确认接入范围。仅采集获准群的新信号，群方可联系运营撤回。")
  const known = db.query("SELECT * FROM chats WHERE telegram_id=?").get(telegram)
  const candidate = db.query("SELECT * FROM bot_candidates WHERE telegram_id=?").get(telegram)
  if (candidate?.update_id > body.update_id || known?.update_id > body.update_id) return stop("STALE", "群状态已变化，请重新选择。")
  if (self === false) {
    if (known) pause(ctx, known.id)
    invalidate(ctx, telegram, null, body.update_id, "BOT_UNAVAILABLE")
    return stop("BOT_UNAVAILABLE", "请确认机器人在群内、仅为普通成员且已关闭隐私模式，再重新选择。")
  }
  const previous = known && db.query("SELECT update_id FROM members WHERE user_id=? AND chat_id=?").get(user.id,known.id)
  if (previous?.update_id >= body.update_id) return stop("STALE", "成员状态已变化，请重新选择。")
  if (previous && (!self || member === false || (!member && !command)))
    membership(ctx, user.id, known.id, false, body.update_id)
  if (!self) return stop("TELEGRAM_UNAVAILABLE", "暂时无法核验机器人，请稍后重新选择。")
  if (member === false) return stop("MEMBER_REQUIRED", "本人已不在群内，请入群后重试。")
  if (!member && !command) return challenge(local, row, telegram, body.update_id)
  if (row.mode !== "verify" && quota(local).remaining <= 0 &&
    !scope(local).some(s => s.visibility === "private" && s.chat_id === known?.id))
    return stop("QUOTA_FULL", "名额已满，请管理我的群聊或查看会员中心。")
  const chat = known?.id ?? id()
  if (!known) {
    db.query("INSERT INTO chats(id,telegram_id,owner_id,consent_at,update_id) VALUES(?,?,?,?,?)")
      .run(chat, telegram, permit.owner_id, permit.consent_at, candidate?.update_id ?? 0)
    db.query("INSERT INTO sources(id,chat_id,name,visibility,granted_at) VALUES(?,?,?,'private',?)")
      .run(id(), chat, String(title || "测试群").slice(0, 80), now)
  }
  if (known && !known.bot_ok) db.query("UPDATE chats SET bot_ok=1,consent_at=?,update_id=? WHERE id=?").run(now, body.update_id, chat)
  const source = db.query("SELECT * FROM sources WHERE chat_id=? AND visibility='private'").get(chat)
  membership(local, user.id, chat, true, body.update_id)
  const active = row.mode !== "verify"
  if (active) {
    const item = access({...local, method:"GET", path:"/sources"}).items.find(s => s.id === source.id)
    access({...local, method:"PUT", path:"/sources/" + source.id + "/monitor", body:{enabled:true, version:item.version}})
  }
  db.query("UPDATE bot_requests SET state=?,target_chat=?,challenge_digest=NULL,consumed_at=? WHERE id=?")
    .run(active ? "active" : "verified", telegram, now, row.id)
  audit(db, user.id, command ? "group.command" : "group.lookup", row.id)
  const q = quota(local)
  const since = db.query("SELECT since FROM monitors WHERE user_id=? AND source_id=?").get(user.id, source.id)
  return { text: source.name + (active ? " 已开启监控 · " + q.used + " / " + q.limit + "\n开始时间 " +
    new Date(since?.since ?? now).toISOString() : " 已验证，请自行开启监控。"),
    markup:{inline_keyboard:[[{text:"查看群聊",callback_data:"groups"},{text:"继续添加",callback_data:"add"}]]} }
}
