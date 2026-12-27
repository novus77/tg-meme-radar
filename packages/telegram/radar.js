import { usd, changeText, quoteTime, figures, curveFigures } from "./numbers.js"
const el = (id) => document.getElementById(id)
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
const clock = (t) => (t ? new Date(t * 1000).toLocaleTimeString("zh-CN", { hour12: false }) : "—")
const stamp = (t) => (t ? new Date(t * 1000).toLocaleString("zh-CN", { hour12: false }) : "—")
const short = (ca) => ca.slice(0, 5) + "…" + ca.slice(-4)
const pct = (n) =>
  n == null ? "—" : n > 0 && n < 0.01 ? "&lt;1%" : (n > 0 ? "+" : "") + Math.round(n * 100) + "%"
const sources = { member: "成员", unknown: "匿名或代发", bot: "机器人" }
const paths = [
  "M3 4h18v13H9l-5 4V4m4 5h9m-9 4h5",
  "M12 2 3 7v10l9 5 9-5V7Zm0 20V12L3 7m9 5 9-5",
  "M3 12h4l3-9 4 18 3-9h4",
  "M10 3l3 7 7 2-7 3-3 7-3-7-6-3 6-2ZM19 1v6m-3-3h6",
]
const deep = new URLSearchParams(location.search)
const target = deep.get("token")
let openTarget = !!target
const state = {
  window: [5, 15, 60].includes(Number(deep.get("window"))) ? Number(deep.get("window")) : 15,
  chain: ["bsc", "solana"].includes(deep.get("chain")) ? deep.get("chain") : "all",
  groups: null,
  excluded: [],
  tab: "hot",
  selected: null,
  paused: false,
  hover: false,
}
let data
let next
let version = 0
let oldOrder = []
let noticeTimer
let priorContent = ""
const button = (action, text, value = "", cls = "") =>
  `<button class="${cls}" data-act="${action}" data-value="${esc(value)}">${text}</button>`
function chart(values, previous) {
  const max = Math.max(...values, ...(previous ?? []), 1)
  const line = (items) =>
    items.map((v, i) => [(i * 200) / (items.length - 1), 56 - (v * 51) / max].join(",")).join(" ")
  return `<svg class="${previous ? "plot" : "spark"}" viewBox="0 0 200 60" preserveAspectRatio="none" role="img" aria-label="本期每段提及 ${values.join("、")}">
    ${previous ? `<polyline vector-effect="non-scaling-stroke" points="${line(previous)}" stroke="#bf9afa" stroke-dasharray="4 5"/>` : ""}
    <polygon stroke="none" fill="currentColor" opacity=".09" points="0,60 ${line(values)} 200,60"/>
    <polyline vector-effect="non-scaling-stroke" points="${line(values)}"/></svg>`
}
function avatar(symbol, icon) {
  return `<span class="coin">${icon ? `<img src="${esc(icon)}" alt="" data-letter="${esc(symbol[0])}">` : esc(symbol[0])}</span>`
}
document.addEventListener(
  "error",
  (e) => {
    if (e.target instanceof HTMLImageElement) e.target.replaceWith(e.target.dataset.letter)
  },
  true,
)
const group = (id) => esc(data.groupNames[id] ?? id)
const growth = (t) =>
  t.growth !== null
    ? pct(t.growth)
    : data.coverage.state !== "complete"
      ? "样本不足"
      : t.fresh
        ? "首见"
        : "上期为零"
