export { usd, changeText } from "../numbers.js"

const paths = {
  radar:
    "M20.5 9.2a9 9 0 1 1-5.7-5.7M16.98 11.6a5 5 0 1 1-4.6-4.58M12 12l8.3-8.3M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  home: "M3 4Q3 3 4 3H9Q10 3 10 4V9Q10 10 9 10H4Q3 10 3 9ZM14 4Q14 3 15 3H20Q21 3 21 4V9Q21 10 20 10H15Q14 10 14 9ZM3 15Q3 14 4 14H9Q10 14 10 15V20Q10 21 9 21H4Q3 21 3 20ZM14 15Q14 14 15 14H20Q21 14 21 15V20Q21 21 20 21H15Q14 21 14 20Z",
  pulse: "M2 12h4l3.5-9 5 18 3.5-9h4",
  focus:
    "M8 3H5q-2 0-2 2v3m13-5h3q2 0 2 2v3M3 16v3q0 2 2 2h3m13-5v3q0 2-2 2h-3M14.8 9a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0M7 17q.5-3.1 5-3.1t5 3.1",
  people:
    "M15.5 21v-1.5c0-2.8-2-4.5-5-4.5H7c-3 0-5 1.7-5 4.5V21M12.5 7.5a3.8 3.8 0 1 1-7.6 0 3.8 3.8 0 1 1 7.6 0M16 4c4 .9 4 6.1 0 7M18 15q4 .7 4 5v1",
  gear: "M10 2h4l.6 2.6 2.08.86L19 4l2 3.45-2 1.9.2 2.2 2.5 1.45-1 3.75-2.8-.2-1.6 1.65.18 2.65L13 22l-1.57-2.5-2.06-.2L7.35 21 4 18.7l1.2-2.7-.93-1.9L2 13.3V9.8l2.58-.7 1-1.98L4.25 5 7.5 3l1.34 1.6ZM15.25 12a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 1 1 6.5 0",
  glass: "M17.3 10.5a6.9 6.9 0 1 1-13.8 0 6.9 6.9 0 1 1 13.8 0M15.4 15.4 21 21",
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  left: "m15 6-6 6 6 6",
  pause: "M8.5 5v14m7-14v14",
  fire: "M13 2c1 5-4.5 7-3.4 11-2-1-3-3.5-3-5C1 14 4 22 12 22s11-8 4.9-15c.2 3-1.4 4.3-1.4 4.3S17 6 13 2zM9.6 21C8 18 10 16 12 14c1 2.2 4 3.9 2 7",
  trend: "m2 17 7-7 4.3 4.3 8-8M15 6h6.5v6.5",
  spark: "m10.2 6.5 1.8 5.6 5.7 1.9-5.7 1.8-1.8 5.7-1.8-5.7-5.7-1.8 5.7-1.9zM18 2v6.5m-3.25-3.25h6.5",
  msg: "M5 4H19a2 2 0 0 1 2 2V16a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2M7 9h10M7 13h6",
  info: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 11v5m0-9v.3",
  cube: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.6 4.6l8.9 5.1",
  rise: "M5 18 18 5M7 5h11v11",
  order: "M12 3v17m-6-6 6 6 6-6",
  copy: "M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5v-.5Q15 3 13 3H5Q3 3 3 5v8q0 2 2 2",
  star: "m12 2 3 6.4 7 1-5 4.9 1.2 7-6.2-3.4-6.2 3.4L7 14.3l-5-4.9 7-1Z",
  toggle: "m4 7 16 0M4 17h16M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 1 0 4 0",
  close: "m6 6 12 12m0-12L6 18",
  plus: "M5 12h14M12 5v14",
  check: "M4 13l5 5L20 6",
  link: "M14 3h7v7m-10 3L21 3M10 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-5",
  bell: "M4 17h16c-4-4 0-12-8-13S8 13 4 17M10 20q2 3 4 0M12 2v2",
  bot: "M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2M12 7V3H9M8.5 12v2m7-2v2M1 12v3m22-3v3",
  clock: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 6v6l4 2",
  edit: "m4 15 12-12q1-1 2 0l3 3q1 1 0 2L9 20l-6 1zM14 5l5 5",
  shield: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 12l3 3 5-6",
  folder: "M3 5q0-1 1-1h5l3 3h8q1 0 1 1v11q0 1-1 1H4q-1 0-1-1ZM3 10h18",
  alert: "M12 3 1.7 20h20.6ZM12 9v5m0 3v.3",
  refresh: "M20 5v6h-6m6 0a8 8 0 1 0-1 5",
  person: "M16 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 21v-1q0-5 7-5t7 5v1",
  mute: "M2 2 22 22M5 7q0 9-2 10h14M9 4q8-2 9 6l.5 4M10 20q2 3 4 0",
  eye: "M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  list: "M4 6h1m3 0h12M4 12h1m3 0h12M4 18h1m3 0h12",
  play: "M6 4l13 8-13 8Z",
  xgrid: "M3 4h18v16H3zM9 4v16m6-16v16",
  main: "M3 4h18v16H3zM14 4v16m0-8h7",
  dots: "M4 12h.3M12 12h.3M20 12h.3",
  arrow: "M5 12h14m-6-6 6 6-6 6",
}
Object.assign(paths, {
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1.5v2.2M12 20.3v2.2M1.5 12h2.2m16.6 0h2.2M4.6 4.6l1.55 1.55M17.8 17.8l1.55 1.55M19.4 4.6l-1.55 1.55M6.2 17.8l-1.55 1.55",
  moon: "M21.2 14.1A9.35 9.35 0 0 1 9.9 2.8 9.4 9.4 0 1 0 21.2 14.1Z",
  unfold: "m7.5 9 4.5-4.5L16.5 9m-9 6 4.5 4.5 4.5-4.5",
  layers: "m12 3 10 5-10 5L2 8zM2 12.2l10 5 10-5M2 16.5l10 5 10-5",
  up: "m6 10 6-6 6 6M12 4v16",
  gear: "m10.1 2-1 2.6-1.6.7-2.6-1L2.8 8l1.9 2.1v3.5L2.8 16l2.1 3.6 2.6-.9 1.6.7 1 2.6h3.8l1-2.6 1.6-.7 2.6.9 2.1-3.6-1.9-2.4v-3.5L21.2 8l-2.1-3.7-2.6 1-1.6-.7-1-2.6zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
})
const browser = typeof document !== "undefined"
const $ = (q) => browser && document.querySelector(q)
const $$ = (q) => Array.from(document.querySelectorAll(q))
const view = $("#view")
const pop = $("#pop")
const sheet = $("#sheet")
const search = $("#search")
const matches = $("#matches")
const clean = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
const icon = (name, size = 18, cls = "") =>
  `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name === "star" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="${name === "pause" ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
const act = (a, str, id = "", cls = "", tip = "") =>
  `<button type="button" data-a="${a}" data-id="${clean(id)}" class="${cls}" ${tip ? 'title="' + clean(tip) + '" aria-label="' + clean(tip) + '"' : ""}>${str}</button>`
const btn = (a, str, ic = "", id = "", cls = "") => act(a, (ic ? icon(ic, 16) : "") + str, id, "btn " + cls)
const label = (s, c = "mint") => `<span class="tag ${c}">${clean(s)}</span>`
const status = (s, c = "mint") => `<span class="status ${c}"><b class="dot"></b>${clean(s)}</span>`
const check = (on, a, id, tip) =>
  act(a, `<span class="switch ${on ? "on" : ""}"></span>`, id, "switchBtn", tip)
const block = (ic, title, cls = "", more = "", a = "", id = "") =>
  `<div class="blockTitle"><h2>${icon(ic, 21, cls)}${title}</h2>${more ? act(a, more + icon("right", 15), id, "muted more") : ""}</div>`
const segmented = (a, choices, v, cls = "") =>
  `<div class="seg ${cls}">${Object.entries(choices)
    .map(([id, txt]) => act(a, txt, id, String(v) === id ? "on" : ""))
    .join("")}</div>`
const tabs = (a, items, k) =>
  `<div class="tabs">${items.map((s, j) => act(a, s, j, k === j ? "on" : "")).join("")}</div>`
const options = (names) => Object.fromEntries(names.map((n) => [n, n]))
const empty = (title, body = "", button = "") =>
  `<div class="empty">${icon("radar", 36, "muted")}<strong>${title}</strong><small>${body}</small>${button}</div>`
const distinct = (arr) => [...new Set(arr)]
const range = (n) => Array.from({ length: n }, (_, j) => j)
const accountIcon =
  '<svg width="32" height="32" viewBox="0 0 32 32"><circle fill="#268ed3" cx="16" cy="16" r="16"/><path fill="#fff" d="M7 15L24 8q2-1 1 2l-2.5 14q-.2 1.6-2 .6L14 20q-1-.8.2-2l7-6q.7-1-1-.2l-9 5.8-5-1Q4.5 16 7 15"/></svg>'
const chainLogo = (c, z = 16) =>
  c === "ethereum"
    ? `<svg class="eth" aria-hidden="true" width="${z}" height="${z}" viewBox="0 0 20 20"><path fill="#879aff" d="M10 0 3.7 10.4l6.3 3.7zM3.7 11.6 10 20v-4.7z"/><path fill="#556dd3" d="m10 0 6.3 10.4-6.3 3.7zM16.3 11.6 10 20v-4.7z"/><path fill="#34489c" opacity=".6" d="M10 7.5l6.3 2.9-6.3 3.7-6.3-3.7z"/></svg>`
    : `<svg aria-hidden="true" width="${z}" height="${z}" viewBox="0 0 20 20">${c === "bsc" ? '<path d="m10 0 6.5 6.5-2.6 2.6L10 5.2 6.1 9 3.5 6.5ZM0 10l2.6-2.6 2.6 2.6-2.6 2.6Zm14.8 0 2.6-2.6 2.6 2.6-2.6 2.6ZM10 20l-6.5-6.5 2.6-2.6 3.9 3.9 2.6 2.6ZM7.4 10 10 7.4l2.6 2.6-2.6 2.6z" fill="#ffcc42"/>' : '<path d="M1 6l3-3h15l-3 3z" fill="#59efbd"/><path d="M1 8.6h15l3 3H4z" fill="#75b5f6"/><path d="m1 17 3-3h15l-3 3z" fill="#ae82fb"/>'}</svg>`
const colors = ["sky", "gold", "violet", "cyan", "coral", "mint", "pink"]
const pages = {
  home: ["雷达首页", "home"],
  stream: ["实时信号", "pulse"],
  focus: ["重点追踪", "focus"],
  groups: ["群聊管理", "people"],
  settings: ["系统设置", "gear"],
}
const defaults = { period: 15, chain: "all", mode: "single", source: 0, order: "desc" }
const choices = {
  period: { 5: "5 分钟", 15: "15 分钟", 60: "1 小时" },
  chain: { all: "全部链", solana: "Solana", bsc: "BSC", ethereum: "以太坊" },
  mode: { single: "逐条显示", merge: "按代币合并" },
  order: { desc: "最新在前", asc: "最早在前" },
}
const sources = ["全部信号", "成员提及", "机器人播报", "重点人员", "首次发现", "待验证"]
const metrics = (items) =>
  `<div class="summary">${items.map(([txt, val, ic, col, extra, a, id]) => `<button class="card metric" data-a="${a}" data-id="${id}"><span class="tint ${col}">${icon(ic, 22)}</span><span class="nums">${txt}<b>${val}</b></span><small>${extra || ""}</small></button>`).join("")}</div>`
const findBox = (id, value, txt) =>
  `<div class="findbox">${icon("glass", 17)}<input type="search" id="${id}" value="${clean(value)}" placeholder="${txt}" autocomplete="off" aria-label="${txt}"></div>`
const field = (title, body, sub = "") =>
  `<div class="field"><label>${title}</label>${body}${sub ? "<p>" + sub + "</p>" : ""}</div>`
const textInput = (id, value, placeholder, limit = 20) =>
  `<input id="${id}" maxlength="${limit}" value="${clean(value)}" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}">`
