import { applySkin, entrySkin, listenForSkin, rememberLoginSkin, skinNames, skinPicker } from "./skins.js"
import { receiverView } from "./receivers.js"
import { showReception } from "./reception.js"

const paths = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  people: "M15 20v-2a6 5 0 0 0-12 0v2M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3 3 0 0 1 0 6m1 4q4 0 4 5",
  key: "M13 14a6 6 0 1 0-3-3l-8 8v3h4l2-2v-2h2zM16 7h1",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",
  world: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  bot: "M4 7h16v13H4zM12 7V3m-2 0h4M8 12v2m8-2v2M2 12v4m20-4v4",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  log: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h4",
  source: "M4 4h16v5H4zM4 15h16v5H4zM8 6.5h.1M8 17.5h.1",
  chat: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
  wallet: "M4 7h16v13H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13v3M20 11h-6v5h6M16.5 13.5h.1",
}

const pages = ["数据概览", "用户管理", "授权码管理", "群聊管理", "公共信号源", "机器人管理", "行情管理", "系统日志", "订单与权益", "收款地址"]
const titles={free:"免费版",plus:"进阶版",vip:"专业版"}
const paymentNetworks={bsc:"BSC",solana:"Solana"}
const tiers={plus:"进阶版",vip:"专业版"}
const menus={full:[0,1,8,9,2,3,4,5,6,7],billing:[0,1,8,2],review:[0,1,3,4],operations:[0,5,6],audit:[0,7]}
let receiversEnabled=false
const can=i=>(i!==9||receiversEnabled)&&menus[data.permission??"full"]?.includes(i)
function select(label,name,values,value) {
  const node=el("select","")
  node.name=name
  for(const [id,title] of Object.entries(values))node.append(new Option(title,id))
  node.value=value
  return el("label","",label,node)
}
function term(t){
  return titles[t.plan]+(t.until?" · "+time(t.until):"")+(t.next?" → "+titles[t.next.plan]+" · "+time(t.next.until):"")
}

const app = document.querySelector("#app")
const dialog = document.querySelector("dialog")
const notice = document.querySelector("#notice")
const logout = document.querySelector("#logout")
const theme = document.querySelector("#theme")
let demo = false
let localProduction = false
let fixedDemo = false
let page = 0
let data

function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  node.className = cls
  node.append(...children)
  return node
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  const path = document.createElementNS(svg.namespaceURI, "path")
  path.setAttribute("d", paths[name])
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("width", "18")
  svg.setAttribute("height", "18")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", "1.8")
  svg.setAttribute("stroke-linejoin", "round")
  svg.setAttribute("fill", "none")
  svg.append(path)
  return svg
}

function button(label, click, cls = "btn") {
  const node = el("button", cls, label)
  node.type = "button"
  node.onclick = click
  return node
}

function tag(text, cls = "") {
  return el("span", "tag " + cls, text)
}

function card(title, content, extra = "") {
  return el("section", "card", el("div", "title", el("h2", "", title), extra), content)
}

function table(headers, rows) {
  if (!rows.length) return el("p", "empty", "暂无记录")
  const header = el("tr", "", ...headers.map(name => el("th", "", name)))
  const body = rows.map(row => el("tr", "", ...row.map(value => el("td", "", value ?? "—"))))
  return el("div", "scroll", el("table", "", el("thead", "", header), el("tbody", "", ...body)))
}