function displayRow(t, i, prior) {
  const delta = prior < 0 ? 0 : prior - i
  const heat = button("scores", t.heat + `<meter max="100" value="${t.heat}"></meter>`, t.key, "heat")
  const rate = `<span class="${t.growth > 0 ? "up" : t.growth < 0 ? "down" : "muted"}">${growth(t)}</span>`
  const cells =
    state.tab === "hot"
      ? [heat, t.mentions, t.accounts, t.groups, rate]
      : state.tab === "rising"
        ? [rate, t.mentions, t.previous, "+" + t.newGroups, "+" + t.newAccounts]
        : [clock(t.firstAt), t.mentions, t.groups, group(t.firstGroupId), clock(t.lastAt)]
  return `<div class="row ${state.selected === t.key ? "selected" : ""} ${oldOrder.length && prior < 0 ? "new" : ""}" data-mode="${state.tab}" data-act="detail" data-value="${t.key}" role="button" tabindex="0" aria-label="查看 ${esc(t.symbol)} 详情">
    <span class="num">${i + 1}${delta ? `<i class="${delta > 0 ? "up" : "down"}">${delta > 0 ? "↑" : "↓"}</i>` : ""}</span>
    <span class="token">${avatar(t.symbol, t.quote.icon)}<span><strong>${t.watchedCount ? `<b class="watch" title="本期 ${t.watchedCount} 位关注对象">★ ${t.watchedCount}</b> ` : ""}${esc(t.symbol)}</strong><small>${t.chain === "bsc" ? "BSC" : "SOL"} · ${short(t.ca)}</small></span></span>
    ${cells.map((c) => `<span class="clip">${c}</span>`).join("")}${chart(t.trend)}
    <span class="marketCol clip ${t.quote.stale ? "aged" : ""}" title="${esc(t.quote.cap ?? t.quote.market)}">${usd(t.quote.cap)}</span>
    <span class="marketCol clip ${t.quote.stale ? "aged" : t.quote.change > 0 ? "up" : t.quote.change < 0 ? "down" : ""}" title="${esc(t.quote.market)}">${t.quote.stale ? "已过期" : changeText(t.quote.change)}</span></div>`
}
function empty(search) {
  const cause = search
    ? "未找到匹配的代币"
    : !data.summary.groups
      ? "尚未选择监控群聊"
      : state.tab === "rising" && data.coverage.state !== "complete"
        ? "等待两期完整数据"
        : state.tab === "first"
          ? "本期没有首次发现"
          : state.tab === "rising"
            ? "暂无讨论量增长的代币"
            : data.summary.pending
              ? "候选地址尚未确认"
              : "本期暂无有效提及"
  const hint = search
    ? "试试其他名称或完整地址"
    : !data.summary.groups
      ? "请先在群聊管理开启群聊，再选择范围"
      : state.tab === "rising"
        ? "上期有效提及大于零、本期增长时才会入榜"
        : state.tab === "first"
          ? "首见按所选群的本机历史判断"
          : "近 " + state.window + " 分钟内已确认的成员提及会自动出现在这里"
  return `<div class="empty"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" opacity=".3"/><circle cx="32" cy="32" r="19" opacity=".55"/><circle cx="32" cy="32" r="9"/><path d="M32 32 55 14A29 29 0 0 0 32 3Z" fill="currentColor" fill-opacity=".16"/><circle cx="14" cy="39" r="2" fill="currentColor"/></svg><strong>${cause}</strong><p>${hint}</p>
  ${!data.summary.groups ? button("pick", "选择群聊", "", "outline") : state.window < 60 && state.tab === "hot" && !search ? button("hour", "查看近 1 小时", "", "outline") : '<a href="/">查看实时信号 ↗</a>'}</div>`
}

