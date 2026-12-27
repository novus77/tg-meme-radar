const el = id => document.getElementById(id)
const date = value => value ? new Date(value).toLocaleString("zh-CN", {hour12:false}) : "暂无"
const sources = {member:"成员", bot:"机器人", unknown:"匿名或代发"}
const roles = {administrator:"管理员", member:"成员", restricted:"受限", left:"已退出", kicked:"已移除", unknown:"待检查"}
function node(tag, text, cls = "") {
  const part = document.createElement(tag)
  part.className = cls
  part.textContent = text
  return part
}

function render(state) {
  const bot = state.bot
  el("phase").textContent = state.phase
  el("phase").className = state.phase === "接收中" ? "live" : ""
  el("connect").hidden = state.phase !== "未连接"
  el("session").hidden = !el("connect").hidden
  el("name").textContent = bot ? "@" + bot.username : state.phase
  el("privacy").textContent = !bot ? "" : !bot.can_join_groups ? "当前无法加入新群，请检查 BotFather 设置。" :
    bot.can_read_all_group_messages ? "群隐私模式已关闭，仍需实际验证收信。" : "隐私模式开启。普通群消息可能不可见，请检查群内角色和隐私设置。"
  el("sync").textContent = "最近成功同步 " + date(state.lastSync) + (state.lastSync && !state.groups.some(g=>g.total) ? " · 数据积累中" : "")
  el("error").textContent = (state.error || "") + (state.gapSince ? " 自 " + date(state.gapSince) + " 起曾中断，可能存在缺口。" : "")
  el("count").textContent = bot ? state.groups.filter(g => g.enabled_at).length + " 个开启 / " + state.groups.length + " 个已发现" : "未连接"
  const groups = state.groups.map(g => {
    const row = node("div", "", "item")
    const info = node("div", "")
    const left = ["left","kicked"].includes(g.role)
    const status = left ? "不可用" : !g.enabled_at ? "已暂停" : g.last_seen >= g.enabled_at ? "已收到消息" : "待验证"
    info.append(node("b",g.title),node("p", [roles[g.role] || g.role, status, "最近接收 " + date(g.last_seen*1000)].join(" · ")),
      node("p","成员 " + g.members + "　机器人 " + g.bots + "　匿名或代发 " + g.unknowns))
    const check = node("button","检查权限","secondary")
    check.onclick = () => submit({type:"check",bot:bot.id,id:g.id})
    row.append(info,check)
    if (!left) {
      const toggle = node("button",g.enabled_at ? "暂停" : "开启",g.enabled_at ? "secondary" : "")
      toggle.onclick = () => submit({type:"toggle",bot:bot.id,id:g.id,enabled:!g.enabled_at})
      row.append(toggle)
    }
    return row
  })
  el("groups").replaceChildren(...groups.length ? groups : [node("div",bot ? "等待新群事件。已加入的群可在群内向机器人发送 /start@"+bot.username : "连接后，机器人收到的群聊事件会显示在这里。","empty")])
  const signals = state.signals.map(s => {
    const row = node("div","","item")
    const info = node("div","")
    info.append(node("p",date(s.sent_at*1000)+" · "+s.title+" · "+sources[s.source]),node("code",s.addresses))
    row.append(info)
    return row
  })
  el("signals").replaceChildren(...signals.length ? signals : [node("div","暂无地址候选","empty")])
}

let previous = ""
async function refresh() {
  const text = await fetch("/state").then(r=>r.text()).catch(()=>null)
  if (!text || !text.startsWith("{")) {
    previous = ""
    el("phase").textContent = "本地服务不可用"
    el("phase").className = ""
    el("error").textContent = "已停止刷新，页面可能显示旧数据。"
    return
  }
  if (previous !== text) render(JSON.parse(text))
  previous = text
}

async function submit(action) {
  el("notice").textContent = ""
  const result = await fetch("/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action)})
    .then(r=>r.json()).catch(()=>({error:"本地请求失败，请检查服务"}))
  await refresh()
  el("notice").textContent = result.error || result.message || ""
}
el("connect").onsubmit = event => {
  event.preventDefault()
  const token = el("token").value
  el("token").value = ""
  submit({type:"connect",token})
}
el("stop").onclick = () => submit({type:"disconnect"})
refresh()
setInterval(refresh,1000)