async function api(path, body) {
  const response = await fetch("/api/v2" + path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal: path.startsWith("/admin/reception") ? AbortSignal.timeout(4500) : undefined,
    headers: { ...(body?{"Idempotency-Key":crypto.randomUUID()}:{}), "X-Radar-Admin": "1", "X-Radar": "v2", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (response.status === 401 || (response.status === 403 && ["/admin/overview","/admin/reception"].includes(path.split("?")[0]))) login()
  if (path.startsWith("/admin/reception") && response.status >= 500) return {state:"unavailable"}
  if (response.status === 204) return {}
  const value = await response.json()
  if (path === "/admin/fixed/wallets" && [401,403].includes(response.status) && !value.error?.includes("重新登录"))
    throw new Error((value.error || "无法保存配置") + "。请重新登录具有完整权限的管理员账号。")
  if (path === "/admin/fixed/confirm" && response.status === 409 && !value.error?.includes("刷新"))
    throw new Error((value.error || "入账核对状态已变化") + "。请刷新后重新核对。")
  if (!response.ok) throw new Error(value.error || "请求失败 " + response.status)
  return value
}

async function run(action) {
  if (app.inert) return
  app.inert = true
  logout.disabled = true
  notice.textContent = ""
  try {
    await action()
  } catch (error) {
    notice.textContent = error.message
    if (!data && !app.querySelector("button")) login()
  } finally {
    app.inert = false
    logout.disabled = false
  }
}

function login() {
  data = undefined
  page = receiversEnabled&&location.hash==="#receivers"?9:0
  logout.hidden = true
  dialog.close()
  const demoLogin = userId => run(async () => {
    await api("/auth/demo", { userId })
    await refresh()
  })
  const action = demo
    ? button("以管理员 ops 登录", () => demoLogin("ops"), "btn primary")
    : localProduction ? el("p", "", "本机 V2 未配置管理员登录。需先配置 Telegram 登录和管理员身份。")
    : button("Telegram 管理员登录", () => {
        rememberLoginSkin(entry)
        location.assign("/api/v2/auth/telegram/start")
      }, "btn primary")
  app.replaceChildren(el("section", "card login stack", el("h1", "", "管理后台"),
    el("p", "", demo ? receiversEnabled?"本机地址核验 · 隔离管理员会话 · 实收关闭":"模拟授权环境 · 独立管理员会话" : "独立管理员会话"),
    action, fixedDemo ? button("以财务 fin 登录", () => demoLogin("fin")) : "",
    button("重新检查会话", () => run(start))))
}

async function start() {
  const config = await api("/config")
  receiversEnabled = config.receivers === true
  if(receiversEnabled&&location.hash==="#receivers")page=9
  demo = config.demo === true
  localProduction = config.localProduction === true
  fixedDemo = demo && config.fixed === true
  await refresh()
}

async function refresh() {
  data = await api("/admin/overview")
  logout.hidden = false
  render(can(page)?page:0)
}

const entry = entrySkin()
document.querySelector('.navtop a').href = "/?skin=" + entry
function setAppearance(value, save = true) {
  const skin = Object.hasOwn(skinNames, value) ? value : "auto"
  theme.textContent = applySkin(skin, entry) ? "浅色" : "深色"
  document.querySelector("#skin-control").innerHTML = skinPicker(skin, entry)
  if (save) {
    try { localStorage.setItem("radar.admin.skin", skin) } catch { /* Session only. */ }
  }
}
try { setAppearance(localStorage.getItem("radar.admin.skin"), false) }
catch { setAppearance("auto", false) }
listenForSkin(setAppearance)
theme.onclick = () => setAppearance(document.body.classList.contains("dark") ? "light" : "dark")
logout.onclick = () => run(async () => {
  await api("/auth/logout", {})
  login()
})
dialog.onclose = () => {
  if (!dialog.open) dialog.replaceChildren()
}

function field(label, name, value) {
  const input = el("input", "")
  input.name = name
  input.required = true
  input.pattern = ".*\\S.*"
  if (value !== undefined) {
    input.type = "number"
    input.min = "1"
    input.value = value
  }
  return el("label", "", label, input)
}

function change(label, path, detail, payload, fields = [], cls = "btn") {
  return button(label, () => {
    const title = el("h2", "", label)
    title.id = "heading"
    const submit = el("button", "btn primary", "确认" + label)
    const form = el("form", "stack", title, el("p", "", detail), ...fields,
      el("div", "between", button("取消", () => dialog.close()), submit))
    form.onsubmit = event => {
      event.preventDefault()
      const body = { ...payload }
      for (const input of form.querySelectorAll("input,select")) {
        body[input.name] = input.type === "number" ? input.valueAsNumber : input.value.trim()
      }
      dialog.close()
      run(async () => {
        const result = await api("/admin" + path, body)
        if (path === "/code-batches" && result.codes) showCodes(result.codes)
        await refresh()
        notice.textContent = label + "成功"
      })
    }
    dialog.replaceChildren(form)
    dialog.showModal()
  }, cls)
}

function showCodes(codes) {
  const title = el("h2", "", "授权码仅显示一次，请立即保存")
  title.id = "heading"
  const box = el("textarea", "")
  box.rows = Math.min(10, codes.length + 1)
  box.readOnly = true
  box.value = codes.join("\n")
  dialog.replaceChildren(el("div", "stack", title, box, el("div", "between",
    button("全选授权码", () => box.select()), button("已保存，关闭", () => dialog.close(), "btn primary"))))
  dialog.showModal()
}

function render(index) {
  page = index
  if(receiversEnabled)history.replaceState(null,"",page===9?"#receivers":location.pathname + location.search)
  const nav = el("nav", "", el("label", "", "平台管理"))
  for(const i of menus[data.permission??"full"]){
    if(!can(i))continue
    const name=pages[i]
    if (i === 3) nav.append(el("hr", ""), el("label", "", "数据与服务"))
    const entry = button(name, () => {
      notice.textContent = ""
      render(i)
      window.scrollTo(0, 0)
    }, i === page ? "sel" : "")
    entry.prepend(icon(Object.keys(paths)[i]))
    if (i === 3 && data.requests.some(item => item.status === "pending")) entry.append(tag("待审"))
    nav.append(entry)
  }
  nav.append(el("div", "grow"), el("div", "item", el("span", "face", "管"), "管理员"))
  const actions = el("div", "row", button("刷新", () => run(refresh)))
  if (page === 0 && can(7)) actions.append(button("查看日志", () => run(async () => {
    data = await api("/admin/overview")
    render(7)
  })))
  if (page === 2) actions.append(change("生成授权码", "/code-batches", "免费版无需发码。90 天内可兑换，生成后仅显示一次明文。", {},
    [select("会员档次","plan",Object.fromEntries(data.business.plans.filter(x=>x.plan!=="free").map(x=>[x.plan,x.name+" · "+x.limit+" 群"])),"plus"),
      field("权益天数", "days", 30), field("生成数量", "count", 1),field("用途与关联工单","purpose")], "btn primary"))
  const content = [overview, users, codes, () => [requests(), ...sources(false),permits()], () => sources(true),
    () => service("bot"), () => service("market"), () => [logs(data.audit, true)],finance,
    () => [receiverView({el,api,button,tag,dialog,time})]]
  const connection = el("div", "reception")
  showReception(connection, data.reception, true)
  const health = el("div", "health", connection, monitorStrip())
  const main = el("main", "", el("div", "top", el("h1", "", pages[page]), actions), page===9?"":health, el("div", "stack", ...content[page]()))
  app.replaceChildren(el("div", "shell", nav, main))
  nav.querySelector(".sel").scrollIntoView({ block: "nearest", inline: "nearest" })
}

function monitorStrip() {
  const info = data.monitoring
  const row = el("div","monitor-strip")
  if (!info) return row
  row.title = "按用户与私人群的监控关系计数，续验中包含在有效监控内"
  row.setAttribute("aria-label",row.title)
  for (const [name,key] of [["有效监控","active"],["续验重试","retrying"],["异常暂停","paused"]]) {
    row.append(el("span",info[key] ? key : "",name,el("b","",info[key])))
  }
  return row
}

function overview() {
  const stats = [["用户总数", "users", "people"], ["进阶版", "plus", "key"],["专业版", "professional", "key"],
    ["启用来源", "sources", "source"],["符合条件的来源","available","source"], ["近 1 小时提及", "mentions", "chat"]]
    .filter(item=>data.counts[item[1]]!=null)
  const tiles = stats.map(([name, key, image]) => el("div", "card stat", el("span", "tile", icon(image)),
    el("div", "", el("small", "", name), el("strong", "", data.counts[key]))))
  const peak = Math.max(1, ...data.series)
  const chart = el("div", "chart", ...data.series.map((count, i) => {
    const bar = el("i", "")
    bar.dataset.n = count
    bar.title = (12 - i) * 5 + " 分钟前 · " + count + " 次"
    bar.style.height = Math.max(1, 100 * count / peak) + "%"
    return bar
  }))
  const trend = card("信号采集量", el("div", "scroll", chart, el("div", "between pad mut",
    el("span", "", "60 分钟前"), el("span", "", "30 分钟前"), el("span", "", "现在"))), tag("每 5 分钟", "dim"))
  const services = card("服务状态", el("div", "", serviceRow("bot"), serviceRow("market"),
    can(2)?el("div", "item", icon("key"), el("span", "grow", "可用授权码"), data.codes.filter(available).length):""))
  return [tiles.length?el("div", "stats", ...tiles):null,
    can(5)?el("div","columns",trend,services):null,can(8)?summary():null,can(3)?requests():null,can(7)?logs(data.audit.slice(0, 4)):null].filter(Boolean)
}

function time(at) {
  return at ? new Date(at).toLocaleString("zh-CN", { hour12: false }) : "—"
}

function users() {
  return [card("平台账号", table(["用户", "会员", "权益到期", "状态", "操作"], data.users.map(user => {
    const path = "/users/" + encodeURIComponent(user.id)
    const name = user.name + " · " + user.id
    const actions = el("div","row")
    if(can(3))actions.append(change(user.disabled ? "恢复" : "停用", path+"/status", name+" · 将影响账号访问", {disabled:!user.disabled},[field("操作原因","reason")]),
      change("结束会话",path+"/disconnect",name+" 的所有设备将退出登录。",{},[field("操作原因","reason")]),
      change("撤销验证",path+"/invalidate",name+" 需要重新验证全部私人群身份。",{},[field("操作原因","reason")]))
    if(can(8))actions.append(button("调整权益",()=>adjust(user)))
    return [el("div", "row", el("span", "face", user.name.slice(0, 1)), name),titles[user.plan]??"—",
      time(user.expiresAt)+(user.next?" → "+titles[user.next.plan]:""), user.disabled ? tag("已停用", "bad") : tag("正常", "online"), actions]
  })))]
}

function available(code) {
  return ["unused", "active", "available", "valid"].includes(code.status)
}

function codes() {
  const labels = { used: "已兑换", redeemed: "已兑换", void: "已作废", voided: "已作废", expired: "已过期" }
  return [card("会员授权码", table(["授权码", "方案", "权益", "状态", "兑换截止", "批次 / 操作者","创建时间","用途","兑换账号 / 时间","操作"], data.codes.map(code => [
    code.mask, titles[code.plan],code.days + " 天", available(code) ? tag("未使用", "online") : tag(labels[code.status] ?? code.status, "dim"),
    time(code.deadline),code.batch?code.batch.slice(0,8)+" / "+code.operator:"历史批次",time(code.created),code.purpose??"—",code.userId?code.userId+" / "+time(code.redeemed):"—",
    available(code) ? change("作废", "/codes/" + encodeURIComponent(code.id) + "/void",
      code.mask + " 作废后将无法兑换。", {}, [], "btn danger") : "—",
  ])))]
}

function requests() {
  const labels = { pending: "待审核", approved: "已通过", rejected: "已拒绝", waiting: "待绑定",
    unbound: "待绑定", binding: "待绑定", expired: "已过期", bound: "已绑定" }
  return card("群聊接入申请", table(["私人群聊", "申请人", "状态","提交时间","处理说明", "操作"], data.requests.map(item => {
    const user = data.users.find(user => user.id === item.userId)
    const path = "/requests/" + encodeURIComponent(item.id) + "/decision"
    const detail = item.name + " · 申请编号 " + item.id
    return [item.name, user ? user.name + " · " + user.id : item.userId, tag(labels[item.status] ?? item.status),time(item.created),item.reason??"—",
      item.status === "pending" ? el("div", "row",
        change("通过", path, detail + "。请确认群主授权及机器人权限。通过后仍需验证成员身份。", { approve: true }, [], "btn primary"),
        change("拒绝", path, detail, { approve: false },[field("拒绝原因（申请人可见）","reason")])) : "—"]
  })))
}

function sources(pub) {
  const list = data.sources.filter(source => source.visibility === (pub ? "public" : "private"))
  const rows = list.map(source => {
    const id = encodeURIComponent(source.id)
    const name = source.name + " · 群 ID " + source.chatId
    const actions = el("div", "row")
    if (source.granted) {
      const label = pub ? (source.on ? "下架" : "上架") : (source.on ? "停用" : "启用")
      const scope = pub ? source.subscribers+" 个订阅账号" : source.switches+" 个开启中的监控"
      actions.append(change(label, "/sources/" + id + "/publication", name + "。此操作将影响" + scope + "。", { enabled: !source.on }))
      if (demo && !pub && !data.sources.some(other => other.visibility === "public" && other.chatId === source.chatId && other.granted)) {
        actions.append(change("申请公开别名", "/sources/" + id + "/public",
          name + "。模拟单独取得群主公开分发许可。请使用不含私人群信息的别名。", {}, [field("公开别名", "name")]))
      }
      actions.append(change("撤销授权", "/grants/" + id + "/revoke",
        name + "。撤销后，" + (pub ? scope : "该群全部私人及公共用户") + "将停止收到该来源的信号。恢复需要重新授权。",
        {}, [field("撤销原因", "reason")], "btn danger"))
    }
    return [source.name, source.chatId, source.granted ? tag(pub ? "允许匿名分发" : "允许采集", "online") : tag(source.expires&&source.expires<=Date.now()?"已到期":"许可无效", "bad"),
      source.on ? tag(pub ? "已上架" : "已启用") : tag(pub ? "已下架" : "已停用", "dim"),
      source.available?tag("条件满足","online"):tag(source.blocked,"bad"),time(pub?source.approved:source.consent),
      ...(pub?[source.policy==="anonymous-v1"?"匿名分发":source.policy??"演示",time(source.expires),source.subscribers]:[source.switches,source.reverify]),
      actions.childElementCount ? actions : "—"]
  })
  return [card(pub ? "授权分发目录" : "私人群聊", table([pub ? "公开别名" : "名称", "群 ID", "许可", "配置","可用条件",pub?"分发许可时间":"采集许可时间",...(pub?["分发策略","分发到期","订阅数"]:["监控数","待重新验证"]), "操作"], rows))]
}

function serviceRow(id) {
  const bot = id === "bot"
  return el("div", "item", el("span", "tile", icon(bot ? "bot" : "pulse")), el("span", "grow", bot ? "主机器人开关" : "代币行情"),
    data.services[id] ? tag("已启用", "online") : tag("已暂停", "bad"))
}

function service(id) {
  const bot = id === "bot"
  const enabled = !data.services[id]
  const detail = bot ? "暂停主机器人会中断全平台新增信号的采集，影响当前 "+data.monitoring.active+" 个有效私人监控。恢复后需要重新验证成员身份。" : "暂停行情后仍采集群聊信号，市值将不再更新。"
  return [diagnostics(bot),card(bot ? "统一消息接收" : "行情服务", el("div", "", serviceRow(id),
    el("p", "pad mut", detail)), change(enabled ? "启用服务" : "暂停服务", "/services/" + id + "/state",
    (bot ? "官方主机器人" : "代币行情") + " · " + (enabled ? "将为全平台恢复服务。" : detail), { enabled },[field("操作原因","reason")]))]
}

function diagnostic(action) {
  if (action === "monitor.pause.MEMBER_REQUIRED") return "监控暂停 · 成员验证失效"
  if (action === "member.invalid") return "成员验证失效"
  if (action === "renew.recovered") return "成员续验恢复"
  if (!action.startsWith("renew.")) return action
  const [,stage,cause] = action.split(".")
  const step = {identity:"机器人身份",bot:"机器人群身份",member:"用户群身份"}[stage]
  const reason = {timeout:"超时",rate_limit:"限流",network:"网络中断",upstream:"服务异常",
    denied:"请求被拒",unknown:"无法确认",rejected:"验证不通过"}[cause]
  return step && reason ? step + " · " + reason : action
}

function logs(items, filter = false) {
  const names = new Map(data.sources.map(s=>[s.id,s.name]))
  const draw=list=>table(["时间","操作者","动作","对象","说明","请求"],list.map(item=>[time(item.at),item.actor,diagnostic(item.action),
    item.action.startsWith("renew.") && names.has(item.target) ? names.get(item.target)+" · "+item.target:item.target,
    item.reason??"—",item.requestId?.slice(0,12)??"—"]))
  if(!filter)return card("最近操作",draw(items),button("全部日志",()=>render(7)))
  const input=el("input","")
  input.placeholder="操作者、动作、对象、请求或原因"
  input.setAttribute("aria-label","筛选系统日志")
  const list=el("div","",draw(items))
  let cursor=data.before
  let query=""
  const more=button("下一页",()=>search(true))
  more.hidden=!cursor
  function search(next) {
    run(async()=>{
      if(!next)query=input.value.trim()
      const response=await api("/admin/audit?q="+encodeURIComponent(query)+(next?"&before="+cursor:""))
      cursor=response.before
      more.hidden=!cursor
      list.replaceChildren(draw(response.items))
    })
  }
  input.onkeydown=e=>{if(e.key==="Enter")search(false)}
  return card("操作记录",el("div","",el("div","row pad",input,button("查询",()=>search(false)),more),list))
}

function permits(){
  return card("首次采集许可",el("div","",el("p","pad mut","已获准的群由成员自行验证。平台不代办 Telegram 入群。"),
    table(["群尾号","内部群 ID","证据记录","许可时间","状态"],data.permits.map(r=>["…"+r.suffix,r.chatId??"待选群",
      r.proof?"已留存":"待核对",time(r.since),r.revoked?"已撤销":r.bot?"机器人在群":"待验证"]))))
}

function diagnostics(bot) {
  const m=data.metrics
  if(bot)return card("接收与验证",el("div","",
    table(["最近成功轮询","近一小时提及记录","最近提及","平均接收延迟","待完成选群","续验重试数"],[[time(data.reception.lastSuccess),m.bot.messages,time(m.bot.latest),m.bot.delay==null?"未知":m.bot.delay+" ms",m.waiting,
      m.retries.reduce((n,row)=>n+row.n,0)]]),
    el("p","pad mut","恢复主机器人后需重新验证成员。演示和 Webhook 模式不显示轮询时间。"),
    m.delivery?table(["近期订阅","待确认批次","有效确认版本"],[[m.delivery.streams,m.delivery.outstanding,m.delivery.confirmed]]):"",
    el("p","pad mut","当前进程近 2 分钟活跃订阅。回执在 30 秒窗口内按订阅计数，无法据此计算全程投递成功率。"),
    m.retries.length?table(["重试原因","数量","最近重试计划"],m.retries.map(row=>[row.cause,row.n,time(row.next)])):""))
  return card("分链行情质量",el("div","",table(["链","代币数","市值覆盖","空市值","过期","分歧","缺图","最近更新"],
    m.market.map(row=>[row.chain,row.total,Math.round(row.covered/row.total*100)+"%",row.missing,row.stale,row.conflicts,row.noIcon,time(row.latest)])),
    el("p","pad mut","近一小时出现提及或报价更新的代币，按链与 CA 去重。市值覆盖含上次报价，过期按 60 秒判断。"),
    table(["行情查询","请求","有效结果","返回市值","平均耗时"],m.lookups.map(row=>[row.chain,row.requests,row.valid,row.caps,row.avgMs+" ms"])),
    el("p","pad mut","本进程近一小时最近 256 次查询，含失败耗时，排除缓存命中。未接入供应商分项统计。")))
}

function summary() {
  const b=data.business
  const networks=b.fixed?b.fixed.wallets.filter(w=>w.enabled&&!w.blocked).map(w=>paymentNetworks[w.network]).join(" / ")||"暂未启用":"BSC / Solana"
  return card("套餐与订单",el("div","",table(["方案","私人群上限","月价","转账网络"],b.plans.map(p=>[p.name,p.limit,p.plan==="free"?"免费":p.monthly+" "+p.currency,p.plan==="free"?"—":networks])),
    el("p","pad mut",b.fixed?"最多 200 单 · 已付优先":"最近 200 单"," · 已付待开通 "+b.orders.filter(o=>o.status==="paid").length+" 单 · 异常入账 "+b.events.filter(e=>e.outcome==="review").length+" 条 · 未连接真实收款渠道")),
    page===8?"":button("查看订单",()=>render(8)))
}

function finance(){
  const b=data.business
  const states={pending:"待付款",expired:"已关闭",paid:"已付待开通",active:"已发放",review:"待复核",refunded:"已退款",refund_review:"退款待复核"}
  const channels={web:"官网（历史）",telegram:"Telegram（历史）",transfer:"链上转账"}
  const view=el("div","")
  const filter=select("订单筛选","status",{all:"全部",...states},"all").querySelector("select")
  filter.setAttribute("aria-label","订单筛选")
  filter.onchange=()=>view.replaceChildren(table(["订单 / 账号","渠道","方案","已确认 / 应收","状态","说明","创建时间","操作"],
    b.orders.filter(o=>filter.value==="all"||filter.value===o.status).map(o=>[
      el("div","",o.id.slice(0,12),el("small","",o.userId)),paymentNetworks[o.network]??channels[o.channel],titles[o.plan]+" · "+(o.cycle?.months?"1 个自然月":o.days+" 天"),
      (o.receivedDisplay??"—")+" / "+o.display,tag(states[o.status],o.status==="active"?"online":"dim"),o.detail||"—",time(o.created),
      o.historical?"历史只读":o.status==="paid"?change("重试开通","/orders/"+o.id+"/retry","仅重试已确认入账的权益。",{}):"—"])))
  filter.onchange()
  const setup=b.readiness
  const reasons={currency:"仅支持 USDT",cycle:"报价周期不一致",disabled:"渠道已关闭",missing:"未报价",expired:"报价已失效",
    invalid:"报价信息或精度有误",price:"报价与月价不符",asset:"缺少网络或资产标识"}
  const evidence={ledger:"账单复查",webhook:"签名回执",telegram:"机器人",transfer:"转账复查"}
  const grid=table(["转账网络","进阶版报价","专业版报价"],setup.networks.map(n=>[
    paymentNetworks[n],...setup.offers.filter(item=>item.network===n).map(item=>item.ready?item.display+" · "+item.version:reasons[item.reason])]))
  const readiness=card("结算准备",el("div","",grid,el("p","pad mut","仅支持 USDT 链上转账。按所选网络分别核对资产、金额和收款账户，当前仅供本地演练。")),
    tag(setup.currency+" · 1 个自然月 · "+setup.cycle.zone,"dim"))
  return [...(can(9)?[card("收款地址",el("p","fixed-note mut","仅限本机核验 · 实收关闭"),button("管理地址",()=>render(9)))]:[]),summary(),readiness,...fixedCards(b.fixed),card("支付订单",view,filter),
    card("收款与异常记录",table(["时间","订单","网络","依据","结果","回执金额","说明"],b.events.map(e=>[time(e.at),e.orderId.slice(0,12),paymentNetworks[e.network]??"—",evidence[e.evidence]||"历史记录",
      ({paid:"已确认",review:"待核对",refund:"退款"})[e.outcome],e.display??(e.unit+" · 最小单位 "+e.amount),e.reason||"—"]))),
    ...settlementCards(b,channels),
    card("权益流水",table(["账号","变更前","变更后","说明","操作者","时间"],b.entries.map(e=>[e.userId,term(e.prior),term(e.result),e.reason,e.actor,time(e.at)])))]
}

function probeCard(report){
  const networks={bsc:"BSC",solana:"Solana"}
  const sites={bsc:{official:"BNB Chain",publicnode:"PublicNode"},solana:{official:"Mainnet",legacy:"Mainnet Beta"}}
  const rows=Object.entries(networks).map(([network,name])=>{
    const items=report.results.filter(row=>row.network===network)
    const available=items.filter(row=>row.history).length
    const networkName=el("div","between",el("h3","",name),
      tag(available+" / "+items.length+" 个节点通过",available?"online":"bad"))
    const checks=items.map(row=>{
      const labels={rate_limit:"节点限流",unsupported:"方法不可用",invalid_params:"参数不支持",timeout:"请求超时",inconsistent:"数据不一致"}
      const readiness=row.history?"通过":labels[row.problem]??(row.asset?"历史查询未完成":row.identity?"资产核验未完成":"网络核验未完成")
      const detail=row.history?(row.height?"区块 "+row.height:"槽位 "+row.slot):row.stage
      return el("div","between probe-line",
        el("div","",el("b","",sites[network][row.provider]),el("small","",detail)),
        tag(readiness,row.history?"online":"bad"))
    })
    return el("div","probe-group",networkName,...checks)
  })
  const body=el("div","public-probe",el("div","probe-columns",...rows),
    el("p","mut","核验于 "+time(report.at)+" · 仅检查主网、指定资产和历史查询。尚未验证商户钱包，实收关闭。"))
  return card("公开节点核验",body,tag("只读快照","dim"))
}

function fixedCards(fixed){
  const full=data.permission==="full"
  if(!fixed||(!full&&data.permission!=="billing"))return []
  const wallets=fixed.wallets.map(w=>{
    const name=paymentNetworks[w.network]
    const address=full?w.address:w.address?.replace(/^DEMO-(BSC|SOLANA)-/,"••••-")
    const state=w.blocked?tag("凭据待核 · 收款与开通暂停","bad"):w.enabled?tag("已启用","online"):tag(w.address?"已停用":"未配置","dim")
    return el("div","item",el("div","grow",el("div","row",el("h3","",name),state),
      el("small","",address?"v"+w.addressVersion+" · "+address:"尚未设置模拟代号")),
      full?button("配置 "+name,()=>editWallet(w)):"")
  })
  const states={unmatched:["未匹配","dim"],verifying:["待自动核对"],ready:["待初核"],first:["待第二人复核"],matched:["已归属","online"],conflict:["归属冲突","bad"],exception:["异常待查","bad"]}
  const deposits=fixed.deposits.map(d=>{
    const amount=paymentNetworks[d.network]+" · v"+d.version+" · "+d.amountDisplay
    const order=d.orderId?(d.state==="matched"?"归属订单 ":"待核订单 ")+d.orderId:"无归属订单"
    const details=el("details","",el("summary","","交易 "+d.reference),el("small","","流水 "+d.id),
      el("small","",d.evidenceId?"证据 "+d.evidenceId:"暂无可核验证据"))
    const vote=d.canVote&&d.evidenceId&&["ready","first"].includes(d.state)
      ?button(d.state==="first"?"复核":"初核",()=>reviewDeposit(d,amount,order)):""
    return el("div","item fixed-deposit",el("div","",el("b","",amount),el("small","",time(d.observed))),
      el("div","",details,el("small","",order),d.state==="exception"&&d.reason?el("small","",d.reason):""),
      el("div","between",el("div","",tag(...states[d.state]),d.firstBy?el("small","","初核人 "+d.firstBy):""),vote))
  })
  return [
    ...(fixed.probe?[probeCard(fixed.probe)]:[]),
    card("固定收款地址",el("div","",el("div","fixed-wallets",...wallets),
      el("p","mut fixed-note","更换或停用只影响新订单，旧单继续按原地址版本查账。")),tag(full?"仅本地模拟":"本地模拟 · 只读","dim")),
    card("链上入账与归属",el("div","",el("p","mut fixed-note","仅凭金额、截图或交易哈希无法认款。钱包签名由系统核对，提现凭证需两人分别核对。"),
      deposits.length?el("div","fixed-list",...deposits):el("p","empty","暂无链上入账")),tag(deposits.length+" 笔","dim"))
  ]
}

function reviewDeposit(d,amount,order){
  const label=d.state==="first"?"复核":"初核"
  fixedDialog(label+"入账归属",[
    el("div","impact",el("b","",amount),el("p","",time(d.observed)+" · 交易 "+d.reference),
      el("p","",order),el("p","","证据 "+d.evidenceId),d.firstBy?el("p","","初核人 "+d.firstBy):""),
    el("p","",d.state==="first"?"请独立复核证据。确认后将登记为已付款，权益开通进度请查看订单。":"请核对证据与订单。初核只记录意见，须由另一人复核后才能确认归属。")
  ],button("确认"+label,()=>submitFixed("/admin/fixed/confirm",{evidenceId:d.evidenceId,expectedStage:d.state}),"btn primary"))
}

function editWallet(wallet){
  const network=wallet.network
  const name=paymentNetworks[network]
  const codes={bsc:["DEMO-BSC-A","DEMO-BSC-B"],solana:["DEMO-SOLANA-A","DEMO-SOLANA-B"]}[network]
  const address=select("模拟收款代号","address",Object.fromEntries(codes.map(code=>[code,code])),wallet.address??"")
  const status=select("新订单收款","enabled",{true:"启用",false:"停用"},String(wallet.enabled))
  const code=address.querySelector("select")
  const enabled=status.querySelector("select")
  if(!wallet.address)code.prepend(new Option("请选择模拟代号","",true,true))
  const review=button("复核配置",()=>{
    if(!codes.includes(code.value))return
    const body={network,address:code.value,enabled:enabled.value==="true",version:wallet.version,confirmed:true}
    fixedDialog("复核固定收款地址",[
      el("div","impact",el("p","","网络 · "+name),el("p","","完整代号 · ",el("b","",body.address)),
        el("p","","新订单收款 · "+(body.enabled?"启用":"停用"))),
      el("p","","请核对网络和完整模拟代号。旧订单仍使用原地址，已替换的代号不能重新启用。")
    ],button("确认保存",()=>submitFixed("/admin/fixed/wallets",body),"btn primary"))
  },"btn primary")
  code.onchange=enabled.onchange=()=>{
    const current=code.value===wallet.address
    enabled.options[1].disabled=!current
    if(!current)enabled.value="true"
    review.disabled=!code.value||(current&&enabled.value===String(wallet.enabled))
  }
  code.onchange()
  fixedDialog("配置 "+name,[address,status,el("small","","仅支持本地模拟代号。请在管理员登录后 5 分钟内保存，过期请退出后重新登录。")],review)
}

function fixedDialog(title,content,submit){
  const heading=el("h2","",title)
  heading.id="heading"
  dialog.replaceChildren(el("div","stack fixed-review",heading,...content,el("div","between",button("取消",()=>dialog.close()),submit)))
  if(!dialog.open)return dialog.showModal()
  heading.tabIndex=-1
  heading.focus()
}

function submitFixed(path,body){
  dialog.close()
  return run(async()=>{
    const result=await api(path,body)
    await refresh()
    notice.textContent=path==="/admin/fixed/wallets"?"收款配置已保存，旧订单的收款地址保持不变。":
      result.state==="first"?"初核已记录，等待第二人复核。尚未记为已付款。":
      result.state==="matched"?"入账已归属，订单已记为已付款。请在支付订单中查看权益开通状态。":"核对已提交，请查看最新归属状态。"
  })
}

function settlementCards(b,channels){
  const states={open:"待核对",first:"等待第二人",conflict:"意见不一致",held:"暂挂",investigate:"继续调查"}
  const refunds={pending:"待确认",failed:"失败",succeeded:"已确认",review:"待复核"}
  const issues=b.issues.map(item=>[time(item.created),paymentNetworks[item.network]??channels[item.channel],item.orderId?.slice(0,12)??"未匹配",
    item.reason,states[item.state],["open","first"].includes(item.state)?
      change("记录意见","/reviews/"+encodeURIComponent(item.id)+"/vote",
        item.reason+"。需两人分别记录。仅登记意见，不会发放权益或移动资金。请勿填写私密信息。",{},
        [select("意见","decision",{hold:"暂挂",investigate:"继续调查"},"hold"),field("核验说明","reason")]):"—"])
  const checks=b.readiness.networks.map(network=>{
    const check=b.checks.find(item=>item.channel==="transfer"&&item.network===network)
    const problem={identity:"网络或资产不符",evidence:"链上证据待核验",unavailable:"读取或保存失败"}[check?.error]
    const state=problem?problem+" · "+check.blocked+(b.fixed?" 个地址待重试":" 单待重试"):
      check?.failures?"待重试 · "+check.failures+" 次":check?"上次完成":"尚无记录"
    return [paymentNetworks[network],check?time(check.updated):"—",state]
  })
  return [
    card("渠道对账",table(["转账网络","最近尝试","账单读取"],checks),tag("仅隔离演练","dim")),
    card("收退汇总",table(["转账网络","单位","小数位","已确认收款","已确认退款","异常记录"],
      b.totals.map(t=>[paymentNetworks[t.network]??channels[t.channel],t.unit,t.decimals,t.paidDisplay,t.refundedDisplay,t.exceptions])),tag("按网络、单位和精度分组","dim")),
    card("异常复核",table(["时间","渠道","订单","原因","状态","操作"],issues)),
    card("退款回执",table(["最近更新","订单","网络","金额","状态"],b.refunds.map(r=>[
      time(r.at),r.orderId.slice(0,12),paymentNetworks[r.network]??"—",r.display??(r.unit+" · 最小单位 "+r.amount),refunds[r.status]])),tag("只读","dim")),
  ]
}

function adjust(user){
  const path="/admin/users/"+encodeURIComponent(user.id)
  const output=el("div","impact","先核对当前和预计生效时间。跨档追加在当前有效期结束后生效。")
  const save=el("button","btn primary","预览影响")
  const form=el("form","stack",el("h2","",user.name+" · 调整权益"),
    select("操作","mode",{extend:"追加天数",reset:"重设到期时间",revoke:"撤销全部付费权益"},"extend"),
    select("目标档次","plan",tiers,user.plan==="plus"?"plus":"vip"),field("天数","days",30),field("操作原因","reason"),output,
    el("div","between",button("取消",()=>dialog.close()),save))
  let pending
  form.oninput=()=>{
    pending=undefined
    save.textContent="预览影响"
    output.textContent="请重新核对变更。"
    for(const field of ["plan","days"])form.elements[field].disabled=form.elements.mode.value==="revoke"
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const body=Object.fromEntries(new FormData(form))
    body.days=body.mode==="revoke"?0:Number(body.days)
    body.version=user.version
    form.inert=true
    try{
      if(!pending){
        const info=await api(path+"/preview",body)
        pending=body
        output.textContent=term(info.current)+" → "+term(info.result)+"。关联 "+info.devices+" 台设备，按当前顺序预计暂停 "+info.paused.length+" 群。"+
          (data.permission==="full"?info.paused.join("、"):"")
        save.textContent="确认变更"
        return
      }
      await api(path+"/entitlements",pending)
      dialog.close()
      await refresh()
      notice.textContent="权益已更新"
    }catch(error){output.textContent=error.message}
    finally{form.inert=false}
  }
  dialog.replaceChildren(form)
  dialog.showModal()
}

setInterval(async () => {
  const current = data
  if (!current || page===9 || document.hidden || app.inert) return
  const value = await api("/admin/reception?monitors=1").catch(() => ({state:"service"}))
  if (current !== data || page===9) return
  data.monitoring = value.monitoring
  app.querySelector(".monitor-strip")?.replaceWith(monitorStrip())
  data.reception = value
  if (!["service","unavailable"].includes(value.state) && data.services.bot !== (value.state !== "paused")) {
    data.services.bot = value.state !== "paused"
    return render(page)
  }
  showReception(app.querySelector(".reception"), value, true)
}, 5000)
run(start)
