import {
  $,
  $$,
  view,
  pop,
  sheet,
  search,
  matches,
  clean,
  icon,
  act,
  btn,
  status,
  empty,
  accountIcon,
  pages,
  choices,
  defaults,
  sources,
  coin,
  clock,
  short,
  findBox,
  distinct,
  storage,
  useQuotes,
  hideChoices,
  changeTheme,
} from "./ui.js"
import { launchBadge } from "./token.js"
import { createBoards } from "./boards.js"
import { createFocus } from "./tracking.js"
import { createAdmin } from "./admin.js"

// A V1.3 process can serve newer desk scripts from disk. Only load new routes after capability discovery.
let webAlerts
let alertForm
const alertsModule = "./web-alerts.js"
function syncAlerts(data) {
  const active = !!(data.webToastV1 && data.webToastDesk && data.bot && data.phase === "接收中")
  if (!active || webAlerts) return webAlerts?.observe(active)
  void import(alertsModule).then(module => {
    webAlerts = module
    if (data === ctx.data) module.observe(active)
  }).catch(() => {})
}

const prefKey = "meme-radar.preferences.v1"
function preferences() {
  const values = { ...defaults }
  const input = storage("getItem", null, prefKey)
  if (!input) return values
  try {
    const saved = JSON.parse(input)
    for (const key of Object.keys(values)) {
      const value = saved[key]
      if (
        typeof value === typeof values[key] &&
        Object.hasOwn(key === "source" ? sources : choices[key], value)
      )
        values[key] = value
    }
  } catch {
    return values
  }
  return values
}

const prefs = preferences()
const blank = {
  bot: null,
  phase: "读取中",
  groups: [],
  account: null,
  events: [],
  quotes: {},
  board: null,
  focus: null,
}
const ctx = {
  route: "home",
  tab: 0,
  layer: "",
  detailGroups: null,
  data: blank,
  prefs,
  home: { ...prefs, groups: null, board: "" },
  stream: { ...prefs, groups: null },
  savePrefs,
  setTheme: changeTheme,
  navigate,
  render,
  refresh,
  lookup,
  openSheet,
  closeSheet,
  modal,
  closePop,
  toast,
  get: (path) => request(path),
  post: (path, body) => request(path, body),
  groups: () => admin.groups(),
  groupName: (id) => admin.groups().find((g) => g.id === Number(id))?.name ?? "未知群聊",
  rules: () => tracking.rules(),
}
const boards = createBoards(ctx)
const tracking = createFocus(ctx)
const admin = createAdmin(ctx)
const modules = [boards, tracking, admin]
const sections = { home: boards, stream: boards, focus: tracking, groups: admin, settings: admin }
const positions = new Map()
let paused = false
let pending = 0
let loaded = false
let failure = ""
let version = 0
let timer
let deep
let restoreFocus
let previousFocus
let searchVersion = 0

function savePrefs(values) {
  const update = Object.fromEntries(
    Object.keys(defaults)
      .filter((k) => Object.hasOwn(values, k))
      .map((k) => [k, values[k]]),
  )
  const updated = { ...prefs, ...update }
  if (storage("setItem", JSON.stringify(updated), prefKey) === null) throw Error("浏览器限制存储，偏好未保存")
  Object.assign(prefs, update)
  Object.assign(ctx.home, update)
  Object.assign(ctx.stream, update)
}
let legacyUntil = 0
async function request(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(16000),
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => null)
  if (!response) throw Error("本机服务暂不可用，请确认已启动 Meme 雷达")
  // A running v1 service may already be serving the new JS from disk.
  if (response.status === 400 && path.startsWith("/desk/snapshot?") && path.includes("detailCa=")) {
    const basic = new URL(path, location.origin)
    basic.searchParams.delete("detailCa")
    basic.searchParams.delete("detailChain")
    legacyUntil = Date.now() + 60000
    return request(basic.pathname + basic.search)
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || !result || (body && result.error)) throw Error(result?.error || "读取失败，请稍后重试")
  if (path.startsWith("/focus/") && result.bot != null && result.bot !== ctx.data.bot)
    throw Error("连接已变化，请刷新")
  return result
}

