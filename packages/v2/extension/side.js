import { showReception, showMonitoring } from "../web/reception.js"
import { applySkin, listenForSkin, siteSkin, skinNames, skinPicker } from "../web/skins.js"
import { layoutOptions, platforms } from "../web/notification.js"
import { parseTarget } from "./target.js"
import { chainNames, coin, mountPhotos } from "../web/token.js"

const get = id => document.getElementById(id)
const main = document.querySelector("main")
const form = get("prefs")
const tabs = [...document.querySelectorAll("nav button")]
const chains = { all:"全部链", ...chainNames }
const windows = { 5:"5 分", 15:"15 分", 60:"60 分" }
const fields = {
  chain:["默认链", chains], window:["默认窗口", windows],
  theme:["界面皮肤", skinNames],
  max:["最多同时显示", [1,2,3,4,5]], seconds:["停留秒数", {0:"手动关闭",...Object.fromEntries(Array.from({length:60}, (_,i) => [i+1,i+1]))}],
  threshold:["共提人数", Array.from({length:49}, (_,i) => i+2)],
}
const number = new Intl.NumberFormat("en-US",{ notation:"compact", maximumFractionDigits:2 })
const time = ms => new Date(ms).toLocaleTimeString("zh-CN",{ hour12:false })
const cap = item => item.cap == null ? "市值未知" : (item.status==="stale" ? "上次市值 $" : "市值 $") + number.format(item.cap)
get("review").href = RADAR_ORIGIN + "/#monitor"
get("desk").href = RADAR_ORIGIN + "/"
let state = {}
let serial = 0
const control = get("skin-control")
mountPhotos(get("rows"))
let copyTimer
async function copyContract(ca) {
  const key = state.key
  const copied = await navigator.clipboard?.writeText(ca).then(()=>true,()=>false)
  if (!key || key !== state.key || main.hidden) return
  if (!copied) {
    get("full-ca").value = ca
    get("manual-copy").showModal()
    get("full-ca").select()
    return
  }
  clearTimeout(copyTimer)
  get("copy-feedback").hidden = false
  copyTimer = setTimeout(()=>{ get("copy-feedback").hidden = true },1700)
}
applySkin("auto", "cat", document.documentElement)
let guestTheme = "auto"
function showTheme(theme, entry) {
  applySkin(theme, entry, document.documentElement)
  const key = theme + ":" + entry
  if (control.dataset.theme === key && control.firstChild) return
  control.dataset.theme = key
  control.innerHTML = skinPicker(theme,entry)
  updateToolbarIcon()
}

function updateToolbarIcon() {
  const skin = document.documentElement.dataset.skin
  if (skin === "cat") return chrome.action.setIcon({path:"radar.png"})
  const colors = getComputedStyle(document.body)
  const canvas = new OffscreenCanvas(64,64)
  const context = canvas.getContext("2d")
  context.fillStyle = colors.getPropertyValue("--accent").trim()
  context.beginPath()
  context.roundRect(1,1,62,62,16)
  context.fill()
  context.translate(8,8)
  context.scale(2,2)
  context.strokeStyle = colors.getPropertyValue("--cta").trim()
  context.lineCap = "round"
  context.lineWidth = 2
  context.stroke(new Path2D(document.querySelector(".logo path").getAttribute("d")))
  return chrome.action.setIcon({imageData:context.getImageData(0,0,64,64)})
}

async function guestAppearance(tab, theme) {
  const ticket = serial
  const url = tab?.url?.startsWith(RADAR_ORIGIN + "/") ? new URL(tab.url) : null
  const entry = url && siteSkin(url) || "cat"
  const desk = url?.pathname === "/" && await chrome.tabs.sendMessage(tab.id,{type:"guest-skin",theme})
    .catch(()=>null)
  if (ticket !== serial || get("login").hidden) return
  if (desk && Object.hasOwn(skinNames,desk.preference)) return showTheme(desk.preference,entry)
  if (theme) guestTheme = theme
  showTheme(guestTheme,desk && Object.hasOwn(skinNames,desk.skin) ? desk.skin : entry)
}

