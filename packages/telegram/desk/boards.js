import {
  act,
  block,
  btn,
  chainLogo,
  choices,
  clean,
  clock,
  coin,
  empty,
  icon,
  label,
  metrics,
  opt,
  segmented,
  since,
  sources,
  tabs,
  usd,
} from "./ui.js"
import { cap, follow, growth, launchBadge, person, tokenAction } from "./token.js"

const boards = { hot: "热度榜", rise: "热度飙升", first: "首次发现" }
const chains = Object.fromEntries(
  Object.entries(choices.chain).map(([id, name]) => [id, (id === "all" ? "" : chainLogo(id, 17)) + name]),
)
const columns = {
  heat: "热度",
  mentions: "提及",
  accounts: "账号",
  groups: "群聊",
  watchedCount: "重点人员",
  growth: "讨论增速",
  cap: "市值",
}
const pageSize = 30

export function createBoards(ctx) {
  const sort = { key: "", asc: false }
  const detail = { key: "", request: 0 }

  function render() {
    if (ctx.route !== "home" && ctx.route !== "stream") return ""
    const home = ctx.route === "home"
    const state = ctx[ctx.route]
    const groups = ctx.data
      ? ctx.groups().filter((g) => g.active && (state.groups === null || state.groups.includes(g.id)))
      : []
    const scope =
      state.groups === null
        ? "全部群聊 · " + groups.length
        : groups.length === 1
          ? clean(ctx.groupName(groups[0].id))
          : "已选群聊 · " + groups.length
    const picker = btn(
      "picker",
      `<span class="clip">${scope}</span>` + icon("down", 15),
      "people",
      ctx.route,
      "scope",
    )
    const tools = home
      ? `<div class="tools homeTools"><div class="cluster">${picker}<span class="line"></span>${segmented("chain", chains, state.chain, "chains")}</div>
        <div class="cluster">${segmented("period", choices.period, state.period, "periods")}</div></div>`
      : streamTools(ctx, picker)
    const board = ctx.data?.board
    const unavailable = missing(ctx, groups, board)
    const summary = home ? cards(unavailable ? null : board, state.period) : ""
    if (unavailable) return tools + summary + `<div class="card zero">${unavailable}</div>`
    const interrupted = ctx.data.error
      ? `<div class="warning">接收中断，仅显示截至 ${clock(board.asOf)} 的记录。
      ${btn("retryBoards", "重新读取", "refresh")}</div>`
      : ""
    const gap = board.coverage.state === "gap"
    const notice =
      board.coverage.state === "complete"
        ? ""
        : `<div class="warning">${icon("alert")} ${gap ? "接收记录有缺口" : "历史数据积累中"}，仅显示已收到的信号，暂不计算讨论增速。
        ${act("explain", "查看统计说明", "summary", "mint")}</div>`
    const rows = events(ctx.data)
    return tools + interrupted + summary + notice + (home ? homePage(ctx, rows, sort) : streamPage(ctx, rows))
  }

  function action(a, id, b, chain) {
    const h = ctx.home
    const s = ctx.stream
    if (
      [
        "token",
        "score",
        "origins",
        "tokenHistory",
        "tradePeriod",
        "dataSources",
        "tradeInfo",
        "saleInfo",
        "launchRetry",
      ].includes(a)
    ) {
      return tokenAction(ctx, a, id, b, ctx.data.board ? events(ctx.data) : [], detail, chain)
    }
    if (a === "explain") return explain(ctx, id)
    if (a === "retryBoards") return ctx.refresh()
    if (ctx.route === "home") {
      if (a === "expand" && (!id || Object.hasOwn(boards, id))) {
        h.board = id || ""
        sort.key = ""
        if (ctx.layer === "token") ctx.closeSheet()
        return ctx.render()
      }
      if (a === "sort" && h.board && (Object.hasOwn(columns, id) || id === "lastAt" || id === "firstAt")) {
        sort.asc = sort.key === id && !sort.asc
        sort.key = id
        return ctx.render()
      }
      if (a === "period" && Object.hasOwn(choices.period, id)) return setHome({ period: Number(id) })
      if (a === "chain" && Object.hasOwn(choices.chain, id)) return setHome({ chain: id })
      if (a === "unfilter") return setHome({ chain: "all", groups: null })
      return
    }
    if (ctx.route !== "stream") return
    if (a === "more") {
      s.n = (s.n ?? pageSize) + pageSize
      return ctx.render()
    }
    if (a === "mode" && Object.hasOwn(choices.mode, id)) return setStream({ mode: id })
    if (a === "source" && sources[Number(id)]) return setStream({ source: Number(id) })
    if (a === "resetStream") return setStream({ source: 0, chain: "all", groups: null })
  }

  function change(key, value) {
    if (ctx.route !== "stream") return
    if (key === "streamChain" && Object.hasOwn(choices.chain, value)) return setStream({ chain: value })
    if (key === "streamOrder" && Object.hasOwn(choices.order, value)) return setStream({ order: value })
  }

  function setHome(patch) {
    Object.assign(ctx.home, patch)
    if (ctx.layer === "token" && !("period" in patch)) ctx.closeSheet()
    return ctx.refresh()
  }

  function setStream(patch) {
    Object.assign(ctx.stream, patch, { n: pageSize })
    if (ctx.layer === "token") ctx.closeSheet()
    return "chain" in patch || "source" in patch ? ctx.refresh() : ctx.render()
  }

  return { render, action, change }
}