function toast(text) {
  const el = $("#toast")
  clearTimeout(timer)
  el.textContent = text
  el.hidden = false
  ;(pop.open ? pop : document.body).append(el)
  timer = setTimeout(() => (el.hidden = true), 2800)
}
function closePop() {
  if (!pop.open) return
  if (pop.contains($("#toast"))) document.body.append($("#toast"))
  alertForm?.destroy()
  alertForm = undefined
  pop.close()
  pop.replaceChildren()
  previousFocus?.focus({ preventScroll: true })
}
function modal(title, body, kind = "", cls = "") {
  closePop()
  hideChoices()
  matches.hidden = true
  previousFocus = document.activeElement
  pop.className = cls
  pop.dataset.kind = kind
  pop.innerHTML = `<div class="bar dialogHead"><h2 id="popTitle">${title}</h2>${act("closePop", icon("close", 22), "", "x", "关闭")}</div><div class="modalBody">${body}</div>`
  pop.showModal()
  pop.querySelector('input[type="search"],[autofocus]')?.focus()
}

function closeSheet() {
  if (sheet.hidden) return
  hideChoices()
  sheet.hidden = true
  $("#veil").hidden = true
  document.body.classList.remove("lock")
  $$(".selected").forEach((el) => el.classList.remove("selected"))
  sheet.replaceChildren()
  ctx.layer = ""
  stopMarket()
  ctx.asset = null
  const trigger = restoreFocus?.isConnected
    ? restoreFocus
    : $$("[data-a=token]").find((el) => el.dataset.id === restoreFocus?.dataset.id)
  trigger?.focus({ preventScroll: true })
}
function openSheet(title, body, key, action = "", text = "保存修改") {
  closePop()
  const trigger = document.activeElement
  closeSheet()
  hideChoices()
  matches.hidden = true
  restoreFocus = matches.contains(trigger) ? search : trigger
  ctx.layer = key
  sheet.innerHTML = `<div class="bar dialogHead"><h2 id="sheetTitle">${title}</h2>${act("closeSheet", icon("close", 22), "", "x", "关闭")}</div><div class="sheetBody">${body}</div>${action ? `<div class="footer">${btn("closeSheet", "取消")}${btn(action, text, "", "", "primary")}</div>` : ""}`
  sheet.hidden = false
  $("#veil").hidden = key === "token" && innerWidth >= 1100
  if (!$("#veil").hidden) document.body.classList.add("lock")
  sheet.scrollTop = 0
  sheet.querySelector("button").focus({ preventScroll: true })
}

$("#nav").innerHTML = Object.entries(pages)
  .map(
    ([id, [name, ic]], j) =>
      (j === 0 ? "<small>工作台</small>" : j === 3 ? "<hr><small>管理</small>" : "") +
      act(
        "nav",
        icon(ic, 21) + "<span>" + name + "</span>" + (j === 1 ? '<i class="dot mint"></i>' : ""),
        id,
      ),
  )
  .join("")
$("#logo").innerHTML = icon("radar", 37)
$("#searchIcon").innerHTML = icon("glass", 19)

function header(data = ctx.data) {
  const connected = !!data.bot
  const online = connected && data.phase === "接收中" && !failure
  const phase = failure ? "接收中断" : data.phase
  const state = online ? "同步正常" : phase
  $("#account").innerHTML =
    accountIcon +
    "<div>Telegram<small>" +
    status(online ? "已连接" : phase, online ? "mint" : "muted") +
    "</small></div>" +
    icon("right", 15)
  $("#account").setAttribute("aria-label", "Telegram 连接设置")
  $("#connection").textContent = online ? "" : phase
  $("#connection").title = failure || data.error || "查看机器人连接"
  $("#nav .dot").hidden = !online
  const canPause = ["home", "stream", "focus"].includes(ctx.route) && connected
  $("#sync").innerHTML =
    `${status(paused ? "已暂停" : state, paused ? "gold" : online ? "mint" : "red")}<time>${clock(data.lastSync / 1000)}</time>${canPause ? btn("pause", `<span>${paused ? "恢复刷新" : "暂停刷新"}</span>`, paused ? "play" : "pause", "", "pause") : ""}`
  $("#sync .pause")?.setAttribute("aria-label", paused ? "恢复刷新" : "暂停刷新")
  $("h1").textContent = pages[ctx.route][0]
  $$("#nav button").forEach((b) => {
    const active = ctx.route === b.dataset.id
    b.classList.toggle("active", active)
    if (active) b.setAttribute("aria-current", "page")
    else b.removeAttribute("aria-current")
  })
}