listenForSkin(async theme => {
  if (!get("login").hidden) {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
    return guestAppearance(tab,theme)
  }
  if (!state.settings || state.busy || state.settings.prefs.theme === theme) return
  if (!form.hidden) {
    get("status").textContent = "请先保存或关闭设置，再切换皮肤。"
    return
  }
  action("save", {settings:{version:state.settings.version, prefs:{theme}}})
})

function choices(select, options, value) {
  const entries = Array.isArray(options) ? options.map(n => [n,n]) : Object.entries(options)
  const list = entries.map(([id,label]) => new Option(label,id))
  if (select.length !== list.length || list.some((o,i) => o.value !== select[i].value || o.text !== select[i].text))
    select.replaceChildren(...list)
  select.value = value
}

function clear() {
  serial++
  state = {}
  get("disconnect").hidden = true
  main.hidden = true
  get("monitoring").hidden = true
  get("reception").hidden = true
  form.hidden = true
  get("feed").hidden = false
  get("login").hidden = true
  control.replaceChildren()
  applySkin("auto", "cat", document.documentElement)
  for (const node of [form,get("rows"),get("source"),get("stats"),get("name")]) node.replaceChildren()
  get("copy-feedback").hidden = true
  get("manual-copy").close()
  get("full-ca").value = ""
  if (get("unbind").open) get("unbind").close("cancel")
  get("digits").value = ""
  get("confirm").disabled = true
  get("rank").selectedIndex = 0
  get("account").hidden = true
  get("status").textContent = ""
  for (const id of ["devices","plan","usage"]) get(id).replaceChildren()
  if (RADAR_DEMO) get("user").selectedIndex = 0
  tabs.forEach(button => button.classList.remove("on"))
  get("chain").replaceChildren()
  get("minutes").replaceChildren()
}

function filter() {
  state.source = get("source").value
  state.chain = get("chain").value
  state.minutes = get("minutes").value
  state.target = null
  refresh()
}
get("filters").onchange = filter
tabs.forEach((button,index) => button.onclick = () => {
  state.tab = index
  form.hidden = true
  state.target = null
  refresh()
})

function edit() {
  form.replaceChildren()
  state.draft = state.settings
  const prefs = state.settings.prefs
  function field(key,title,options,value) {
    const label = document.createElement("label")
    const select = document.createElement("select")
    select.name = key
    choices(select, options, value)
    label.append(title, select)
    form.append(label)
  }
  for (const [key,[title,options]] of Object.entries(fields)) field(key,title,options,prefs[key])
  for (const [site,title] of Object.entries({alertsEnabled:"全部",...platforms})) {
    const label = document.createElement("label")
    const input = document.createElement("input")
    input.type = "checkbox"
    input.name = site
    input.checked = site === "alertsEnabled" ? prefs.alertsEnabled : prefs.alerts[site]
    label.append(title + " 网页提醒", input)
    form.append(label)
  }
  for (const [site,profile] of Object.entries(prefs.docking || {})) {
    const summary = document.createElement("small")
    summary.textContent = platforms[site] + " · " + (profile.mode === "fixed" ? "固定位置" :
      layoutOptions.width[profile.width] + " · " + layoutOptions.gap[profile.gap])
    form.append(summary,document.createElement("br"))
    if (profile.mode === "follow") {
      field(site+"Side","吸附方向",layoutOptions.side,profile.side)
      field(site+"Background","背景配色",layoutOptions.background,profile.background)
    }
  }
  if (!prefs.docking) {
    field("side","吸附方向",layoutOptions.side,prefs.side)
    field("background","背景配色",layoutOptions.background,prefs.background)
  }
  const link = document.createElement("a")
  link.textContent = "在工作台配置吸附、链色与预览 ↗"
  link.href = RADAR_ORIGIN + "/#alerts"
  link.target = "_blank"
  link.rel = "noreferrer"
  form.append(link)
  const save = document.createElement("button")
  save.textContent = "保存偏好"
  form.append(save)
}
get("settings").onclick = () => {
  form.hidden = !form.hidden

  if (!form.hidden) edit()
}
form.onsubmit = event => {
  event.preventDefault()
  const prefs = Object.fromEntries(Object.keys(fields).map(key => {
    const value = form.elements[key].value
    return [key, typeof state.draft.prefs[key] === "number" ? Number(value) : value]
  }))
  prefs.alertsEnabled = form.elements.alertsEnabled.checked
  prefs.alerts = Object.fromEntries(Object.keys(platforms).map(site => [site,form.elements[site].checked]))
  if (state.draft.prefs.docking) {
    prefs.docking = Object.fromEntries(Object.keys(state.draft.prefs.docking)
      .filter(site=>form.elements[site+"Side"])
      .map(site=>[site,{side:form.elements[site+"Side"].value,background:form.elements[site+"Background"].value}]))
  } else {
    prefs.side = form.elements.side.value
    prefs.background = form.elements.background.value
  }
  action("save",{ settings:{ version:state.draft.version,prefs } })
}

