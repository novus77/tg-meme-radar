import { usd, changeText, quoteTime, figures, curveFigures } from "./numbers.js"
const el = (id) => document.getElementById(id)
const date = (value) => (value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "暂无")
const source = { bot: "机器人", member: "成员", unknown: "匿名或代发" }
function node(tag, text = "", cls = "") {
  const element = document.createElement(tag)
  element.className = cls
  element.textContent = text
  return element
}
function link(label, url) {
  const a = node("a", label + " ↗")
  a.href = url
  a.rel = "noreferrer"
  a.target = "_blank"
  return a
}

function card(ca, events, q) {
  const section = node("section")
  section.id = ca
  if (q?.stale) section.classList.add("outdated")
  const top = node("div", "", "tokenHead")
  const avatar = node("b", q?.symbol?.slice(0, 1) || "?", "avatar")
  if (q?.icon) {
    const img = node("img")
    img.alt = ""
    img.onload = () => avatar.replaceChildren(img)
    img.src = q.icon
  }
  const id = node("div", "", "identity")
  const title = node("h2", q?.symbol || (q ? "待确认地址" : "正在查询"))
  const bsc = q?.chain === "bsc"
  if (q?.chain)
    title.append(node("small", bsc ? (q.ok ? "BSC" : "BSC 待核对") : "Solana", bsc ? "bnb" : "sol"))
  id.append(title, node("p", q?.name || "暂无代币名称"))
  const quote = node("div", "", "quote")
  const change = q?.change
  quote.title = q?.price ?? ""
  quote.append(
    node("b", q?.price ? usd(q.price) : "暂无报价"),
    node("p", "5 分钟涨跌 " + changeText(change), change > 0 ? "live" : change < 0 ? "loss" : ""),
  )
  top.append(avatar, id, quote)
  const address = node("div", "", "address")
  const copy = node("button", "复制 CA", "secondary")
  copy.onclick = async () => {
    copy.textContent = await navigator.clipboard.writeText(ca).then(
      () => "已复制",
      () => "请手动复制",
    )
    setTimeout(() => (copy.textContent = "复制 CA"), 1800)
  }
  address.append(node("code", ca), copy)
  const checks = node("div", "", "checks")
  checks.append(node("span", q?.status ?? "链上验证中", q?.ok ? "live" : "pending"))
  if (q?.market) checks.append(node("span", quoteTime(q, Date.now()), q.stale ? "age pending" : "age"))
  section.append(top, address, checks)
  if (q?.curve) {
    const values = node("div", "", "metrics")
    for (const [label, value, raw] of curveFigures(q)) {
      const metric = node("div")
      metric.title = String(raw ?? "")
      metric.append(node("small", label), node("strong", value))
      values.append(metric)
    }
    section.append(values)
  }
  if (!q?.pair && q?.volume != null) section.append(node("p", "币安 Web3 · 5 分钟成交额 " + usd(q.volume) + " · 买入 " + (q.buys5m ?? "—") + " 笔 · 卖出 " + (q.sells5m ?? "—") + " 笔"))
  if (q?.aggregate) section.append(node("p", "聚合市值 " + usd(q.cap) + " · 汇总流动性 " + usd(q.liquidity) + " · 未确认主池"))
  if (q?.pair) {
    const stats = node("div", "", "metrics")
    for (const [label, value, raw] of figures(q)) {
      const metric = node("div")
      metric.title = String(raw)
      metric.append(node("small", label), node("strong", value))
      stats.append(metric)
    }
    if (q.poolChangedAtMs) checks.append(node("span", "主池已切换 " + date(q.poolChangedAtMs)))
    section.append(
      stats,
      node("p", "主池 " + q.dex + " · " + q.symbol + "/" + q.quote + "　建池时间 " + date(q.created)),
      node("p", "池地址 " + q.pair + " · 成交额和笔数仅统计当前主池", "pool"),
    )
  }
  const links = node("div", "", "checks")
  if (q?.ok || q?.pair)
    links.append(link("GMGN", "https://gmgn.ai/" + (bsc ? "bsc" : "sol") + "/token/" + ca))
  if (q?.pair) links.append(link("DEX Screener", "https://dexscreener.com/" + q.chain + "/" + q.pair))
  if (q?.chain)
    links.append(
      link("区块浏览器", (bsc ? "https://bscscan.com/address/" : "https://solscan.io/account/") + ca),
    )
  section.append(links)
  const details = node("details")
  details.dataset.ca = ca
  const first = events[0]
  details.append(
    node(
      "summary",
      events.length +
        " 条提及 · " +
        first.title +
        " · " +
        source[first.source] +
        " · " +
        date(first.sent_at * 1000),
    ),
  )
  for (const e of events) {
    const row = node("p", date(e.sent_at * 1000) + "　" + e.title + " · " + source[e.source] + "　")
    if (e.personKey) {
      const a = node("a", e.name + (e.watched ? " · 已关注" : " · 加入重点关注"), "focusLink")
      a.href = "/focus?person=" + e.personKey + (e.watched ? "" : "&edit=1")
      row.append(a)
    } else row.append(node("small", e.source === "member" ? "无有效个人记录" : "无法关注此来源"))
    details.append(row)
  }
  section.append(details)
  return section
}

let filter = "all"
let previous = ""
function render(data) {
  const groups = new Map()
  for (const signal of data.signals) {
    for (const ca of signal.addresses.split(" ")) {
      if (!groups.has(ca)) groups.set(ca, [])
      groups.get(ca).push(signal)
    }
  }
  const visible = [...groups].filter(
    ([ca]) =>
      filter === "all" ||
      (filter === "pending" ? !data.quotes[ca]?.ok : data.quotes[ca]?.ok && data.quotes[ca].chain === filter),
  )
  const expanded = new Set([...document.querySelectorAll("details[open]")].map((d) => d.dataset.ca))
  el("total").textContent = visible.length + " / " + groups.size + " 个地址"
  el("cards").replaceChildren(
    ...(visible.length
      ? visible.map(([ca, events]) => card(ca, events, data.quotes[ca]))
      : [node("div", groups.size ? "该筛选下暂无地址" : "等待机器人接收到含地址的消息", "empty")]),
  )
  for (const d of document.querySelectorAll("details")) d.open = expanded.has(d.dataset.ca)
}
let current
let target = location.hash.slice(1)
for (const btn of document.querySelectorAll("[data-filter]"))
  btn.onclick = () => {
    filter = btn.dataset.filter
    for (const b of document.querySelectorAll("[data-filter]"))
      b.setAttribute("aria-pressed", String(b === btn))
    if (current) render(current)
  }
async function refresh() {
  const data = await fetch("/feed")
    .then((r) => r.json())
    .catch(() => null)
  el("phase").textContent = data?.phase || "行情服务中断"
  el("phase").className = data?.phase === "接收中" ? "live" : ""
  el("sync").textContent = data
    ? "消息同步 " + date(data.lastSync) + " · 行情按活跃度更新"
    : "当前显示上次查询结果"
  if (data) {
    current = data
    const key = JSON.stringify([data.signals, data.quotes])
    if (previous !== key) render(data)
    for (const label of document.querySelectorAll("#cards .age"))
      label.textContent = quoteTime(data.quotes[label.closest("section").id], Date.now())
    if (target && el(target)) {
      el(target).scrollIntoView({ block: "center" })
      target = ""
    }
    previous = key
  }
  setTimeout(refresh, 650)
}
refresh()
