import { audit } from "./lib.js"

export function botId(ctx) {
  return ctx.config.botId || (!ctx.config.demo && !ctx.config.telegram && !ctx.config.getChatMember && Bun.env.TELEGRAM_BOT_TOKEN?.split(":")[0])
}

async function call(config, method, params) {
  if (config.telegram) return config.telegram(method, params)
  if (config.demo || config.getChatMember || !Bun.env.TELEGRAM_BOT_TOKEN) return null
  const response = await fetch("https://api.telegram.org/bot" + Bun.env.TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
    body: JSON.stringify(params), signal: AbortSignal.timeout(5000)
  })
  const data = await response.json()
  if (response.status === 429) throw Object.assign(new Error("发送限流"), {status:429,retry:data?.parameters?.retry_after})
  if (!response.ok || !data?.ok) throw Object.assign(new Error("Telegram 请求失败"), {status:response.ok ? 503 : response.status})
  return data.ok ? data.result : null
}

// Never retain the response body, URL or token in diagnostics.
function unavailable(ctx, stage, error) {
  const status = error?.status
  const cause = status === 429 ? "rate_limit" : error?.name === "TimeoutError" || status === 408 ? "timeout"
    : !status ? "network" : status >= 500 ? "upstream" : "denied"
  ctx.onCheckError?.({stage, cause, retry: Number(error?.retry) || 0})
  return null
}

// Share only bot checks within one concurrent batch. Each user gets their own proof.
async function check(ctx, stage, key, request) {
  const shared = stage === "member" ? undefined : ctx.renew?.checks
  const pending = shared?.get(key) ?? Promise.resolve().then(request)
  shared?.set(key, pending)
  return pending.catch(error => unavailable(ctx, stage, error))
}

export async function lookup(ctx, chat, user, stage = "member") {
  const result = await check(ctx, stage, chat, () => ctx.config.getChatMember
    ? ctx.config.getChatMember(chat, user)
    : call(ctx.config, "getChatMember", { chat_id: chat, user_id: Number(user) }))
  if (!result || (result.user ? String(result.user.id) !== String(user) : !ctx.config.getChatMember)) return null
  return result
}

export async function ordinary(ctx, chat) {
  const config = ctx.config
  const bot = botId(ctx)
  if (!bot) return false
  // Legacy pilot checks getMe before it installs its membership adapter.
  if (config.getMe || config.telegram || (!config.demo && !config.getChatMember)) {
    const me = await check(ctx, "identity", "identity", () => config.getMe ? config.getMe() : call(config, "getMe", {}))
    if (!me) return null
    if (String(me.id) !== String(bot) || me.can_read_all_group_messages !== true) return false
  }
  const self = await lookup(ctx, chat, bot, "bot")
  return self ? self.status === "member" : null
}

export async function owner(ctx, chat, user) {
  if (!await ordinary(ctx, chat)) return false
  const member = await lookup(ctx, chat, user)
  if (member) return member.status === "creator"
  const list = ctx.config.getChatAdministrators
    ? await ctx.config.getChatAdministrators(chat).catch(() => null)
    : await call(ctx.config, "getChatAdministrators", { chat_id: chat }).catch(() => null)
  return Array.isArray(list) && list.some(m => m.status === "creator" && String(m.user?.id) === user)
}

export function present(member) {
  if (["creator", "administrator", "member"].includes(member?.status)) return true
  if (["left", "kicked"].includes(member?.status)) return false
  return member?.status === "restricted" ? member.is_member ?? null : null
}

// Only outbound methods retry. Never replay a webhook transaction or persist its payload.
export async function deliver(ctx, chat, reply, callback) {
  const send = async (method, params) => {
    // Do not immediately repeat a rate-limited or permanently rejected send.
    const result = await call(ctx.config, method, params).catch(error =>
      error.status >= 400 && error.status < 500 ? null : call(ctx.config, method, params).catch(() => null))
    if (!result) audit(ctx.db, "bot", "send.failed", method)
    return result
  }
  if (callback) await send("answerCallbackQuery", { callback_query_id: callback })
  if (!reply) return
  const result = await send("sendMessage", {
    chat_id: chat, text: reply.text, reply_markup: reply.markup, protect_content: true,
    link_preview_options: { is_disabled: true }
  })
  if (reply.code && result?.message_id) ctx.db.query("INSERT OR IGNORE INTO bot_code_messages VALUES(?,?,?)")
    .run(chat, result.message_id, ctx.now + 300000)
  return result
}

export async function expireCodes(db, config, now) {
  for (const row of db.query("DELETE FROM bot_code_messages WHERE expires_at<=? RETURNING *").all(now)) {
    await call(config, "editMessageText", { chat_id: row.chat, message_id: row.message_id, text: "绑定码已过期，请从菜单重新领取。" }).catch(() => null)
  }
}