const footer = (a, txt, id = "", cancel = "取消") =>
  `<div class="footer">${btn("closePop", cancel)}${btn(a, txt, "", id, "primary")}</div>`
const appearance = $("#appearance")
const themeKey = "meme-radar.theme"
const themes = { light: ["浅色", "sun"], dark: ["深色", "moon"] }
const chainOptions = Object.fromEntries(
  Object.entries(choices.chain).map(([key, name]) => [key, (key === "all" ? "" : chainLogo(key, 17)) + name]),
)
function themeControl(full = false) {
  const theme = document.documentElement.dataset.theme
  return `<div class="appearanceSwitch ${full ? "full" : ""}">${Object.entries(themes)
    .map(
      ([key, [text, ic]]) =>
        `<button type="button" title="${text}外观" aria-label="${text}外观" aria-pressed="${key === theme}" data-a="appearance" data-id="${key}">${icon(ic, full ? 17 : 18)}${full ? text : ""}</button>`,
    )
    .join("")}</div>`
}
function changeTheme(value, save = true) {
  document.documentElement.dataset.theme = value
  const saved = !save || storage("setItem", value, themeKey) !== null
  appearance.innerHTML = themeControl()
  const pane = $(".appearanceSwitch.full")
  if (pane) pane.outerHTML = themeControl(true)
  return saved
}
if (browser) changeTheme(storage("getItem", null, themeKey) === "dark" ? "dark" : "light", false)