function tracking() {
  const f = data.focus
  if (!f) return "<section><h2>重点追踪暂不可用</h2></section>"
  const items = f.activity
    .map(
      (e) =>
        `<div class="event watched"><a href="/focus?person=${e.personKey}">${esc(e.name)}<small>${esc(e.group)}</small></a><a href="/focus?token=${e.ca}${data.groupIds.map((id) => "&group=" + id).join("")}">${esc(e.symbol || short(e.ca))}${e.confirmed ? "" : " · 待确认"}</a><time>${clock(e.at)}</time></div>`,
    )
    .join("")
  const alerts = f.alerts
    .map(
      (a) =>
        `<a class="event watched" href="/focus?tab=alerts&notice=${a.id}"><b class="watch">${a.kind === "joint" ? "共同提及" : esc(a.origins[0].name)}</b><span>${esc(a.symbol || short(a.ca))}</span><time>${stamp(a.at)}</time></a>`,
    )
    .join("")
  return `<section><div class="bar"><h2>重点人员动态</h2><a href="/focus">重点追踪 ›</a></div>
 <small>所选范围 · 近 ${state.window} 分钟</small>${items || (f.count ? '<p class="muted">本期暂无关注对象提及</p>' : '<a class="watch" href="/focus?tab=find">＋ 从已观察成员添加关注</a>')}
 ${alerts ? `<small>面板提醒 · 全部监控范围</small>${alerts}` : ""}</section>`
}
function members(t) {
  if (!t.members) return ""
  const row = (e, followed) =>
    `<a class="event watched" href="/focus?person=${e.personKey}${followed ? "" : "&edit=1"}"><b>${esc(e.name)}</b><span>${esc(e.group)} · ${clock(e.at)}</span><span class="watch">${followed ? "查看" : "＋ 关注"}</span></a>`
  return `<section><div class="bar"><h2>重点人员 · ${t.watchedCount} 位</h2><a href="/focus?tab=joint">共同提及榜 ›</a></div><small>近 ${state.window} 分钟 · 每人最近一次有效提及</small>${t.members.map((e) => row(e, true)).join("")}${t.others.length ? `<details><summary>其他来源成员 · ${t.others.length} 位</summary>${t.others.map((e) => row(e, e.followed)).join("")}</details>` : ""}</section>`
}
function recent() {
  const list = data.recent
    .map((e) => {
      const name = e.symbol || short(e.ca)
      const text = esc(sources[e.source]) + (e.source === "member" && !e.effective ? " · 重复" : "")
      return `<a class="event" href="/#${e.ca}" title="${e.ca}">${avatar(name)}<div><strong>${esc(name)}</strong><small>${group(e.groupId)} · ${text}</small></div><time>${stamp(e.at)}<br>${e.at <= data.asOf - state.window * 60 ? "窗口外" : e.confirmed ? "已确认" : esc(e.status)}</time></a>`
    })
    .join("")
  return `<section><div class="bar"><h2>最近信号</h2><a href="/">查看全部 ↗</a></div>
    <small>所选群与公链 · 含窗口外消息</small><div class="events">${list || '<p class="muted">等待含地址的群消息</p>'}</div></section>`
}
function sizes(pairs) {
  return (
    '<div class="sizes">' +
    pairs
      .map(([label, value, raw]) => `<div title="${esc(raw)}"><small>${label}</small><b>${value}</b></div>`)
      .join("") +
    "</div>"
  )
}
function origins(t, detail) {
  if (!t)
    return `<section><h2>来源分析</h2><p class="muted">代币入榜后，可查看各群贡献、重复率和机器人占比。</p></section>`
  return `<section><div class="bar"><h2>${esc(t.symbol)} · 来源分析</h2>${detail ? "" : button("detail", "详情 ›", t.key)}</div>
  ${t.origins.map((g) => `<div class="group"><span class="clip">${group(g.groupId)}</span><meter max="${t.mentions}" value="${g.mentions}"></meter><b>${g.mentions}</b>${detail ? button("exclude", "排除", g.groupId) : ""}</div>`).join("")}
  ${sizes([
    ["原始提及", t.raw],
    ["有效成员", t.mentions],
    ["重复过滤", t.duplicates],
    ["机器人", t.bots],
  ])}
  <small>匿名或代发 ${t.unknown} · 最大单群 ${Math.round((t.origins[0].mentions / t.mentions) * 100)}% · 重复率 ${Math.round((t.duplicates / (t.mentions + t.duplicates)) * 100)}% · 机器人占比 ${Math.round((t.bots / t.raw) * 100)}%</small></section>`
}
function detail(t) {
  const close = button("close", "返回榜单 ×")
  const undo = state.excluded.length ? button("restore", "恢复排除群", "", "outline") : ""
  if (!t)
    return `<section><div class="bar"><h2>当前范围暂无该币</h2>${close}</div>${undo}<p>可恢复群聊或返回榜单修改筛选。</p></section>`
  const q = t.quote
  const bsc = t.chain === "bsc"
  const href = (name, url) => `<a href="${esc(url)}" target="_blank" rel="noreferrer">${name} ↗</a>`
  const market = [
    ["价格", usd(q.price), q.price],
    [
      "5 分钟涨跌",
      `<span class="${q.stale ? "" : q.change > 0 ? "up" : q.change < 0 ? "down" : ""}">${changeText(q.change)}</span>`,
    ],
    ...curveFigures(q),
    ...figures(q),
  ]
  const d = t.discovery
  const reasons = {
    missing: "首见时未采集",
    collecting: "等待首笔报价",
    curve: "发行期行情不参与主池首笔对比",
    aggregate: "聚合价不参与主池首笔对比",
    blocked: "行情未通过校验，暂停首笔对比",
    pool_changed: "主池不同，暂停比较",
    stale: "等待新报价",
    storage_error: "首见记录暂不可用",
  }
  const comparison = d
    ? `<section class="prices">
    <div class="bar"><h2>首笔报价以来</h2><strong class="${d.changePct > 0 ? "up" : d.changePct < 0 ? "down" : "muted"}">${changeText(d.changePct)}</strong></div>
    <small>所选群首见 ${stamp(t.firstAt)} · ${group(t.firstGroupId)}</small>
    ${
      d.capturedAtMs
        ? `${sizes([
            ["首笔价格", usd(d.price), d.price],
            ["首笔市值", usd(d.cap), d.cap],
            ["当前价格", usd(q.price), q.price],
            ["当前市值", usd(q.cap), q.cap],
          ])}
    <small>首见后 ${((d.capturedAtMs - t.firstAt * 1000) / 1000).toFixed(1)} 秒取价 · ${stamp(d.capturedAtMs / 1000)}</small>`
        : ""
    }
    ${reasons[d.state] ? `<p class="muted">${reasons[d.state]}</p>` : ""}</section>`
    : ""
  return `<section><div class="bar"><h2>${avatar(t.symbol, q.icon)}${esc(t.symbol)} <small>${bsc ? "BSC" : "Solana"}</small></h2>${close}</div>
    ${undo}<div class="meta"><code>${t.ca}</code>${button("copy", "复制 CA", t.ca, "outline")}</div>
    ${sizes([
      ["热度", button("scores", t.heat, t.key, "green")],
      ["有效提及", t.mentions],
      ["独立账号", t.accounts],
      ["群聊", t.groups],
    ])}
    <div class="bar"><h2>讨论趋势</h2><small>每 ${state.window / t.trend.length} 分钟 · ${growth(t)}</small></div>
    ${chart(t.trend, t.priorTrend)}
    <div class="bar"><small>${clock(data.asOf - state.window * 60)}</small><small><span class="green">本期 ${t.mentions}</span> / <span class="solText">上期 ${t.previous}</span></small><small>${clock(data.asOf)}</small></div>
    <small>本机首见 ${stamp(t.firstAt)} · ${group(t.firstGroupId)}<br>最近提及 ${stamp(t.lastAt)} · 新增群 ${t.newGroups ?? "—"} · 新增账号 ${t.newAccounts ?? "—"}</small>
    </section>${members(t)}${origins(t, true)}
    <section class="prices ${q.stale ? "outdated" : ""}"><h2>${q.curve ? "内盘行情" : q.aggregate ? "代币聚合行情" : q.pair ? "主池行情" : "代币行情"}</h2><small id="quoteTime" class="${q.stale ? "warn" : ""}">${esc(quoteTime(q, data.viewTime))}</small>
    ${sizes(market)}<small>${esc(q.name)} · ${esc(q.status)} · ${esc(q.aggregate ? "币安 Web3 · 流动性为代币汇总值" : q.dex || q.curve?.platform || (q.volume != null ? "币安 Web3 · 代币成交统计" : "暂无主池"))}</small>
    ${q.pair ? `<small class="pool">${esc(q.symbol)}/${esc(q.quote)} · 成交额和笔数仅统计当前主池<br>池地址 ${esc(q.pair)}${q.poolChangedAtMs ? "<br>主池已切换 · " + stamp(q.poolChangedAtMs / 1000) : ""}</small>` : ""}
    <div class="links">${href("GMGN", "https://gmgn.ai/" + (bsc ? "bsc" : "sol") + "/token/" + t.ca)}
    ${q.pair ? href("DEX Screener", "https://dexscreener.com/" + t.chain + "/" + q.pair) : ""}
    ${href("区块浏览器", (bsc ? "https://bscscan.com/address/" : "https://solscan.io/account/") + t.ca)}</div></section>${comparison}`
}
function draw() {
  if (!data?.bot) return
  const counts = data.summary
  const coverage = data.coverage
  const gap = coverage.gaps
    .map((g) => group(g.groupId) + " " + clock(g.from) + "–" + clock(g.to) + " " + esc(g.reason))
    .join("，")
  el("notice").innerHTML =
    (coverage.state === "gap"
      ? '<span class="warn">数据缺口 · ' + gap + "</span>"
      : coverage.state === "warming" && counts.groups
        ? "数据积累中 · 连续观察 " + state.window * 2 + " 分钟后可比较增速"
        : "") +
    (coverage.since ? "　观察起点 " + stamp(coverage.since) : "") +
    (counts.pending ? '　<a class="warn" href="/">待确认 ' + counts.pending + " 个 ›</a>" : "")
  el("scope").innerHTML = state.excluded.length
    ? "已排除 " + state.excluded.map(group).join("、") + button("restore", "恢复全部")
    : ""
  el("picker").textContent = "监控群聊 " + counts.groups + " ▾"
  el("metrics").innerHTML = [
    ["监控群聊", counts.groups, "pick", "个群"],
    ["活跃代币", counts.active, "hot", "个 CA"],
    ["有效提及", counts.mentions, "hot", "次"],
    ["首次发现", counts.first, "first", "个 CA"],
  ]
    .map(([name, value, act, unit], i) =>
      button(
        act,
        `<i><svg viewBox="0 0 24 24"><path d="${paths[i]}"/></svg></i><span><small>${name}</small><b>${value}</b></span><span>${unit}</span>`,
        "",
        "metric",
      ),
    )
    .join("")
  const search = el("search").value.trim().toLowerCase()
  const order = data.boards[state.tab]
  const rows = order
    .map((k, i) => ({ ...data.tokens[k], position: i }))
    .filter((t) =>
      [t.ca, t.symbol, t.quote.name, ...(t.members || []).map((m) => m.name)].some((v) =>
        v?.toLowerCase().includes(search),
      ),
    )
  const labels = {
    hot: ["热度 ↓", "提及", "账号", "群聊", "增速"],
    rising: ["增速 ↓", "提及", "上期", "新增群", "新增账号"],
    first: ["首见 ↓", "提及", "群聊", "首见群", "最近"],
  }[state.tab]
  const positions = new Map(oldOrder.map((k, i) => [k, i]))
  const html = rows.length
    ? `<div class="row labels" data-mode="${state.tab}">${["#", "代币 / CA", ...labels, "讨论", "市值", "5 分钟涨跌"].map((s) => "<span>" + s + "</span>").join("")}</div>` +
      rows.map((t) => displayRow(t, t.position, positions.get(t.key) ?? -1)).join("")
    : empty(search)
  el("board").innerHTML = html
  oldOrder = order
  document.querySelector(".workspace").classList.toggle("detail", !!state.selected)
  el("side").innerHTML =
    '<div class="sideStack">' +
    (state.selected ? detail(data.tokens[state.selected]) : tracking() + recent() + origins(rows[0], false)) +
    "</div>"
  for (const k of ["window", "chain", "tab"])
    document
      .querySelectorAll("[data-" + k + "]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[k] === String(state[k]))))
}
function dialog(title, html) {
  el("popup").innerHTML =
    '<div class="bar"><h2>' + title + "</h2>" + button("dismiss", "关闭 ×") + "</div>" + html
  el("popup").showModal()
}
function picker() {
  if (!data?.bot) return
  const names = Object.entries(data.groupNames)
  dialog(
    "选择监控范围",
    names.length
      ? button("all", "全选") +
          button("none", "清空") +
          names
            .map(
              ([id, name]) =>
                `<label><input type="checkbox" value="${id}" ${data.groupIds.includes(+id) ? "checked" : ""}>${esc(name)} <small>${id}</small></label>`,
            )
            .join("") +
          '<div class="links">' +
          button("dismiss", "取消") +
          button("apply", "应用范围", "", "primary") +
          "</div>"
      : '<p>暂无已开启的群聊。</p><a class="green" href="http://127.0.0.1:3765/">前往群聊管理 ↗</a>',
  )
}
function rules(t) {
  const limits = { 5: [20, 4, 50, 5], 15: [40, 5, 100, 10], 60: [60, 6, 250, 25] }[state.window]
  const rows = [
    ["独立账号", 40, t?.accounts, limits[0]],
    ["覆盖群聊", 30, t?.groups, limits[1]],
    ["有效提及", 15, t?.mentions, limits[2]],
    ["增速", 15, t ? growth(t) : null, "+200%"],
  ]
  dialog(
    t ? esc(t.symbol) + " · " + t.heat + " 分" : "热度计算说明",
    rows
      .map(
        ([label, max, value, limit], i) =>
          `<p>${label} · ${value ?? "达标值"} / ${limit}　<b class="green">${t ? Object.values(t.scores)[i].toFixed(2) + " / " : ""}${max} 分</b></p>`,
      )
      .join("") +
      `<p>近 ${state.window} 分钟。各项按比例封顶，合计后四舍五入。增速分用本期减上期，除以上期与 ${limits[3]} 的较大值。样本不足时增速分为 0。</p>
    ${t ? `<p>本期 ${t.mentions} 次，上期已观察 ${t.previous} 次。当前增速显示为 ${growth(t)}。</p>` : ""}
    <p>同群同账号同地址每 60 秒只计首次，机器人与匿名代发单列。首次发现取所选群本机历史的最早有效记录。讨论热度不代表交易表现。</p>`,
  )
}

function commit(force = false) {
  if (!next?.bot) return
  if (
    !force &&
    (state.paused ||
      (state.hover && oldOrder.length) ||
      el("board").contains(document.activeElement) ||
      el("popup").open)
  )
    return
  data = next
  data.viewTime = Date.now()
  const content = JSON.stringify([
    data.recent.map((e) => e.at <= data.asOf - data.window * 60),
    data.boards,
    data.tokens,
    data.groupNames,
    data.groupIds,
    data.coverage,
    data.summary,
    data.recent,
    data.focus,
  ])
  if (force || priorContent !== content) draw()
  const time = el("quoteTime")
  if (time && data.tokens[state.selected])
    time.textContent = quoteTime(data.tokens[state.selected].quote, data.viewTime)
  priorContent = content
}
function clearView(message) {
  data = next = null
  priorContent = ""
  oldOrder = []
  state.groups = null
  state.excluded = []
  state.selected = null
  state.hover = false
  state.paused = false
  el("pause").textContent = "暂停刷新"
  el("popup").close()
  document.querySelector(".workspace").classList.remove("detail")
  for (const id of ["metrics", "scope", "notice", "side"]) el(id).replaceChildren()
  el("picker").textContent = "选择群聊 ▾"
  el("board").innerHTML =
    '<div class="empty"><strong>' +
    message +
    '</strong><a href="http://127.0.0.1:3765/">打开机器人管理 ↗</a></div>'
}
let timer
async function refresh() {
  const serial = ++version
  clearTimeout(timer)
  const p = new URLSearchParams({ window: state.window, chain: state.chain })
  if (state.groups || state.excluded.length) {
    const ids = (state.groups ?? Object.keys(data?.groupNames ?? {}).map(Number)).filter(
      (id) => !state.excluded.includes(id),
    )
    if (!ids.length) p.set("scope", "none")
    for (const id of ids) p.append("group", id)
  }
  const snapshot = await fetch("/radar/snapshot?" + p, { signal: AbortSignal.timeout(4000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  if (serial !== version) return
  timer = setTimeout(refresh, 850)
  const connected = snapshot?.phase === "接收中"
  el("sync").className = connected && !state.paused ? "ok" : ""
  el("sync").textContent = connected
    ? state.paused && data
      ? "已暂停 " + clock(data.asOf)
      : "接收中 " + clock(snapshot.asOf)
    : snapshot?.bot
      ? "同步中断"
      : (snapshot?.phase ?? "服务中断")
  if (!snapshot) {
    next = null
    if (!data) clearView("暂时无法连接接收服务")
    else el("sync").textContent = "同步中断 " + clock(data.asOf)
    return
  }
  if (!snapshot.bot) return clearView(esc(snapshot.phase))
  if (data && data.bot !== snapshot.bot) {
    clearView("切换机器人中")
    return refresh()
  }
  if (!connected && data) {
    next = null
    el("sync").textContent = "同步中断 " + clock(data.asOf)
    return
  }
  if (openTarget && connected) {
    openTarget = false
    const key = snapshot.boards.hot.find((key) => snapshot.tokens[key].ca === target)
    if (key) state.selected = key
    else if (snapshot.focus && /^[A-Za-z0-9]{32,44}$/.test(target)) {
      location.replace("/focus?token=" + encodeURIComponent(target) + "&from=radar")
      return
    } else if (target) el("search").value = target
  }
  next = snapshot
  commit(!data || !priorContent)
}
function apply() {
  oldOrder = []
  priorContent = ""
  state.paused = false
  el("pause").textContent = "暂停刷新"
  state.hover = false
  next = null
  void refresh()
}
function switchTab(tab) {
  oldOrder = []
  state.tab = tab
  state.selected = null
  el("board").scrollTop = 0
  draw()
}
function closeDetail() {
  state.selected = null
  draw()
}
el("pause").onclick = () => {
  if (!data) return
  state.paused = !state.paused
  el("pause").textContent = state.paused ? "恢复刷新" : "暂停刷新"
  if (!state.paused) commit(true)
}
el("picker").onclick = picker
el("search").oninput = () => {
  state.selected = null
  draw()
}
el("board").onpointerenter = (e) => {
  if (e.pointerType === "mouse") state.hover = true
}
el("board").onpointerleave = () => {
  state.hover = false
  commit()
}
el("board").onfocusout = () => queueMicrotask(() => commit())
document.addEventListener("keydown", (e) => {
  if (el("popup").open) return
  if (e.key === "Escape" && state.selected) closeDetail()
  if (e.key === "/" && e.target !== el("search")) {
    e.preventDefault()
    el("search").focus()
  }
  if ((e.key === "Enter" || e.key === " ") && e.target.classList.contains("row")) {
    e.preventDefault()
    e.target.click()
  }
})
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button,[data-act]")
  if (!b) return
  const d = b.dataset
  if (d.chain || d.window) {
    state.chain = d.chain ?? state.chain
    state.window = Number(d.window ?? state.window)
    return apply()
  }
  if (d.tab) return switchTab(d.tab)
  const checks = () => [...el("popup").querySelectorAll("input")]
  switch (d.act) {
    case "pick":
      return picker()
    case "apply":
      state.groups = checks()
        .filter((c) => c.checked)
        .map((c) => +c.value)
      if (state.groups.length === checks().length) state.groups = null
      state.excluded = []
      el("popup").close()
      return apply()
    case "all":
    case "none":
      return checks().forEach((c) => (c.checked = d.act === "all"))
    case "dismiss":
      return el("popup").close()
    case "scores":
      return rules(data.tokens[d.value])
    case "rules":
      return rules()
    case "hot":
    case "first":
      return switchTab(d.act)
    case "hour":
      state.window = 60
      return apply()
    case "detail":
      state.selected = d.value
      draw()
      el("side").scrollTop = 0
      return
    case "close":
      return closeDetail()
    case "exclude":
      state.excluded.push(+d.value)
      return apply()
    case "restore":
      state.excluded = []
      return apply()
    case "copy":
      el("toast").textContent = await navigator.clipboard.writeText(d.value).then(
        () => "完整 CA 已复制",
        () => "请选中地址手动复制",
      )
      clearTimeout(noticeTimer)
      noticeTimer = setTimeout(() => el("toast").replaceChildren(), 1800)
  }
})
refresh()
