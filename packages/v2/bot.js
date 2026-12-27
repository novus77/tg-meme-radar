import {catalog,planNames,period} from "./plans.js"
import { access, preferences, quota } from "./access.js"
import { admin } from "./admin.js"
import { issueCode, telegramUser } from "./auth.js"
import { start } from "./bot-members.js"
import { audit } from "./lib.js"

export { intents } from "./bot-members.js"

const button = (text, callback_data) => ({ text, callback_data })
const reply = (text, ...rows) => ({ text, markup: { inline_keyboard: [...rows, [button("返回菜单", "menu")]] } })
const full = () => reply("名额已满，请暂停一个群或查看会员权益。", [button("我的群聊","groups"), button("会员中心","vip")])

export function privateChat(ctx, message, callback) {
  const { db, now, body } = ctx
  const from = callback?.from ?? message.from
  if (!Number.isSafeInteger(from?.id) || from.id !== message.chat.id || from.is_bot || message.sender_chat ||
    message.forward_origin || message.forward_date || message.via_bot) return
  if (callback && (!callback.id || !db.query("INSERT OR IGNORE INTO bot_callbacks VALUES(?,?)").run(callback.id, now).changes)) return
  const telegram = String(from.id)
  const text = message.text?.trim() ?? ""
  const user = db.query("SELECT * FROM users WHERE telegram_id=?").get(telegram) ??
    (!callback && from.id > 0 && /^\/start(?:@\w+)?(?: |$)/.test(text) &&
      telegramUser(ctx, {telegram, name:String(from.first_name || "").replace(/[<>\x00-\x1f]/g,"").trim().slice(0,80)}))
  if (!user || user.disabled || user.role !== "user") return { text: "请发送 /start 启动机器人，账号不可用时请联系运营。" }
  const local = { ...ctx, user, url: undefined }
  const prompt = db.query("DELETE FROM bot_redeem WHERE user_id=? AND update_id<? RETURNING *").get(user.id, body.update_id)
  const code = !callback && (text.match(/^\/redeem\s+(.+)$/)?.[1] ||
    (prompt?.expires_at > now && text && !text.startsWith("/") && text !== "菜单" ? text : null))
  try {
    return db.transaction(() => {
      if (code) {
        admin({ ...local, method:"POST", path:"/membership/redeem", body:{ code } })
        return menu(local, "vip", "兑换成功\n")
      }
      const action = callback ? callback.data : text.match(/^\/start\s+([\w-]+)$/)?.[1] ? "link:" + text.split(/\s+/)[1] :
        ({"/redeem":"redeem","/help":"help","/groups":"groups","/web":"web","/extension":"extension"})[text] ?? "menu"
      return menu(local, action || "menu")
    })()
  } catch (error) {
    if (!error.status) throw error
    if (error.code === "QUOTA_FULL") return full()
    return reply(error.status === 429 ? "请在 " + error.retryAfter + " 秒后重试。" :
      code ? "兑换失败，请检查兑换码并重新选择兑换会员。" : "操作暂不可用，请刷新菜单重试。")
  }
}