function render() {
  if (!loaded) return
  hideChoices()
  const scrolled = $(".tableScroll")?.scrollLeft
  const input = document.activeElement
  const remember =
    view.contains(input) && input.tagName === "INPUT" && input.id
      ? [input.id, input.selectionStart, input.selectionEnd]
      : null
  header()
  view.className = ctx.route
  const alert = failure
    ? `<div class="warning">${clean(failure)}　${btn("retryDesk", "重新读取", "refresh")}</div>`
    : ""
  view.innerHTML = alert + sections[ctx.route].render()
  if (scrolled && $(".tableScroll")) $(".tableScroll").scrollLeft = scrolled
  if (remember) {
    const field = document.getElementById(remember[0])
    if (field) {
      field.focus({ preventScroll: true })
      if (remember[1] != null) field.setSelectionRange(remember[1], remember[2])
    }
  }
}

function query() {
  const filters = ctx.route === "stream" ? ctx.stream : ctx.route === "home" ? ctx.home : null
  const params = new URLSearchParams({
    window: String(ctx.route === "stream" ? 60 : ctx.home.period),
    chain: filters?.chain ?? "all",
  })
  const groups = filters?.groups ?? ctx.detailGroups
  if (groups) {
    if (!groups.length) params.set("scope", "none")
    groups.forEach((id) => params.append("group", id))
  }
  if (ctx.asset?.legacy && ctx.asset.verified && Date.now() >= legacyUntil) {
    params.set("detailChain", ctx.asset.chain)
    params.set("detailCa", ctx.asset.ca)
  }
  return "/desk/snapshot?" + params
}

function editing() {
  return (
    pop.open ||
    (!sheet.hidden && ctx.layer !== "token") ||
    !!$("#botToken")?.value ||
    !matches.hidden ||
    !$("#choices").hidden ||
    (view.contains(document.activeElement) && document.activeElement.tagName === "INPUT")
  )
}
let capability
function stopMarket() {
  clearTimeout(ctx.asset?.timer)
  ctx.asset?.controller?.abort()
}

function redraw() {
  if (!ctx.asset) return
  const y = sheet.scrollTop
  boards.action("token", ctx.asset.ca)
  sheet.scrollTop = y
}

function fallbackMarket(asset) {
  capability = { enabled: false }
  asset.legacy = true
  asset.market = null
  asset.notice = "独立行情未开启，请升级或启用本机服务。仅显示群聊快照。"
  redraw()
  if (asset.verified) void refresh()
}

function retainedProgress(asset, reason) {
  const d = asset.data
  if (!d?.launchProgress?.data) return null
  const missing = { state: "error", data: null, reason }
  return {
    detail: {
      ...d,
      holders: missing,
      trades: { m5: missing, h1: missing },
      launchProgress: { ...d.launchProgress, state: "stale", reason },
    },
  }
}