function missing(ctx, groups, board) {
  const retry = btn("retryBoards", "重新加载", "refresh")
  if (!ctx.data) return empty("正在读取信号", "", retry)
  if (ctx.data.bot == null || !board) {
    const disconnected = ctx.data.bot == null && !ctx.data.error
    return empty(
      disconnected ? "尚未连接机器人" : "暂时无法读取信号",
      disconnected ? "连接 Telegram 机器人后，选择需要监控的群聊。" : "请检查接收状态后重试。",
      `<div class="cluster">${btn("nav", "连接设置", "gear", "settings", "primary")}${disconnected ? "" : retry}</div>`,
    )
  }
  if (!groups.length || !board.groupIds.length) {
    const active = ctx.groups().some((g) => g.active)
    return empty(
      active ? "未选择正在监控的群聊" : "暂无正在监控的群聊",
      active
        ? "请重新选择查看范围，其他群聊的监控状态不会改变。"
        : "开启群聊监控后，收到的信号会显示在这里。",
      active
        ? btn("picker", "选择群聊", "people", ctx.route, "primary")
        : btn("nav", "管理群聊", "people", "groups", "primary"),
    )
  }
  if (!board.asOf) return empty("正在等待首次同步", "同步完成后会自动更新。", retry)
  const ids = new Set(groups.map((g) => g.id))
  if (
    board.chain !== ctx[ctx.route].chain ||
    board.window !== (ctx.route === "stream" ? 60 : ctx.home.period) ||
    board.groupIds.some((id) => !ids.has(id))
  )
    return empty("正在更新筛选结果", "", retry)
  return ""
}

function events(data) {
  const board = data.board
  const ids = new Set(board.groupIds)
  const start = board.asOf - board.window * 60
  const watches = new Map(data.focus?.people.map((p) => [p.personKey, p.watch]))
  return data.events
    .filter(
      (e) =>
        e.at > start &&
        e.at <= board.asOf &&
        ids.has(e.groupId) &&
        (board.chain === "all" || e.chain === board.chain),
    )
    .map((e) => {
      if (!e.watched || !e.personKey) return e
      const watch = watches.get(e.personKey)
      // The edit button reflects today's watch, while tracking starts at the saved follow time.
      return { ...e, vip: watch?.level === "重点", tracked: e.effective && e.at >= (watch?.followedAt ?? 0) }
    })
}

function cards(board, period) {
  const summary = board?.summary
  const range = "近 " + choices.period[period]
  return metrics([
    ["有效提及", clean(summary?.mentions ?? "—"), "msg", "sky", range, "explain", "summary"],
    ["参与账号", clean(summary?.accounts ?? "—"), "people", "violet", range, "explain", "summary"],
    ["活跃代币", clean(summary?.active ?? "—"), "cube", "cyan", range, "explain", "summary"],
    ["首次发现", clean(summary?.first ?? "—"), "spark", "gold", range, "explain", "first"],
  ])
}