function menu(ctx, action, prefix = "") {
  const { db, user, config, now } = ctx
  const flags = config.features ?? {}
  const q = quota(ctx)
  const usage = (q.plan === "free" ? "免费版" : planNames[q.plan]+" · 到期 " + new Date(userExpiry(ctx)).toISOString().slice(0,10)) +
    " · 已用 " + q.used + " / " + q.limit + " · 剩余 " + q.remaining
  const [key, arg, version] = action.split(":")
  const devices = db.query(`SELECT id,kind,last_seen FROM sessions WHERE user_id=? AND kind IN ('web','extension')
    AND revoked_at IS NULL AND expires_at>? ORDER BY last_seen DESC`).all(user.id, now)
  const paused = () => reply("该功能已暂停。")
  if (key === "vip") return reply(prefix + usage+"\n私人群上限 · "+catalog(db).map(p=>p.name+" "+p.limit+" 群").join(" / "), [button("兑换会员","redeem"),button("我的群聊","groups")])
  if (key === "redeem") {
    db.query("INSERT OR REPLACE INTO bot_redeem VALUES(?,?,?)").run(user.id, now + 300000, ctx.body.update_id)
    return reply("请在 5 分钟内私聊发送会员兑换码。发送 /start 取消。")
  }
  if (key === "help") return reply("工作台与插件需分别领码。添加监控群时可复用或邀请普通机器人，仅处理获准群的新信号。身份失效请重新选群验证。发送 /start 返回菜单。")
  if (["web","extension","code","remove","confirm"].includes(key)) {
    const device = devices.find(d => d.id === arg)
    const target = key === "code" ? arg : device?.kind ?? key
    if (flags.codes === false || (target === "extension" && flags.extension === false)) return paused()
    if (key === "remove" || key === "confirm") {
      if (!device) return reply("设备已失效。")
      if (key === "remove") return reply("确认解除这台设备？", [button("确认解除","confirm:" + device.id)])
      db.query("UPDATE sessions SET revoked_at=? WHERE user_id=? AND id=?").run(now, user.id, device.id)
      audit(db, user.id, "device.revoke", device.id)
      return reply("已解除该设备。")
    }
    const label = target === "web" ? "工作台" : "插件"
    const owned = devices.filter(d => d.kind === target)
    if (key !== "code" && owned.length) return reply(label + "设备 · 最近活动时间 UTC",
      ...owned.slice(0,20).map(d => [button("解除 " + d.id.slice(0,6) + " · " + new Date(d.last_seen).toISOString().slice(0,16),"remove:" + d.id)]),
      [button("新增设备","code:" + target)])
    const code = issueCode(ctx, target)
    return { ...reply(label + "绑定码 " + code + "\n5 分钟内有效，仅限本人使用一次，请勿转发。",
      [button("重新生成","code:" + target)]), code:true }
  }
  if (key === "alerts") {
    const current = preferences(ctx)
    const p = arg && current.version === Number(version)
      ? access({...ctx, method:"PATCH", path:"/preferences", body:{version:current.version,prefs:{alertsEnabled:arg === "on"}}})
      : current
    return reply("提醒设置", [p.prefs.alertsEnabled ? button("关闭提醒","alerts:off:" + p.version) : button("开启提醒","alerts:on:" + p.version)])
  }
  if (["add","invite","reuse","link","groups","enable","pause"].includes(key) && flags.groups === false) return paused()
  if (key === "add") return q.remaining ? reply(usage, [button("群里已有机器人","reuse"),button("首次邀请机器人","invite")]) : full()
  if (["invite","reuse","link"].includes(key)) {
    if (!q.remaining) return full()
    const row = key === "link" ? db.query(`SELECT * FROM bot_requests WHERE id=? AND user_id=? AND telegram_id=?
      AND state='pending' AND expires_at>?`).get(arg,user.id,user.telegram_id,now) : start(ctx,key)
    if (!row) return reply("请求已失效，请重新添加。")
    const reuse = row.mode === "reuse"
    const request_chat = { request_id:row.request_id,chat_is_channel:false,request_title:true,...(reuse ? {bot_is_member:true} : {}) }
    const url = config.botUrl && !reuse ? config.botUrl + "?startgroup=true" : ""
    return {text:(reuse ? "请选择机器人已加入的群。" : "请先邀请机器人为普通成员，再在下方选择同一个群。无邀请权请联系有权限的成员。" + url) +
      "\n仅采集已获许可群的新信号，群方可联系运营撤回。选择并验证本人后将开启监控。无法选择请发 /start 重试。",
      markup:{keyboard:[[{text:"选择群聊",request_chat}],[{text:"菜单"}]],resize_keyboard:true,one_time_keyboard:true}}
  }
  if (["groups","enable","pause"].includes(key)) {
    if (key !== "groups") access({...ctx, method:"PUT", path:"/sources/" + arg + "/monitor", body:{enabled:key==="enable",version:Number(version)}})
    const list = access({...ctx,method:"GET",path:"/sources"})
    const items = list.items.filter(s => s.visibility === "private")
    const page = key === "groups" && /^\d+$/.test(arg) ? Number(arg) : 0
    const rows = items.slice(page,page+8).map(s => [button(s.name.slice(0,24) + " · " + (s.enabled ? s.retry ? "续验中 · 暂停" : "暂停" : s.allowed ? "恢复" : s.reason),
      s.allowed ? (s.enabled ? "pause:" : "enable:") + s.id + ":" + s.version : "reuse")])
    if (page + 8 < items.length) rows.push([button("下一页","groups:" + (page+8))])
    const stopped=items.filter(s=>!s.enabled&&s.pauseReason).length
    const note=stopped ? "\n"+stopped+" 个群监控中断，请核对身份和监控开关。暂停期间不补发。" : ""
    return reply("我的群聊 · " + list.quota.used + " / " + list.quota.limit + note, ...rows,[button("添加监控群","add")])
  }
  const web = devices.some(d => d.kind === "web")
  const extension = devices.some(d => d.kind === "extension")
  return { text:usage + "\n工作台" + (web?"已绑定":"未绑定") + " · 插件" + (extension?"已绑定":"未绑定"),
    markup:{inline_keyboard:[
      [button(web?"工作台设备":"绑定工作台","web"),button(extension?"插件设备":"绑定插件","extension")],
      [button("添加监控群","add"),button("我的群聊","groups")],
      [button("会员中心","vip"),button("兑换会员","redeem")],
      [button("提醒设置","alerts"),button("使用帮助","help")]
    ]} }
}

function userExpiry(ctx) {
  return period(ctx.db,ctx.db.query("SELECT * FROM users WHERE id=?").get(ctx.user.id),ctx.now).until
}