async function lookup(asset) {
  if (document.hidden || asset !== ctx.asset || asset.legacy) return
  stopMarket()
  const controller = new AbortController()
  asset.controller = controller
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
  const current = () => ctx.asset === asset && asset.controller === controller && !controller.signal.aborted
  const options = { cache: "no-store", redirect: "error", signal }
  let delay = 2000
  try {
    if (!capability) {
      const response = await fetch("/market/status", options)
      if (!current()) return
      if (!response.ok && response.status !== 404) throw Error()
      const status = response.ok ? await response.json() : null
      if (!current()) return
      capability = status?.version === 1 && status.enabled ? status : { enabled: false }
    }
    if (!capability.enabled) return fallbackMarket(asset)
    const response = await fetch("/market/lookup", {
      ...options,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chain: asset.chain, ca: asset.ca }),
    })
    if (!current()) return
    if (response.status === 404) return fallbackMarket(asset)
    if (response.status === 503) capability = undefined
    if (!response.ok) {
      asset.market = response.status === 429 ? retainedProgress(asset, "limited") : null
      if (response.status === 429) {
        delay = Math.max(2000, Number(response.headers.get("Retry-After")) * 1000 || 5000)
        asset.retryAt = Date.now() + delay
        asset.notice = "本机查询限流，稍后重试"
      } else if ([400, 403, 415].includes(response.status)) {
        asset.notice = response.status === 400 ? "链或地址无效" : "本机服务拒绝查询"
        delay = 0
      } else throw Error()
    } else {
      const result = await response.json()
      if (!current()) return
      if (result.version !== 1 || result.chain !== asset.chain || result.ca !== asset.ca) throw Error()
      asset.retryAt = 0
      asset.market = result
      asset.notice = ""
      asset.detailEnabled = capability.tokenDetail
      delay = Math.max(2000, result.retryAfterMs || 0)
    }
  } catch {
    if (!current()) return
    asset.market = retainedProgress(asset, signal.aborted ? "timeout" : "upstream")
    asset.notice = signal.aborted ? "行情查询超时，正在重试" : "本机行情服务暂不可用，正在重试"
  }
  if (delay) asset.timer = setTimeout(() => lookup(asset), delay)
  redraw()
}

async function refresh(automatic = false) {
  if (automatic && (pending || document.hidden)) return false
  const asset = ctx.asset
  const stamp = ++version
  if (asset && !automatic) redraw()
  const url = query()
  pending++
  try {
    const data = await request(url)
    if (stamp !== version || asset !== ctx.asset) return false
    syncAlerts(data)
    const changed = loaded && ctx.data.bot !== data.bot
    // Keep the form and reading position, but still observe disconnects and account changes.
    if (!changed && automatic && (paused || editing())) {
      failure = ""
      header(data)
      return false
    }
    if (changed) {
      if (!asset || pop.dataset.kind !== "public") closePop()
      if (!asset) closeSheet()
      search.value = ""
      matches.hidden = true
      positions.clear()
      ctx.home.groups = ctx.stream.groups = ctx.detailGroups = null
      hideChoices()
      deep = null
      paused = false
    }
    if (asset && url.includes("detailCa=")) asset.detailRead = true
    ctx.syncFailed = false
    const watchToken = ctx.asset?.ca
    failure = ""
    ctx.data = data
    useQuotes(data.quotes)
    loaded = true
    render()
    if (watchToken) {
      redraw()
      $$(".row[data-a=token]").forEach((row) =>
        row.classList.toggle("selected", row.dataset.id === watchToken),
      )
    }
    if ((changed || asset?.legacy) && url !== query()) return refresh()
    await openDeepLink()
    return true
  } catch (error) {
    if (stamp !== version || asset !== ctx.asset) return false
    webAlerts?.observe(false)
    failure = error.message
    ctx.syncFailed = true
    if (asset) {
      if (pop.dataset.kind !== "public") closePop()
      ctx.data = blank
      useQuotes(blank.quotes)
      matches.hidden = true
      searchVersion++
      redraw()
    }
    if (!loaded) {
      header()
      view.innerHTML = `<section class="card">${empty("无法同步工作台", clean(failure), btn("retryDesk", "重试", "refresh"))}</section>`
    } else if (asset || !editing()) render()
    else header()
    if (!automatic && !asset) toast(failure)
    return false
  } finally {
    pending--
  }
}

function place() {
  return ctx.route + "/" + ctx.tab
}