function render(data, entry) {
  const prefs = data.settings.prefs
  state.settings = data.settings
  state.access = data.me.accessVersion
  showTheme(prefs.theme,entry)
  get("disconnect").hidden = true
  main.hidden = false
  showReception(get("reception"), data.me.reception)
  showMonitoring(get("monitoring"), data.me.monitoring, data.issues)
  const quota = data.me.quota
  const plan = data.me.planName || { free:"免费版",plus:"进阶版",vip:"专业版" }[quota?.plan] || quota?.plan || (data.me.vip ? "VIP" : "免费版")
  get("name").textContent = data.me.name + " · " + plan
  get("usage").textContent = quota ? "监控 " + quota.used + " / " + quota.limit : ""
  const page = state.tab || 0
  tabs.forEach((button,index) => button.classList.toggle("on",page === index))
  get("account").hidden = page !== 2
  get("feed").hidden = page === 2
  get("rank").hidden = page !== 0
  if (data.devices) {
    const expiry = data.me.vip && data.me.expiresAt ? " · 到期 " + new Date(data.me.expiresAt).toLocaleDateString("zh-CN") : ""
    get("plan").textContent = plan + expiry + (quota ? " · 剩余 " + quota.remaining + " 个名额" : "")
    get("devices").replaceChildren(...data.devices.map(device => {
      const row = document.createElement("p")
      row.textContent = (device.deviceName || (device.kind === "extension" ? "Chrome 插件" : "工作台")) +
        (device.current ? "（当前）" : "") + " · " + new Date(device.lastSeen).toLocaleString("zh-CN")
      return row
    }))
    get("rows").replaceChildren()
    return
  }
  choices(get("source"),{ all:"全部来源",private:"私人",public:"公共",...Object.fromEntries(data.items.map(item => [item.id,item.name])) }, data.source)
  state.source = data.source
  choices(get("chain"),chains,state.chain || prefs.chain)
  choices(get("minutes"),windows,state.minutes || prefs.window)
  const tab = page === 1 ? 3 : get("rank").selectedIndex
  const board = data.board
  const stats = board.stats
  get("stats").textContent = stats.mentions + " 提及 · " + stats.people + " 人 · " + stats.tokens + " 币 · " + stats.sources + " 来源"
  const rows = get("rows")
  const focused = document.activeElement.closest("#rows [data-do]")
  const focus = focused?.dataset.do
  rows.replaceChildren()
  if (data.market) {
    const back = document.createElement("button")
    back.textContent = "← 返回"
    back.onclick = () => { state.target = null; refresh() }
    const title = document.createElement("h2")
    title.textContent = [data.market.symbol,chains[data.market.chain],cap(data.market)].join(" · ")
    const code = document.createElement("code")
    code.textContent = data.market.ca
    rows.append(back,title,code)
    if (data.market.notice) {
      const warning = document.createElement("small")
      warning.className = "dispute"
      warning.textContent = "数据存在分歧 · " + data.market.notice
      rows.append(warning)
    }
  }
  const live = data.market || tab === 3
  if (!live && tab === 1 && board.items.some(item => item.growth == null))
    rows.append("部分代币历史数据不足")
  const items = live ? board.events : board.items.filter(item => tab !== 1 || item.growth > 0).sort((a,b) => {
    if (tab === 2) return b.firstAt - a.firstAt
    if (tab === 1) return (b.growth ?? -Infinity) - (a.growth ?? -Infinity)
    return b.heat - a.heat
  })
  if (!items.length) rows.append(document.createElement("p"),"当前范围暂无可见记录")
  for (const item of items) {
    const row = document.createElement("div")
    row.className = "row"
    const metric = document.createElement("em")
    metric.textContent = live ? time(item.at) : tab === 2 ? time(item.firstAt) : tab === 1 ?
      item.growth == null ? "数据不足" : Math.round(item.growth * 100) + "%" : "热度 " + item.heat
    const detail = document.createElement("small")
    detail.textContent = live ? cap(item) + " · " + item.sourceName + (item.visibility === "private" ? " · " + (item.actor || "匿名") : " · 公共") :
      [item.mentions + " 提及",item.people + " 人",item.groups + " 来源",cap(item)].join(" · ")
    if (data.market) {
      row.append(metric,item.watched ? "★ 已关注" : "群聊提及",detail)
    } else {
      row.innerHTML = coin(item)
      if (item.watched) row.querySelector(".coin b").prepend("★ ")
      row.append(metric,detail)
    }
    if (item.notice && !data.market) {
      const warning = document.createElement("small")
      warning.className = "dispute"
      warning.textContent = "数据存在分歧"
      warning.title = item.notice
      row.append(warning)
    }
    if (!data.market) row.onclick = event => {
      if (event.target.closest(".address .icon")) return copyContract(item.ca)
      state.target = { chain:item.chain,ca:item.ca }
      refresh()
    }
    rows.append(row)
  }
  if (focus) rows.querySelector('[data-do="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true})
}

async function action(type, extra = {}) {
  const key = state.key
  const view = { tab:state.tab, source:state.source, chain:state.chain, minutes:state.minutes, target:state.target, path:state.path }
  clear()
  state.busy = true
  const before = serial
  const result = await chrome.runtime.sendMessage({ type,key,...extra }).catch(() => ({ error:"后台不可用" }))
  if (before !== serial) return
  state.busy = false
  if (type === "save") {
    state.key = key
    Object.assign(state, view.tab === 2 ? {tab:2} : view)
  }
  get("status").textContent = result.status === 409 ? "偏好已更新，请重新编辑。" : result.error || ""
  refresh()
}
if (RADAR_DEMO) {
  get("platform").onclick = () => action("platform")
  get("enter").onclick = () => action("login",{ userId:get("user").value })
}
get("disconnect").onclick = get("logout").onclick = () => {
  get("unbind").returnValue = "cancel"
  get("unbind").showModal()
}
get("unbind").onclose = () => {
  if (get("unbind").returnValue === "unbind") action("logout")
}
get("rank").onchange = filter
const digits = get("digits")
let retryAt = 0
function updateCode() {
  const code = digits.value.replace(/\D/g,"").slice(0,8)
  const start = digits.selectionStart
  const offset = digits.value.slice(0,start).replace(/\D/g,"").length
  digits.value = code.replace(/^(\d{4})(\d)/,"$1 $2")
  digits.setSelectionRange(offset + Number(offset > 4),offset + Number(offset > 4))
  get("confirm").disabled = state.busy || code.length !== 8 || Date.now() < retryAt
}
digits.oninput = updateCode
get("pin").onsubmit = async event => {
  event.preventDefault()
  if (get("confirm").disabled) return
  const before = ++serial
  state.busy = true
  digits.readOnly = true
  updateCode()
  const result = await chrome.runtime.sendMessage({ type:"bind",code:digits.value.replace(" ","") }).catch(()=>({error:"offline"}))
  digits.readOnly = false
  if (before !== serial) return
  state.busy = false
  if (!result.error) { clear(); return refresh() }
  const status = get("status")
  if (result.status === 429) {
    retryAt = Date.now() + result.retry * 1000
    status.textContent = "尝试过多，请在 " + time(retryAt) + " 后重试"
    setTimeout(updateCode,result.retry * 1000 + 10)
  } else if (!result.status || result.status >= 500) {
    status.textContent = "连接中断，未确认绑定。请检查网络或重新取码。"
  } else {
    status.textContent = "绑定码无效，请向机器人重新获取插件码。"
  }
  updateCode()
  if (result.status < 500 && result.status !== 429) digits.select()
}

async function refresh() {
  if (state.busy || document.hidden) return
  const before = ++serial
  const tab = (await chrome.tabs.query({ active:true,currentWindow:true }))[0]
  if (before !== serial) return
  const page = parseTarget(tab?.url)
  const path = page ? page.kind+page.chain+page.id : ""
  if (state.tab !== 2 && state.path !== path && (path || state.path)) {
    state.target = path ? { chain:page.chain,[page.kind==="pair"?"pair":"ca"]:page.id } : null
    state.path = path
  }
  const result = await chrome.runtime.sendMessage({
    type:"sync",key:state.key,source:state.source,minutes:state.minutes,chain:state.chain,
    target:state.target,live:state.tab === 1,devices:state.tab === 2,
  }).catch(() => ({ error:"无法连接扩展后台" }))
  if (before !== serial) return
  if (!result) {
    clear()
    get("status").textContent = "请从 Chrome 工具栏打开 Meme 雷达侧栏。"
    return
  }
  if (result.changed || (result.me && state.access != null && state.access !== result.me.accessVersion)) {
    const key = result.key || state.key
    clear()
    state.key = key
    return refresh()
  }
  if (result.signedOut && !get("login").hidden) return guestAppearance(tab)
  if (result.signedOut || result.error) {
    const key = state.key
    clear()
    if (result.error) state.key = key
    get("disconnect").hidden = !result.error || !key
    get("login").hidden = !result.signedOut
    if (result.signedOut) {
      const ticket = serial
      const config = await chrome.runtime.sendMessage({type:"config"}).catch(()=>({}))
      if (!config || ticket !== serial) return
      await guestAppearance(tab)
      if (ticket !== serial) return
      const paused = config.localProduction && !config.botUrl
      get("pin").hidden = !!paused
      if (paused) get("login").querySelector("p").textContent = "已连接本机 V2。Telegram 收信暂未开启，接通专用机器人后可绑定插件。"
      get("bot").hidden = !config.botUrl
      if (config.botUrl) get("bot").href = config.botUrl
    }
    if (result.error && (!result.status || result.status >= 500))
      showReception(get("reception"), {state:result.status ? "unavailable" : "service"})
    if (result.error && result.status) get("status").textContent = result.error + " · 正在重试"
    return
  }
  if (get("status").textContent.endsWith("正在重试")) get("status").textContent = ""
  const hint="交易池暂未核实基础币，显示当前榜单。"
  if (result.unresolved || get("status").textContent===hint)get("status").textContent=result.unresolved?hint:""
  const entry = tab?.url?.startsWith(RADAR_ORIGIN + "/") && siteSkin(new URL(tab.url))
  render(result, entry || "cat")
  state.until = Date.now() + 15000
}
chrome.runtime.onMessage.addListener(message => {
  if (message.type === "invalidate") { clear(); refresh() }
  if (message.type === "guest-skin-changed" && !get("login").hidden) refresh()
})
setInterval(() => {
  if (state.until && Date.now() > state.until) offline()
},1000)
function offline() {
  if (!get("login").hidden) return
  clear()
  showReception(get("reception"), {state:"service"})
}
window.addEventListener("offline", offline)
function resume() {
  if (document.hidden) return
  refresh()
}
window.addEventListener("online", resume)
window.addEventListener("pageshow", resume)
window.addEventListener("focus", resume)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return resume()
  const { key, access, tab, chain, minutes } = state
  clear()
  state = { key, access, tab, chain, minutes }
})
async function loop() {
  if (!document.hidden) await refresh()
  setTimeout(loop,1500)
}
loop()