function tokenRow(ca, body, cls = "") {
  return `<div class="row clickable ${cls}" role="button" tabindex="0" data-a="token" data-id="${clean(ca)}">${body}</div>`
}

function homePage(ctx, rows, sort) {
  const board = ctx.data.board
  const expanded = ctx.home.board
  if (!expanded && !board.boards.hot.length) return noData(ctx, rows)
  const people = Map.groupBy(
    rows.filter((e) => e.tracked),
    (e) => e.chain + ":" + e.ca,
  )
  const list = (key, limit) =>
    board.boards[key === "rise" ? "rising" : key].slice(0, limit).map((id) => {
      const t = board.tokens[id]
      const count = t.watchedCount ?? new Set(people.get(id)?.map((e) => e.personKey)).size
      return { ...t, cap: cap(t.quote, t.chain), watchedCount: ctx.data.focus ? count : null }
    })
  if (expanded) return fullBoard(expanded, list(expanded), sort, ctx)
  const side = (key, name, color) => {
    const main = key === "hot"
    const rising = key === "rise"
    const help = act("explain", icon("info", 16), key, "help", "查看统计说明")
    const head = block(name, boards[key] + help, color, "查看全部", "expand", key)
    const header = main
      ? ["#", "代币 / CA", "热度" + icon("order", 15), "提及", "账号", "群聊", "重点人员", "市值"]
      : ["代币", rising ? "提及变化" : "首次来源", rising ? "讨论增速" : "首见时间"]
    const items = list(key, main ? 9 : 4)
      .map((t, i) => {
        if (main) return tokenRow(t.ca, mainCells(t, i) + `<span>${usd(t.cap)}</span>`)
        const detail = rising
          ? `<span class="delta"><span class="muted">${clean(t.previous)}</span>${icon("arrow", 14, "muted")}${clean(t.mentions)}</span>${growth(t)}`
          : `${firstGroup(ctx, t)}<span class="${i < 2 ? "gold" : ""}" title="${clock(t.firstAt)}">${since(t.firstAt)}</span>`
        return tokenRow(t.ca, boardCoin(t, true) + detail)
      })
      .join("")
    return `<section class="board card ${key}">${head}<div class="row titles">${header.map((s) => "<span>" + s + "</span>").join("")}</div>
      ${items || emptyBoard(key, board)}</section>`
  }
  return `<div class="boards standard">${side("hot", "fire", "coral")}${side("rise", "trend", "sky")}${side("first", "spark", "gold")}</div>`
}

function firstGroup(ctx, t) {
  const name = t.firstGroupId == null ? "—" : clean(ctx.groupName(t.firstGroupId))
  return `<span class="clip" title="${name}">${name}</span>`
}

function boardCoin(t, slim = false) {
  return coin(t.ca, slim, 1, t.quote ?? { chain: t.chain }, launchBadge(t))
}

function mainCells(t, i) {
  const heat = act(
    "score",
    `${clean(t.heat)}<b><i style="width:${Number(t.heat)}%"></i></b>`,
    t.ca,
    "heat",
    "查看热度构成",
  )
  const count = t.watchedCount
    ? `<span class="star gold">${icon("star", 14)} ${clean(t.watchedCount)}</span>`
    : `<span class="dim" title="${t.watchedCount == null ? "关注数据暂不可用" : "暂无关注人员提及"}">—</span>`
  return `<span class="rank r${i}">${i + 1}</span>${boardCoin(t)}${heat}<b>${clean(t.mentions)}</b>
    <span>${clean(t.accounts)}</span><span>${clean(t.groups)}</span>${count}`
}