async function navigate(route, tab = 0, remember = true) {
  const target = Object.hasOwn(pages, route) ? route : "home"
  positions.set(place(), window.scrollY)
  closePop()
  closeSheet()
  hideChoices()
  matches.hidden = true
  search.value = ""
  search.blur()
  ctx.route = target
  ctx.tab = ["settings", "focus"].includes(target) && [1, 2, 3].includes(Number(tab)) ? Number(tab) : 0
  const link = "/#" + target + (ctx.tab ? "/" + ctx.tab : "")
  if (remember && location.pathname + location.search + location.hash !== link)
    history.pushState(null, "", link)
  if (remember) {
    deep = null
    ctx.detailGroups = null
  }
  if (!["home", "stream", "focus"].includes(target)) paused = false
  header()
  view.setAttribute("aria-busy", "true")
  if (deep?.chain) {
    const next = deep
    deep = null
    boards.action("token", next.ca, null, next.chain)
  }
  await refresh()
  view.removeAttribute("aria-busy")
  window.scrollTo(0, positions.get(place()) || 0)
}

async function openDeepLink() {
  if (!deep || !ctx.data.bot) return
  const next = deep
  deep = null
  if (next.ca) return dispatch("token", next.ca)
  if (next.find) {
    await dispatch("addPerson")
    const field = $("#candidateSearch")
    if (next.q && field) {
      field.value = next.q
      field.dispatchEvent(new Event("input", { bubbles: true }))
    }
    return
  }
  if (next.key) return dispatch(next.edit ? "editPerson" : "profile", next.key)
}

function validSol(ca) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) return false
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
  const n = [...ca].reduce((v, c) => v * 58n + BigInt(alphabet.indexOf(c)), 0n)
  return ca.match(/^1*/)[0].length + (n ? Math.ceil(n.toString(2).length / 8) : 0) === 32
}

function restore() {
  const [part, tab] = location.hash.slice(1).split("/")
  const params = new URLSearchParams(location.search)
  const route = Object.hasOwn(pages, part) ? part : location.pathname.slice(1)
  const ca = params.get("token") || part
  const chain = params.get("chain")
  const width = Number(params.get("window"))
  if (Object.hasOwn(choices.chain, chain)) ctx.home.chain = chain
  if (Object.hasOwn(choices.period, width)) ctx.home.period = width
  const groups = params
    .getAll("group")
    .map(Number)
    .filter((n) => n && Number.isSafeInteger(n))
  const scope = params.has("group") || params.get("scope") === "none" ? groups : null
  ctx.detailGroups = route === "focus" && params.has("token") ? scope : null
  if (route === "radar" || !route || route === "home") {
    if (scope) ctx.home.groups = scope
  }
  if (route === "stream" && scope) ctx.stream.groups = scope
  const key = params.get("person")
  const focusTab = route === "focus" ? params.get("tab") : null
  const legacyTab = ["people", "activity", "joint", "alerts"].indexOf(focusTab)
  const evm = /^0x[0-9a-fA-F]{40}$/.test(ca)
  const valid = (evm && ["ethereum", "bsc"].includes(chain)) || (chain === "solana" && validSol(ca))
  const legacy = (!chain || chain === "all") && (evm || validSol(ca))
  deep =
    (valid || legacy) && params.getAll("token").length <= 1 && params.getAll("chain").length <= 1
      ? { ca: evm ? ca.toLowerCase() : ca, chain: valid ? chain : null }
      : /^[a-f\d-]{36}$/i.test(key)
        ? { key, edit: params.has("edit") }
        : null
  if (!deep && focusTab === "find") deep = { find: true, q: params.get("q") }
  return navigate(route === "radar" ? "home" : route, tab ?? legacyTab, false)
}