const listbox = $("#choices")
const menus = new Map()
let trigger
function choiceLabel(key, id, name) {
  const graphic = () => {
    if (key === "streamChain" || key === "prefChain")
      return id === "all" ? icon("layers", 17) : chainLogo(id, 17)
    if (key === "streamOrder") return icon(id === "desc" ? "order" : "up", 16)
    if (key === "ruleNum") return icon("people", 17)
    if (key === "prefSource") return icon(["list", "person", "bot", "star", "spark", "clock"][id], 16)
    if (key === "level") return icon("focus", 16)
    return icon(name === "＋ 新建分组" ? "plus" : "folder", 16)
  }
  return graphic() + '<span class="clip">' + clean(name === "＋ 新建分组" ? "新建分组" : name) + "</span>"
}
function opt(key, v, data, cls = "", title = "选择") {
  const items = Object.entries(data)
  const [value, text] = items.find(([id]) => id === String(v)) || items[0]
  menus.set(key, items)
  return `<button type="button" class="select ${cls}" data-select="${key}" value="${clean(value)}" aria-haspopup="listbox" aria-controls="choices" aria-expanded="false" aria-label="${clean(title)}" title="${clean(text)}">${choiceLabel(key, value, text)}${icon("unfold", 16, "arrow")}</button>`
}
function hideChoices(restore = false) {
  if (!trigger) return
  const old = trigger
  old.setAttribute("aria-expanded", "false")
  trigger = null
  listbox.hidden = true
  listbox.replaceChildren()
  if (restore && old.isConnected) old.focus({ preventScroll: true })
}
function showChoices(button) {
  if (trigger === button) return hideChoices(true)
  hideChoices()
  matches.hidden = true
  trigger = button
  const key = trigger.dataset.select
  const items = menus.get(key)
  trigger.setAttribute("aria-expanded", "true")
  listbox.setAttribute("aria-label", trigger.getAttribute("aria-label"))
  listbox.innerHTML = items
    .map(
      ([id, title]) =>
        `<button type="button" value="${clean(id)}" role="option" aria-selected="${button.value === id}" tabindex="-1">${choiceLabel(key, id, title)}${icon("check", 16, "tick")}</button>`,
    )
    .join("")
  listbox.hidden = false
  const r = button.getBoundingClientRect()
  const inset = 12
  const w = Math.min(innerWidth - 2 * inset, Math.max(r.width, 196))
  const below = innerHeight - r.bottom - inset - 6
  const above = r.top - inset - 6
  const ideal = Math.min(400, items.length * 40 + 12)
  const flip = below < ideal && above > below
  listbox.style.width = w + "px"
  listbox.style.maxHeight = Math.min(ideal, flip ? above : below) + "px"
  listbox.style.left = Math.max(inset, Math.min(r.left, innerWidth - w - inset)) + "px"
  listbox.style.top = (flip ? r.top - listbox.offsetHeight - 6 : r.bottom + 6) + "px"
  listbox.style.transformOrigin = flip ? "center bottom" : "center top"
  focusOption(listbox.querySelector("[aria-selected=true]"))
}
function focusOption(item) {
  item.focus({ preventScroll: true })
  item.scrollIntoView({ block: "nearest" })
}
function choose(item) {
  const ctl = trigger,
    key = ctl.dataset.select
  const id = item.value
  ctl.value = id
  const title = menus.get(key).find(([v]) => v === id)[1]
  ctl.title = title
  ctl.innerHTML = choiceLabel(key, id, title) + icon("unfold", 16, "arrow")
  hideChoices()
  ctl.dispatchEvent(new Event("change", { bubbles: true }))
  if (id !== "＋ 新建分组") $('[data-select="' + key + '"]')?.focus({ preventScroll: true })
}
if (browser)
  document.addEventListener("click", (e) => {
    const opener = e.target.closest("[data-select]")
    if (opener) return showChoices(opener)
    if (listbox.contains(e.target)) {
      const item = e.target.closest("[role=option]")
      if (item) choose(item)
      return
    }
    hideChoices()
  })