function fullBoard(key, rows, sort, ctx) {
  const first = key === "first"
  const fields = { ...columns, ...(first ? { firstAt: "首见时间" } : { lastAt: "最近提及" }) }
  if (sort.key)
    rows.sort((a, b) => {
      const left = a[sort.key]
      const right = b[sort.key]
      if (left == null || right == null) return Number(left == null) - Number(right == null)
      return sort.asc ? left - right : right - left
    })
  const header = Object.entries(fields)
    .map(([id, name]) => {
      const active = id === sort.key
      return act("sort", name + (active ? (sort.asc ? " ↑" : " ↓") : ""), id, active ? "mint" : "")
    })
    .join("")
  const items = rows
    .map((t, i) =>
      tokenRow(
        t.ca,
        mainCells(t, i) +
          `<span>${growth(t)}</span><span>${usd(t.cap)}</span><span>${since(first ? t.firstAt : t.lastAt)}</span>${firstGroup(ctx, t)}`,
      ),
    )
    .join("")
  return `<section class="card wideTable"><div class="bar">${btn("expand", "返回看板", "left")}${segmented("expand", boards, key)}
    <span class="muted count">共 ${rows.length} 个代币</span></div><div class="tableScroll">
    <div class="row titles"><span>#</span><span>代币 / CA</span>${header}<span>首次来源</span></div>
    ${items || emptyBoard(key, ctx.data.board)}</div></section>`
}

function emptyBoard(key, board) {
  if (key === "rise" && board.coverage.state !== "complete")
    return empty("暂时无法比较增速", "需要连续两个完整时段的记录")
  return empty(
    { hot: "暂无有效提及", rise: "暂无讨论升温的代币", first: "暂无首次发现" }[key],
    "可调整时间或群聊范围",
  )
}

function noData(ctx, rows) {
  const board = ctx.data.board
  const action =
    board.window !== 60
      ? btn("period", "查看近 1 小时", "clock", "60", "primary")
      : board.chain !== "all" || ctx.home.groups !== null
        ? btn("unfilter", "清除筛选", "refresh", "", "primary")
        : ""
  const hint = rows.length
    ? `已收到 ${rows.length} 条原始信号，尚无可计入热度的提及。`
    : `当前范围包含 ${board.groupIds.length} 个监控群聊，可调整时间或筛选范围。`
  const older = (board.recent ?? []).filter(
    (e) =>
      board.groupIds.includes(e.groupId) &&
      (board.chain === "all" || e.chain === board.chain) &&
      e.at <= board.asOf - board.window * 60,
  )
  const records = (rows.length ? rows : older)
    .slice(0, 3)
    .map((e) => eventRow(ctx, e))
    .join("")
  return `<div class="card zero">${empty(
    "近 " + choices.period[board.window] + "暂无有效提及",
    hint,
    `<div class="cluster">${action}${btn("nav", "检查群聊", "people", "groups")}</div>`,
  )}</div>
    <div class="card recent">${block("clock", rows.length ? "本期原始信号" : "历史记录", "sky", "查看实时信号", "nav", "stream")}
    <div class="tableScroll">${records || empty("暂无更早的提及")}</div></div>`
}

function explain(ctx, id) {
  const info = {
    summary: [
      "统计说明",
      "有效提及只统计已确认代币的成员信号。同一群、同一账号、同一 CA 在 60 秒内只计一次。机器人播报、匿名或代发单独保留。",
      "参与账号在所有入榜代币和群聊之间去重。活跃代币按有有效提及的不同 CA 计数。",
    ],
    hot: [
      boards.hot,
      "热度由参与账号（40 分）、覆盖群聊（30 分）、有效提及（15 分）和提及增长（15 分）构成。",
      "点击热度分可查看各项得分。重点人员按本期关注生效后的有效提及去重，不影响热度。",
    ],
    rise: [
      boards.rise,
      "比较本期与上个等长时段的有效提及，按增长率从高到低排列。",
      "上期为零或时间覆盖不足时不计算增速。只有上期有提及且本期增长的代币进入此榜。",
    ],
    first: [
      boards.first,
      "所选群聊的本机历史中，该 CA 的首条有效成员提及落在本期。按首见时间从近到远排列。",
      "调整群聊范围会改变首见时间。首见时间与代币发行时间无关。",
    ],
  }[id]
  if (!info) return
  const board = ctx.data?.board
  const range = board?.asOf
    ? `<p>统计区间从 ${clock(board.asOf - board.window * 60)} 之后至 ${clock(board.asOf)}（含）。</p>`
    : ""
  const gaps =
    board?.coverage.gaps
      ?.map(
        (g) =>
          `<p>${clean(ctx.groupName(g.groupId))} · ${clock(g.from)} 至 ${clock(g.to)} · ${clean(g.reason)}</p>`,
      )
      .join("") ?? ""
  ctx.modal(
    info[0],
    `<p>${info[1]}</p><p>${info[2]}</p>${range}${gaps}${btn("closePop", "知道了", "", "", "primary")}`,
  )
}