function picker(key) {
  const groups = ctx.groups().filter((g) => g.active)
  const ids = ctx[key].groups
  const names = distinct(groups.map((g) => g.category))
  modal(
    "选择查看范围",
    `${findBox("filterGroup", "", "查找监控中的群聊")}<div class="pills">${["全部", ...names].map((n) => act("pickCat", clean(n), n, "btn")).join("")}</div>
    <div class="scrollList">${groups.map((g) => `<label class="checkLine"><input name="pick" type="checkbox" value="${g.id}" ${!ids || ids.includes(g.id) ? "checked" : ""}>${clean(g.name)}<small>${clean(g.category)}</small></label>`).join("") || "<p>暂无正在监控的群聊。</p>"}</div>
    <p id="pickCount"></p><p>筛选仅影响当前视图，其他群聊仍会接收消息。</p>
    ${act("nav", "管理监控群聊" + icon("right", 15), "groups", "mint")}
    <div class="footer">${btn("pickCat", "重置", "", "全部")}${btn("apply", "应用筛选", "", key, "primary")}</div>`,
    "picker",
    "picker",
  )
  countPick()
}
function countPick() {
  $("#pickCount").textContent =
    "已选 " + $$("input[name=pick]:checked").length + " / " + $$("input[name=pick]").length + " 个群聊"
}
async function dispatch(a, id, b) {
  switch (a) {
    case "nav":
      return navigate(id)
    case "webToastSettings": {
      const { configure } = await import(alertsModule)
      modal("网页弹窗", '<div id="alertPrefs"></div>', "alerts", "alertDialog")
      alertForm = configure($("#alertPrefs"))
      return
    }
    case "settings":
      return navigate("settings", id)
    case "focusTab":
      return navigate("focus", id)
    case "closeSheet":
      return closeSheet()
    case "closePop":
      return closePop()
    case "appearance":
      return changeTheme(id) || toast("外观仅在本次浏览生效")
    case "retryDesk":
      return refresh()
    case "pause": {
      paused = !paused
      header()
      if (!paused) await refresh()
      return
    }
    case "copy": {
      if (
        navigator.clipboard &&
        (await navigator.clipboard.writeText(id).then(
          () => true,
          () => false,
        ))
      )
        return toast("已复制 CA")
      return modal(
        "复制 CA",
        `<input id="fullAddress" readonly value="${clean(id)}" aria-label="完整合约地址" autofocus>`,
        "public",
      )
    }
    case "saveOrder":
      savePrefs({ order: ctx.stream.order, mode: ctx.stream.mode })
      render()
      return toast("已保存实时信号显示方式和排序")
    case "picker":
      return picker(id)
    case "pickCat": {
      const groups = ctx.groups()
      $$("input[name=pick]").forEach(
        (i) => (i.checked = id === "全部" || groups.find((g) => g.id === +i.value)?.category === id),
      )
      $$(".pills [data-a=pickCat]").forEach((el) => el.classList.toggle("on", el.dataset.id === id))
      return countPick()
    }
    case "apply": {
      const ids = $$("input[name=pick]:checked").map((i) => Number(i.value))
      if (!ids.length) return toast("请至少选择一个正在监控的群聊")
      ctx[id].groups = ids.length === ctx.groups().filter((g) => g.active).length ? null : ids
      if (id === "stream") ctx.stream.n = 30
      closePop()
      if (!ctx.asset) closeSheet()
      return refresh()
    }
  }
  if (a === "token") {
    await boards.action(a, id, b)
    if (ctx.layer === "token") {
      if (!ctx.asset.legacy) void refresh()
      $$(".row[data-a=token]").forEach((row) => row.classList.toggle("selected", row.dataset.id === id))
    }
    return
  }
  for (const section of modules) await section.action(a, id, b)
}

function searchItems() {
  const term = search.value.trim().toLowerCase()
  const sequence = ++searchVersion
  const groups = ctx
    .groups()
    .filter((g) => [g.name, g.title].some((s) => s.toLowerCase().includes(term)))
    .slice(0, 3)
  const coins = Object.entries(ctx.data.quotes)
    .filter(([ca, q]) => [ca, q.symbol, q.name].some((s) => s?.toLowerCase().includes(term)))
    .slice(0, 5)
  const people = new Map()
  for (const p of ctx.data.focus?.people || [])
    if (p.name.toLowerCase().includes(term)) people.set(p.personKey, p.name)
  for (const e of ctx.data.events)
    if (e.personKey && e.name?.toLowerCase().includes(term)) people.set(e.personKey, e.name)
  function show() {
    const section = (name, body) => (body ? "<small>" + name + "</small>" + body : "")
    matches.innerHTML =
      section(
        "代币",
        coins
          .map(([ca]) => act("token", coin(ca, true) + "<small>" + clean(short(ca)) + "</small>", ca))
          .join(""),
      ) +
        section(
          "成员",
          Array.from(people)
            .slice(0, 4)
            .map(([k, name]) => act("profile", clean(name), k))
            .join(""),
        ) +
        section(
          "群聊",
          groups
            .map((g) =>
              act(
                "editGroup",
                clean(g.name) + status(g.active ? "监控中" : "未监控", g.active ? "mint" : "muted"),
                g.id,
              ),
            )
            .join(""),
        ) || "<p>没有匹配项</p>"
  }
  matches.hidden = false
  show()
  if (!term || !ctx.data.focus) return
  ctx
    .get("/focus/people?q=" + encodeURIComponent(term))
    .then((data) => {
      if (
        sequence !== searchVersion ||
        matches.hidden ||
        (!matches.contains(document.activeElement) && document.activeElement !== search)
      )
        return
      data.people.forEach((p) => people.set(p.personKey, p.name))
      show()
    })
    .catch(() => {})
}