if (browser)
  document.addEventListener(
    "keydown",
    (e) => {
      if (!trigger) {
        if (e.target.matches("button[data-select]") && ["ArrowDown", "ArrowUp"].includes(e.key)) {
          e.preventDefault()
          showChoices(e.target)
        }
        return
      }
      e.stopImmediatePropagation()
      if (e.key === "Tab") return hideChoices(true)
      if (e.key === "Escape") {
        e.preventDefault()
        return hideChoices(true)
      }
      const items = Array.from(listbox.children)
      const idx = items.indexOf(document.activeElement)
      const next = { ArrowDown: idx + 1, ArrowUp: idx - 1, Home: 0, End: items.length - 1 }[e.key]
      if (next != null) {
        e.preventDefault()
        focusOption(items[(next + items.length) % items.length])
      }
    },
    true,
  )
if (browser) window.addEventListener("resize", () => hideChoices())
if (browser)
  document.addEventListener(
    "scroll",
    (e) => {
      if (trigger && !listbox.contains(e.target)) hideChoices()
    },
    true,
  )

function storage(method, value, key) {
  try {
    return localStorage[method](key, value) ?? ""
  } catch {
    return null
  }
}
const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})
const clock = (at) => (at ? timeFormat.format(new Date(at * 1000)) : "—")
function since(at) {
  if (!at) return "—"
  const age = Math.max(0, Math.floor(Date.now() / 1000) - at)
  if (!age) return "刚刚"
  if (age < 60) return age + " 秒前"
  if (age < 3600) return Math.floor(age / 60) + " 分钟前"
  if (age < 86400) return Math.floor(age / 3600) + " 小时前"
  return Math.floor(age / 86400) + " 天前"
}
const short = (ca) => (ca?.length > 12 ? ca.slice(0, 5) + "…" + ca.slice(-4) : ca || "—")
let quotes = {}
function useQuotes(current) {
  quotes = current
}
function coin(ca, slim = false, count = 1, q = quotes[ca] || {}, badge = "") {
  const chain = q.chain || (ca.startsWith("0x") ? "evm" : "solana")
  const name = q.symbol || short(ca)
  const logo = chain === "evm" ? "?" : chainLogo(chain, 12)
  const img = q.icon?.startsWith("https://cdn.dexscreener.com/")
    ? `<img alt="" loading="lazy" referrerpolicy="no-referrer" src="${clean(q.icon)}">`
    : ""
  const avatar = `<span class="avatar initial ${colors[ca.charCodeAt(ca.length - 1) % colors.length]}" title="${choices.chain[chain] || "EVM 待确认"}">${clean(Array.from(name)[0])}${img}<em>${logo}</em></span>`
  const tag = count > 1 ? label("×" + count, "sky") : ""
  const address = slim
    ? ""
    : `<div class="ca mono" title="${clean(ca)}">${clean(short(ca))}${act("copy", icon("copy", 13), ca, "", "复制 CA")}</div>`
  return `<div class="coin ${slim ? "slim" : ""}">${avatar}<div><strong title="${clean(name)}">${clean(name)}</strong>${tag}${address}${badge}</div></div>`
}
if (browser)
  document.addEventListener(
    "error",
    (e) => {
      if (e.target.matches?.(".avatar img")) e.target.remove()
    },
    true,
  )

export {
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
  label,
  status,
  check,
  block,
  segmented,
  tabs,
  options,
  empty,
  distinct,
  clock,
  since,
  range,
  accountIcon,
  chainLogo,
  colors,
  pages,
  choices,
  sources,
  opt,
  themeControl,
  metrics,
  findBox,
  textInput,
  field,
  footer,
  coin,
  short,
  chainOptions,
  changeTheme,
  hideChoices,
  storage,
  defaults,
  useQuotes,
}