function streamTools(ctx, picker) {
  const s = ctx.stream
  const save =
    s.mode !== ctx.prefs.mode || s.order !== ctx.prefs.order
      ? act("saveOrder", "设为默认", "", "quickSave", "保存显示方式和排序")
      : ""
  return `<div class="tools streamTools">
    <div class="cluster">${picker}${opt("streamChain", s.chain, choices.chain, "", "筛选链")}</div>
    <div class="cluster streamMode">${save}${segmented("mode", choices.mode, s.mode)}
      ${opt("streamOrder", s.order, choices.order, "orderMenu", "实时信号排序")}</div></div>`
}

function streamPage(ctx, rows) {
  const s = ctx.stream
  const filters = [
    () => true,
    (e) => e.source === "member",
    (e) => e.source === "bot",
    (e) => e.tracked,
    (e) => e.first,
    (e) => !e.confirmed,
  ]
  const signals = rows.filter(filters[s.source])
  if (s.order === "asc") signals.reverse()
  // Group only after filtering and ordering, so the visible sender belongs to this exact selection.
  const items =
    s.mode === "merge"
      ? [...Map.groupBy(signals, (e) => e.chain + ":" + e.ca).values()]
      : signals.map((e) => [e])
  const limit = s.n ?? pageSize
  const count = s.mode === "merge" ? items.length + " 个代币" : items.length + " 条"
  const unavailable = !ctx.data.focus && s.source === 3
  const body = items
    .slice(0, limit)
    .map((group) => eventRow(ctx, group[0], group.length))
    .join("")
  const blank = unavailable
    ? empty("重点追踪暂不可用", "其他信号仍可查看。", btn("retryBoards", "重试", "refresh"))
    : empty("没有符合条件的信号", "可调整来源、群聊或链。", btn("resetStream", "清除筛选", "refresh"))
  return `<section class="card stream ${s.order === "asc" ? "oldest" : ""}">
    <div class="bar">${tabs("source", sources, Number(s.source))}
      <small class="muted count">${icon("clock", 16)} 近 1 小时 · ${unavailable ? "—" : count}</small></div>
    <div class="tableScroll"><div class="row event titles"><span>收到时间</span><span>代币 / CA</span>
      <span>来源群聊</span><span>发送者</span><span>信号类型</span><span class="cap">市值</span>
      <span>人员关注</span><span class="tail">代币详情</span></div>${body || blank}</div>
    ${items.length > limit ? act("more", "加载更多信号" + icon("down", 16), "", "load") : ""}</section>`
}

function eventRow(ctx, e, count = 1) {
  const group = clean(ctx.groupName(e.groupId))
  const q = ctx.data.quotes[e.ca]
  const kind = !e.confirmed ? 5 : e.source === "bot" ? 2 : e.first ? 4 : e.tracked ? 3 : 1
  const type =
    e.source === "unknown"
      ? "匿名或代发"
      : kind === 1 && !e.effective
        ? e.personKey
          ? "重复提及"
          : "未计入"
        : sources[kind]
  return tokenRow(
    e.ca,
    `<time class="mono" title="${clock(e.at)}">${clock(e.at)}</time>
    <div class="withCount">${coin(e.ca, false, count)}</div><span class="clip" title="${group}">${group}</span>
    ${person(e)}<div>${label(type, ["", "soft", "sky", "gold", "violet", "coral"][kind])}</div>
    <span class="cap">${usd(cap(q, e.chain ?? q?.chain))}</span><div>${follow(e)}</div>
    ${act("token", "查看详情" + icon("right", 14), e.ca, "tail")}`,
    "event",
  )
}