function report(err) {
  toast(err.message || "操作失败，请重试")
}
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-a]")
  if (!e.target.closest(".searchBox") || e.target.closest("#matches button")) matches.hidden = true
  if (e.target === pop) {
    const r = pop.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePop()
    return
  }
  if (!button) return
  if (
    ctx.layer === "token" &&
    !sheet.contains(button) &&
    !pop.contains(button) &&
    !["copy", "token", "period", "picker", "appearance", "retryDesk", "retryBoards"].includes(
      button.dataset.a,
    )
  )
    closeSheet()
  dispatch(button.dataset.a, button.dataset.id, button).catch(report)
})
document.addEventListener("change", (e) => {
  const el = e.target
  if (el.name === "pick") return countPick()
  const key = el.dataset.select
  for (const section of modules)
    Promise.resolve()
      .then(() => section.change?.(key, el.value, el))
      .catch(report)
})
document.addEventListener("input", (e) => {
  const el = e.target
  if (el === search) return searchItems()
  if (el.id === "filterGroup") {
    const term = el.value.trim().toLowerCase()
    return $$("input[name=pick]").forEach(
      (i) => (i.parentElement.hidden = !ctx.groupName(+i.value).toLowerCase().includes(term)),
    )
  }
  for (const section of modules)
    Promise.resolve()
      .then(() => section.input?.(el))
      .catch(report)
})
search.addEventListener("focus", searchItems)
pop.addEventListener("cancel", (e) => {
  e.preventDefault()
  closePop()
})
document.addEventListener("keydown", (e) => {
  if (e.isComposing || pop.open || e.target.closest("#discussionAlerts")) return
  if (e.key === "Escape") {
    if (!matches.hidden) {
      matches.hidden = true
      search.blur()
      return
    }
    if (!sheet.hidden) return closeSheet()
    if (ctx.route === "home" && ctx.home.board) dispatch("expand", "").catch(report)
  }
  if ((e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key === "k")) && !e.target.closest("input,textarea")) {
    e.preventDefault()
    search.focus()
    return
  }
  if (!matches.hidden && e.target.closest(".searchBox")) {
    const list = $$("#matches button")
    if (e.key === "Enter" && e.target === search) {
      e.preventDefault()
      return list[0]?.click()
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      ;(list[list.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)] || search).focus()
    }
  }
  if (["Enter", " "].includes(e.key) && e.target.matches("[role=button]")) {
    e.preventDefault()
    e.target.click()
  }
})
window.addEventListener("focus", () => {
  if (!ctx.syncFailed && ctx.data.webToastV1) syncAlerts(ctx.data)
})
window.addEventListener("popstate", restore)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return stopMarket()
  if (ctx.asset?.lookup) void lookup(ctx.asset)
  void refresh(true)
})
setInterval(() => {
  if (document.hidden) return
  // Clock-based transitions must continue during backoff and while a dialog pauses the board.
  if (ctx.asset?.data?.launchProgress) redraw()
  if (paused || pending || editing() || failure)
    $$(".launchBadge").forEach((el) => {
      const token = ctx.data.board?.tokens[el.dataset.key]
      if (token) el.outerHTML = launchBadge(token)
    })
  void refresh(true)
}, 2000)
restore()
