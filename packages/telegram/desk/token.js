import {
  $,
  act,
  btn,
  changeText,
  choices,
  clean,
  clock,
  coin,
  colors,
  empty,
  icon,
  label,
  pop,
  segmented,
  short,
  status,
  usd,
} from "./ui.js"

const networks = { solana: "sol", bsc: "bsc", ethereum: "eth" }

export function tokenAction(ctx, action, id, button, events, detail, explicit) {
  if (action === "launchRetry") {
    const asset = ctx.asset
    if (!asset?.data?.launchProgress) return
    if (asset.retryAt > Date.now()) return ctx.toast("查询限流，稍后自动重试")
    if (asset.legacy) return ctx.refresh()
    return ctx.lookup(asset)
  }
  if (action === "tradePeriod") {
    ctx.asset.period = id
    ctx.asset.parts.trade = null
    $("#tradeBody").innerHTML = trades(ctx.asset.data, id, ctx.asset.quote)
    document.querySelectorAll("[data-a=tradePeriod]").forEach((el) => {
      const on = el.dataset.id === id
      el.classList.toggle("on", on)
      el.setAttribute("aria-pressed", String(on))
    })
    return
  }
  if (action === "dataSources") {
    ctx.asset.calculation = null
    return sources(ctx, ctx.asset.data)
  }
  if (action === "tradeInfo")
    return ctx.modal(
      "买卖统计口径",
      `<p>按基础币方向统计，金额为美元。代币聚合与主池分别统计，不相加。切换时段不影响群聊热度。</p>
    <p>净买入额 = 买入金额 − 卖出金额，不代表真实资金流入。买入笔数占比 = 买入笔数 ÷ 总笔数。缺少方向数据时不推算。</p>`,
      "public",
    )
  if (action === "saleInfo" && ctx.asset.data?.launchProgress !== undefined) {
    ctx.asset.calculation = id
    return calculation(ctx)
  }
  if (action === "saleInfo" && ctx.asset.data?.chain === "ethereum") {
    const view = ethereumView(ctx.asset.data, ctx.asset.quote)
    return ctx.modal(view.basis || "发行进度", view.math, "public")
  }
  if (action === "saleInfo")
    return ctx.modal(
      "内盘进度",
      `<p>Pump.fun 与 Four.meme 显示已售代币占比，Flap 显示迁移进度。储备和募集金额另列。</p>
    <p>约表示估算，平台参考来自聚合平台。进度可以下降，达到 100% 不代表已迁移。</p>`,
      "public",
    )
  const board = ctx.data.board
  const ca = /^0x[\da-f]{40}$/i.test(id) ? id.toLowerCase() : id
  if (!ca) return ctx.toast("代币地址不可用")
  const scope = detailScope(ctx, ca)
  if (action === "tokenHistory") return history(ctx, ca, button, scope, detail)
  const update = !button && ctx.asset?.ca === ca && ctx.layer === "token"
  const previous = update ? ctx.asset : null
  const snapshot = ctx.data.quotes[ca]
  const chain =
    explicit ??
    (previous?.lookup ? previous.chain : (snapshot?.signalChain ?? snapshot?.chain)) ??
    events.find((e) => e.ca === ca)?.chain ??
    Object.values(board?.tokens ?? {}).find((t) => t.ca === ca)?.chain
  const network = Object.hasOwn(networks, chain) ? networks[chain] : null
  const same = previous && previous.chain === chain
  const asset = same ? previous : { ca, chain, lookup: !!network, period: "m5" }
  const window = ctx.route === "stream" ? 60 : ctx.home.period
  const active = ctx.groups().filter((g) => g.active)
  const synced =
    board &&
    board.window === window &&
    (board.chain === "all" || board.chain === chain) &&
    scope.ids.length === board.groupIds.length &&
    active.every((g) => (scope.selected && !scope.selected.includes(g.id)) || scope.ids.includes(g.id))
  const key = synced && network ? chain + ":" + ca : null
  const token = key && board.tokens[key]
  const discussion = token ?? (key && board.discussions?.[key])
  const rows = synced
    ? events.filter((e) => e.ca === ca && e.chain === chain && scope.ids.includes(e.groupId))
    : []
  if (action === "score") return score(ctx, token)
  if (action === "origins") {
    detail.request++
    return origins(ctx, ca, rows, token, scope.ids, discussion)
  }

  const result = asset.market
  const quote = asset.legacy || !network ? (snapshot ?? token?.quote) : result?.quote
  const incoming = asset.legacy && asset.detailRead ? ctx.data.detail : result?.detail
  const data = acceptDetail(asset, incoming)
  const enhanced = data?.launchProgress !== undefined
  const q =
    quote?.chain !== chain
      ? null
      : enhanced
        ? { ...quote, market: quote.quality || (quote.market?.includes("%") ? "" : quote.market) }
        : quote
  const verified = !!network && !!q?.ok
  asset.verified = !!network && ((snapshot?.chain === chain && snapshot.ok) || !!token)
  asset.quote = q
  const header = `<div class="tokenTitle">${coin(ca, true, 1, q ?? { chain })}
    ${label(network ? choices.chain[chain] : "链待确认", chain === "ethereum" ? "sky" : chain === "bsc" ? "gold" : "violet")}
    ${btn("copy", "复制 CA", "copy", ca)}</div>
    <div class="mono muted" style="overflow-wrap:anywhere">${clean(ca)}</div>`
  const heat = token
    ? `<b class="mint">${clean(token.heat)}</b>${act("score", icon("info", 16), ca, "help", "查看热度构成")}`
    : "—"
  const range = "近 " + choices.period[window]
  const warning = discussionWarning(ctx, active, synced, network)
  const missing = warning ? "—" : "0"
  const notice = warning
    ? warning + (rows.length || discussion ? "，仅统计已收到的信号" : "")
    : !rows.length && !discussion
      ? range + "暂无群聊提及"
      : ""
  const stats = chips([
    ["有效提及", clean(discussion?.mentions ?? missing)],
    ["参与账号", clean(discussion?.accounts ?? missing)],
    ["覆盖群聊", clean(discussion?.groups ?? missing)],
    ["讨论增速", token ? growth(token) : "—"],
  ])
  const picker =
    active.length && ["home", "stream"].includes(ctx.route)
      ? act("picker", "选群 · " + scope.ids.length + icon("down", 14), ctx.route, "muted")
      : ""
  const period = ctx.route === "home" ? segmented("period", choices.period, window, "periods") : ""
  const summary = `<div class="score"><div class="between"><h3>群聊热度 ${heat}</h3>
    ${picker}${period ? "" : `<small>${range}</small>`}</div>
    ${period ? `<div style="margin-top:12px">${period}</div>` : ""}${stats}${notice ? `<p class="${ctx.syncFailed ? "syncFailure" : ""}">${notice}</p>` : ""}${synced && active.length && !scope.ids.length ? "<small>请启用或选择监控群聊</small>" : ""}</div>`
  const links = verified
    ? `<div class="external">
    <a class="btn" href="https://gmgn.ai/${network}/token/${encodeURIComponent(ca)}" target="_blank" rel="noopener noreferrer">${icon("link", 16)}打开 GMGN</a>
    <a class="btn" href="https://debot.ai/token/${network}/${encodeURIComponent(ca)}" target="_blank" rel="noopener noreferrer">${icon("link", 16)}打开 Debot</a></div>`
    : ""
  const activity =
    board && (rows.length || discussion || !warning)
      ? breakdown(ca, rows, token, discussion) + watched(ctx, ca, rows)
      : board && !scope.ids.length
        ? act("origins", "查看来源范围", ca, "muted")
        : ""
  if (
    pop?.open &&
    pop.classList.contains("launchDialog") &&
    (!same ||
      !enhanced ||
      asset.data?.launchProgress?.data?.instance !== data.launchProgress?.data?.instance ||
      (asset.data?.launchProgress?.data && !launchView(data, data.launchProgress, q).x))
  )
    ctx.closePop()
  asset.data = data
  if (pop?.open && pop.classList.contains("launchDialog")) {
    const dialog = {
      asset,
      modal(title, body) {
        const content = pop.querySelector(".modalBody")
        const open = [...content.querySelectorAll("details")].map((el) => el.open)
        pop.querySelector("h2").textContent = title
        content.innerHTML = body
        content.querySelectorAll("details").forEach((el, i) => (el.open = !!open[i]))
      },
    }
    if (asset.calculation == null) sources(dialog, data)
    else calculation(dialog)
  }
  const fallback =
    asset.legacy && asset.verified && !asset.detailRead
      ? "市场数据加载中…"
      : asset.detailEnabled === false
        ? "补充指标未开启"
        : "暂无可用详情"
  const extra = asset.data
    ? renderTokenData(asset.data, asset.period, q)
    : {
        issue: `<div class="part between"><small>${fallback}</small>${act("dataSources", "来源与时间", "", "muted")}</div>`,
        trade: "",
      }
  const reason = {
    invalid_contract: "合约无效或链不匹配",
    rpc_pending: "链上核验中",
    no_pool: "主池待确认",
    limited: "行情来源限流",
    upstream: "行情来源暂不可用",
  }[result?.reason]
  const message =
    asset.notice ||
    (result?.state === "partial" && q?.market) ||
    reason ||
    {
      checking: "正在核对公链和合约",
      loading: "已核验，正在读取行情",
      partial: "部分行情暂缺",
      stale: "行情已过期",
      unavailable: "行情暂缺",
    }[result?.state] ||
    (!network ? "链待确认" : !result ? "正在核对公链和合约" : "")
  const ended = enhanced
    ? ["goalReached", "migrated", "direct", "ended", "unmet", "refunding"].includes(
        data.launchProgress?.data?.phase,
      )
    : ["complete", "migrated", "direct"].includes(asset.data?.sale.data?.stage)
  const parts = {
    header,
    summary,
    quote: market(ended && q?.curve ? null : q, verified, token?.discovery, message),
    ...extra,
    activity,
    links,
  }
  detail.key = scope.key
  if (update) {
    const focus = document.activeElement
    Object.entries(parts).forEach(([key, html]) => {
      if (asset.parts?.[key] === html) return
      if (key === "trade" && asset.data && $("#tradeBody")) {
        $("#tradeBody").innerHTML = trades(asset.data, asset.period, q)
        return
      }
      const block = $(`#sheet [data-part="${key}"]`)
      block.innerHTML = html
      if (!focus.isConnected && focus.dataset.a) {
        const next = [...block.querySelectorAll("[data-a]")].find(
          (el) => el.dataset.a === focus.dataset.a && el.dataset.id === focus.dataset.id,
        )
        next?.focus({ preventScroll: true })
      }
    })
  } else {
    detail.request++
    ctx.openSheet(
      "代币详情",
      Object.entries(parts)
        .map(([key, html]) => `<div data-part="${key}">${html}</div>`)
        .join(""),
      "token",
    )
  }
  asset.parts = parts
  ctx.asset = asset
  if (!same && network) void ctx.lookup(asset)
}

function discussionWarning(ctx, active, synced, network) {
  const board = ctx.data.board
  if (ctx.syncFailed) return "接收中断，暂时无法读取群聊"
  if (ctx.data.phase === "读取中") return "正在读取群聊"
  if (!ctx.data.bot) return "机器人未连接"
  if (ctx.data.error || ctx.data.phase !== "接收中") return "接收中断"
  if (!active.length) return "未启用群聊，请先启用群聊监控"
  if (!synced) return "正在更新群聊范围"
  if (!board.groupIds.length) return "当前范围内暂无该代币的信号。"
  if (!network) return "链待确认"
  // The ranking covers two windows for growth. Only the current window matters here.
  const start = board.asOf - board.window * 60
  const coverage = board.coverage
  if (
    board.asOf &&
    (coverage.state === "complete" ||
      (coverage.since != null && coverage.since <= start && !coverage.gaps.some((gap) => gap.to > start)))
  )
    return ""
  return "群聊记录覆盖不足"
}

function detailScope(ctx, ca) {
  const board = ctx.data.board
  const selected =
    ctx.detailGroups ?? (ctx.route === "home" || ctx.route === "stream" ? ctx[ctx.route].groups : null)
  const ids = (board?.groupIds ?? [])
    .filter((id) => selected == null || selected.includes(id))
    .sort((a, b) => a - b)
  return {
    ids,
    selected,
    key: JSON.stringify([
      ctx.data.bot,
      ca,
      board?.chain,
      board?.window,
      ctx.data.quotes[ca]?.signalChain ?? ctx.data.quotes[ca]?.chain,
      ids,
    ]),
  }
}

export function growth(t) {
  if (t.growth == null) return t.fresh ? "首次" : "—"
  const value = t.growth * 100
  const pct = Math.abs(value) > 0 && Math.abs(value) < 1 ? value.toFixed(2) : Math.round(value)
  return `<b class="${value > 0 ? "mint" : value < 0 ? "red" : ""}">${value > 0 ? "+" : ""}${pct}%</b>`
}

function score(ctx, token) {
  if (!token) return ctx.toast("当前范围暂无该代币的热度得分")
  const board = ctx.data.board
  const complete = board.coverage.state === "complete"
  const details = [
    ["参与账号", token.accounts, token.scores.accounts, 40],
    ["覆盖群聊", token.groups, token.scores.groups, 30],
    ["有效提及", token.mentions, token.scores.mentions, 15],
    ["提及增长", complete ? token.previous + " → " + token.mentions : "覆盖不足", token.scores.growth, 15],
  ]
  const rows = details
    .map(
      ([name, value, points, max]) =>
        `<div class="memberLine"><span>${name} · ${clean(value)}</span><b class="mint">${points.toFixed(1)} / ${max}</b></div>`,
    )
    .join("")
  const reason = !complete
    ? "两期记录覆盖不足，增长项不计分。"
    : token.previous === 0
      ? "上期为零，不显示百分比增速。增长得分按本期净增量和最低基数计算。"
      : "增长项比较上期与本期的有效提及。讨论减少时该项为零。"
  ctx.modal(
    "热度得分 · " + clean(token.heat),
    `${coin(token.ca, true)}${rows}
    <p>按所选群聊近 ${choices.period[board.window]} 统计，各项相加后取整。关注等级不影响得分。</p><p>${reason}</p>`,
  )
}

function chips(pairs, cls = "") {
  return `<div class="chips ${cls}">${pairs
    .map(([name, value, color]) => `<div><span>${name}</span><b class="${color ?? ""}">${value}</b></div>`)
    .join("")}</div>`
}

function available(q) {
  return q?.ok && !q.stale && !q.reason && (!q.marketState || q.marketState === "fresh")
}

export function cap(q, chain) {
  if (!available(q) || q.chain !== chain || !Object.hasOwn(networks, chain)) return null
  return q.cap ?? null
}

function market(q, verified, discovery, message) {
  const stale = q?.stale || q?.marketState === "stale"
  const ready = verified && available(q)
  const change = ready ? q.change : null
  const reason = !q
    ? "暂无行情"
    : !verified
      ? "待验证 · " + (q.status || "尚未确认代币")
      : q.reason === "price_conflict"
        ? "双源价格分歧 · 暂停报价"
        : q.reason === "low_liquidity"
          ? "流动性不足 · 暂停报价"
          : stale
            ? "行情已过期"
            : q.quality || q.market || (ready ? "已更新" : "暂无行情")
  const at = verified && q?.quoteAtMs ? " · " + clock(q.quoteAtMs / 1000) : ""
  const comparison = {
    collecting: "等待首笔报价",
    missing: "首见时未采集报价",
    blocked: "行情校验未通过",
    pool_changed: "主池已切换，暂停比较",
    stale: "等待新报价",
    storage_error: "首笔记录暂不可用",
    curve: "暂无可比较的主池价格",
    aggregate: "聚合报价不参与比较",
  }
  const baseline =
    discovery?.state === "ready" && ready ? changeText(discovery.changePct) : comparison[discovery?.state]
  return `<div class="part"><div class="between"><h3>基础行情</h3>
    <small class="${ready ? "muted" : "coral"}">${clean([...new Set([message, q || !message ? reason : ""].filter(Boolean))].join(" · "))}${at}</small></div>
    ${chips(
      [
        ["价格", usd(ready ? q.price : null)],
        ["市值", usd(cap(q, q?.chain))],
        ["5 分钟涨跌", changeText(change), change > 0 ? "mint" : change < 0 ? "red" : ""],
      ],
      "quote",
    )}
    ${baseline ? `<p class="muted">首笔报价以来 · ${clean(baseline)}</p>` : ""}</div>`
}

function breakdown(ca, rows, token, discussion) {
  const total = rows.length
  const valid = discussion?.mentions ?? rows.filter((e) => e.confirmed && e.effective).length
  const bots = rows.filter((e) => e.source === "bot").length
  const pending = discussion
    ? 0
    : rows.filter((e) => e.source === "member" && e.effective && !e.confirmed).length
  const other = total - valid - bots - pending
  const note = token
    ? `重复过滤 ${clean(token.duplicates)} · 匿名或代发 ${clean(token.unknown)}`
    : `重复或匿名 ${other}`
  return `<div class="part"><div class="between"><h3>提及来源</h3>
    ${act("origins", total + " 次原始提及" + icon("right", 16), ca, "muted")}</div>
    <div class="segmentsBar"><b style="width:${(valid / (total || 1)) * 100}%"></b><i style="width:${(bots / (total || 1)) * 100}%"></i></div>
    <div class="between">${status("有效提及 " + valid)}${status("机器人播报 " + bots, "violet")}${status("待验证 " + pending, "muted")}</div>
    ${other ? `<p class="muted">${note}</p>` : ""}</div>`
}

export function person(e) {
  const bot = e.source === "bot"
  const name = bot ? "机器人" : e.source === "unknown" ? "匿名或代发" : e.name || "成员"
  const color = e.personKey ? colors[e.personKey.charCodeAt(0) % colors.length] : "sky"
  const face = bot ? icon("bot", 17) : clean(Array.from(name).at(-1))
  const content = `<span class="person"><span class="user ${color}">${face}</span>
    <strong class="clip" title="${clean(name)}">${clean(name)}</strong>${e.vip ? icon("star", 14, "gold") : ""}</span>`
  return e.personKey ? act("profile", content, e.personKey, "who") : content
}

export function follow(e, cls = "") {
  if (!e.personKey) return '<span class="dim" title="没有可关注的成员身份">—</span>'
  if (e.watched) return act("editPerson", icon("check", 15) + "已关注", e.personKey, "muted " + cls)
  return act("editPerson", icon("plus", 15) + "关注", e.personKey, "mint " + cls)
}

function watched(ctx, ca, rows) {
  const people = [
    ...Map.groupBy(
      rows.filter((e) => e.tracked),
      (e) => e.personKey,
    ).values(),
  ].map((group) => group[0])
  const count = ctx.data.focus ? people.length + " 人" : "暂不可用"
  const members = people
    .slice(0, 4)
    .map(
      (e) => `<div class="memberLine">${person(e)}
    <span class="clip">${clean(ctx.groupName(e.groupId))}</span><small>${clock(e.at)}</small></div>`,
    )
    .join("")
  return `<div class="part"><div class="between"><h3>重点人员提及 ${label(count, "gold")}</h3>
    ${act("origins", "查看全部" + icon("right", 15), ca, "mint")}</div>
    ${members || (ctx.data.focus ? "<p>暂无关注生效后的有效提及。</p>" : "<p>关注数据暂不可用，其他信号仍可查看。</p>")}</div>`
}

function origins(ctx, ca, rows, token, ids, discussion) {
  const groups =
    token?.origins
      .map(
        (g) => `<div class="between"><span class="clip">${clean(ctx.groupName(g.groupId))}</span>
    <span>有效提及 ${clean(g.mentions)} 次</span></div>`,
      )
      .join("") ?? ""
  const records = rows
    .map((e) => {
      const type =
        e.source === "bot"
          ? "机器人播报"
          : e.source === "unknown"
            ? "匿名或代发"
            : !e.effective
              ? e.personKey
                ? "重复提及"
                : "未计入"
              : !e.confirmed && !discussion
                ? "待验证"
                : e.first
                  ? "首次发现"
                  : "有效提及"
      return record(ctx, e, clock(e.at) + " · " + type)
    })
    .join("")
  const more =
    ctx.data.focus && ids.length && ctx.asset.lookup
      ? btn("tokenHistory", "查看成员历史记录", "clock", ca)
      : ""
  ctx.modal(
    "来源记录 · " + clean(short(ca)),
    `<p>近 ${choices.period[ctx.data.board.window]} · ${ids.length ? "共 " + rows.length + " 次原始提及" : "请启用或选择监控群聊"}</p>
    ${groups}<div class="scrollList">${records || empty("当前时段没有记录")}</div>${more}`,
  )
}

function record(ctx, e, time) {
  const group = clean(ctx.groupName(e.groupId))
  return `<div class="memberLine"><div class="clip"><div class="cluster">${person(e)}</div>
    <div class="muted clip" title="${group}"><small>${time} · ${group}</small></div></div>
    ${follow(e, "btn")}</div>`
}

async function history(ctx, ca, button, scope, detail) {
  if (!scope.ids.length || !ctx.data.focus) return ctx.toast("当前范围暂无可查询的成员历史")
  if (ctx.layer !== "token" || scope.key !== detail.key) return
  const asset = ctx.asset
  if (!asset?.lookup || asset.ca !== ca) return
  const page = Number(button?.parentElement?.dataset.page ?? 0)
  const params = new URLSearchParams({ ca, chain: asset.chain, page: String(page) })
  // Missing group parameters mean all monitored groups on the history endpoint.
  scope.ids.forEach((id) => params.append("group", String(id)))
  const request = ++detail.request
  const current = () =>
    ctx.asset === asset &&
    detail.request === request &&
    button?.isConnected !== false &&
    ctx.layer === "token" &&
    ctx.data?.board &&
    ctx.data.focus &&
    detailScope(ctx, ca).key === scope.key
  const result = await ctx.get("/focus/token?" + params).catch((error) => {
    if (current()) throw error
  })
  if (!current() || result?.bot !== ctx.data.bot) return
  if (result.events.some((e) => e.chain !== asset.chain || e.ca !== ca || !scope.ids.includes(e.groupId)))
    throw Error("历史记录与当前查看范围不符，请重新加载")
  const people = new Set(ctx.data.focus.people.map((p) => p.personKey))
  const records = result.events
    .map((e) => {
      const date = new Date(e.at * 1000).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })
      return record(ctx, { ...e, watched: people.has(e.personKey) }, date + " " + clock(e.at))
    })
    .join("")
  const next = (n, text) => `<span data-page="${n}">${act("tokenHistory", text, ca, "mint")}</span>`
  ctx.modal(
    "成员历史 · " + clean(short(ca)),
    `<p>所选群聊共 ${clean(result.total)} 次有效成员提及，包含关注前的记录。</p>
    <div class="scrollList">${records || empty("暂无成员记录")}</div><div class="between">
    ${btn("origins", "返回本期", "left", ca)}${page ? next(page - 1, "上一页") : ""}
    ${(page + 1) * 30 < result.total ? next(page + 1, "下一页") : ""}</div>`,
  )
}

const platforms = {
  pump: "Pump.fun",
  four: "Four.meme",
  flap: "Flap",
  binance: "Binance Web3",
  dex: "DEX Screener",
  rpc: "Ethereum RPC",
  doppler: "Doppler",
  blockscout: "Blockscout",
}
const stages = {
  staged: "准备中",
  scheduled: "计划开售",
  active: "内盘中",
  complete: "内盘已完成",
  migrated: "已迁移",
  direct: "直接建池",
}
const periods = { m5: "5 分钟", h1: "1 小时" }
const shanghai = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
})
const date = (ms) => (ms == null ? "—" : shanghai.format(ms).replace(",", ""))
const count = (n) => (n == null ? "—" : n.toLocaleString("en-US"))

function age(ms) {
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (seconds < 60) return seconds + " 秒前"
  if (seconds < 3600) return Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒前"
  if (seconds < 86400) return Math.floor(seconds / 3600) + " 小时前"
  return Math.floor(seconds / 86400) + " 天前"
}

function state(r) {
  if (r.state === "stale")
    return (
      (r.reason === "amount_conflict" ? "金额待核对 · " : "") +
      "已过期" +
      (r.fetchedAtMs ? " · " + age(r.fetchedAtMs) : "")
    )
  if (r.reason === "amount_conflict") return "金额待核对"
  if (r.state === "conflict" || r.reason === "progress_conflict" || r.reason === "time_conflict")
    return "来源差异"
  if (r.reason === "timeout") return "读取超时"
  return {
    loading: "加载中",
    ready: "",
    partial: "部分数据缺失",
    missing: "暂无数据",
    unsupported: "暂不支持",
    limited: "来源限流",
    error: "读取失败",
  }[r.state]
}

function progress(s) {
  if (s?.stage !== "active" || s.progressPct == null) return "—"
  const n = s.progressPct
  if (!n) return "0%"
  const pct =
    n < 0.01
      ? "&lt;0.01%"
      : n.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          roundingMode: "trunc",
        }) + "%"
  return (s.estimate ? "约 " : "") + pct
}

export function renderTokenData(detail, period, q) {
  const issue =
    detail.chain === "ethereum" || detail.launchProgress !== undefined
      ? ethereumView(detail, q).issue
      : standardIssue(detail, q)
  const buttons = Object.entries(periods)
    .map(
      ([key, name]) =>
        `<button data-a="tradePeriod" data-id="${key}" class="${period === key ? "on" : ""}" aria-pressed="${period === key}">${name}</button>`,
    )
    .join("")
  return {
    issue,
    trade: `<section class="part trades"><div class="between"><h3>买卖数据 ${act("tradeInfo", icon("info", 15), "", "help", "查看买卖统计口径")}</h3>
    <div class="seg" role="group" aria-label="买卖统计时间">${buttons}</div></div>
    <div id="tradeBody">${trades(detail, period, q)}</div></section>`,
  }
}

function standardIssue(detail, q) {
  const s = detail.sale.data
  const launch = detail.launch.data
  const scheduled = launch?.evidence === "scheduled"
  const reference = launch?.evidence === "reference"
  const time = !launch
    ? "—"
    : scheduled
      ? "计划开售"
      : launch.atMs > Date.now()
        ? "时间异常"
        : (reference ? "约 " : "") + age(launch.atMs)
  const basis = { sold: "已售代币占比", migration: "迁移进度", reference: "平台参考" }[s?.progressBasis]
  const funds =
    s?.stage === "active" && s.progressBasis !== "reference" && s.reserve != null
      ? (detail.sale.source === "four" ? "已募集 " : "实际储备 ") +
        clean(s.reserve) +
        (s.target != null ? " / 目标 " + clean(s.target) : "") +
        " " +
        clean(s.currency ?? "")
      : ""
  const stage = stages[s?.stage] ?? (q?.pair && available(q) ? "已发现主池" : "—")
  return `<section class="part issue"><div class="between"><h3>发行与持有</h3>
    ${act("dataSources", "来源与时间" + icon("right", 14), "", "muted")}</div>
    <div class="launchLine"><strong>${clean(s?.platform ?? "平台待确认")}</strong>${label(stage, "sky")}<small>${funds}</small></div>
    <div class="saleGrid">
    <div>${act("saleInfo", "内盘进度" + icon("info", 13), "", "muted")}<b class="sky">${progress(s)}</b><small>${[basis, state(detail.sale)].filter(Boolean).join(" · ")}</small></div>
    <div>发行时间<b>${time}</b><small>${[launch && (scheduled ? date(launch.atMs) : reference ? "平台参考" : "链上"), state(detail.launch)].filter(Boolean).join(" · ")}</small></div>
    <div>持币地址<b>${count(detail.holders.data)}</b><small>${state(detail.holders) || "读取 " + clock(detail.holders.fetchedAtMs / 1000)}</small></div></div>
    <p class="muted">市场数据不随选群变化</p></section>`
}

function trades(detail, period, q) {
  const reading = detail.trades[period]
  const t = reading.data
  const total = t?.buys != null && t.sells != null ? t.buys + t.sells : null
  const conflict = reading.state === "conflict"
  const net = conflict ? null : t?.netBuyUsd
  const signed = net == null ? "—" : (net > 0 ? "+" : net < 0 ? "−" : "") + usd(Math.abs(Number(net)))
  const share = t?.buySharePct == null ? "—" : t.buySharePct.toFixed(1) + "%"
  const scope = !t
    ? ""
    : t.scope === "token"
      ? "代币聚合"
      : "主池 " + clean(t.pair && t.pair === q?.pair ? (q.dex ?? short(t.pair)) : short(t.pair))
  const note =
    !conflict && t && (t.buyUsd == null || t.sellUsd == null) ? "分向金额不全，暂不计算净买入额。" : ""
  return `<table class="tradeTable" aria-label="近 ${periods[period]}买卖数据">
    <thead><tr><th>方向</th><th>笔数</th><th>成交额 (USD)</th></tr></thead>
    <tbody><tr><th class="mint">买入</th><td>${count(t?.buys)}</td><td>${usd(t?.buyUsd)}</td></tr>
    <tr><th class="red">卖出</th><td>${count(t?.sells)}</td><td>${usd(t?.sellUsd)}</td></tr>
    <tr><th>合计</th><td>${count(total)}</td><td>${usd(t?.totalUsd)}</td></tr></tbody></table>
    <div class="tradeSummary"><span>净买入额 <b class="${net > 0 ? "mint" : net < 0 ? "red" : ""}">${signed}</b></span><span>买入笔数占比 <b>${share}</b></span></div>
    ${note ? `<p class="muted">${note}</p>` : ""}
    <div class="between"><small>${[scope, conflict ? "金额待核对" : state(reading), reading.fetchedAtMs && clock(reading.fetchedAtMs / 1000)].filter(Boolean).join(" · ")}</small>${act("dataSources", "数据来源" + icon("right", 13), "", "muted")}</div>`
}

function calculation(ctx) {
  const d = ctx.asset.data
  const view = launchView(d, d.launchProgress, ctx.asset.quote)
  const item = view.items[Number(ctx.asset.calculation)]
  if (!item || !view.applicable) return sources(ctx, d)
  return ctx.modal(item.name, item.math + "<p>" + clean(view.text) + "</p>", "public", "launchDialog")
}

function sources(ctx, d) {
  const q = ctx.asset.quote
  const enhanced = d?.launchProgress !== undefined
  const eth = d?.chain === "ethereum" ? ethereumView(d, q) : null
  const launch = d?.launch.data
  const evidence =
    launch?.evidence === "reference"
      ? "平台参考，实际开售时间可能不同"
      : launch?.evidence === "scheduled"
        ? "计划开售"
        : d?.launch.source === "pump"
          ? "链上 · 按发行平台创建事件"
          : "链上"
  const rows = !d
    ? []
    : [
        ...(eth ? [] : [...(enhanced ? [] : [["发行阶段", d.sale]]), ["发行时间", d.launch]]),
        ["持币地址", d.holders],
        ["5 分钟成交", d.trades.m5],
        ["1 小时成交", d.trades.h1],
      ]
  const pool =
    q?.pair && available(q)
      ? `<p>主池 ${clean(q.dex ?? "")} ${clean(short(q.pair))} ${btn("copy", "复制地址", "copy", q.pair)}</p>`
      : ""
  const body = rows
    .map(([name, r]) => {
      const pair = r.data?.pair
      const raw = r.data?.scope
        ? `<p>USD · 买入 ${clean(r.data.buyUsd ?? "—")} · 卖出 ${clean(r.data.sellUsd ?? "—")} · 合计 ${clean(r.data.totalUsd ?? "—")}</p>`
        : ""
      return `<div class="part"><b>${name} · ${platforms[r.source] ?? "—"}</b> ${state(r)}
      ${r === d.launch && launch ? `<p>${date(launch.atMs)} · ${evidence}</p>` : ""}
      ${r === d.holders ? "<p>按平台统计地址数，不代表持有人数。</p>" : ""}
      ${pair ? `<p>主池 ${clean(short(pair))} ${btn("copy", "复制地址", "copy", pair)}</p>` : ""}${raw}
      <p>来源更新　${date(r.sourceAtMs)}<br>本机读取　${date(r.fetchedAtMs)}</p></div>`
    })
    .join("")
  return ctx.modal(
    "来源与时间",
    `<div class="marketSources">上海时间 · 市场数据不随选群变化
    ${enhanced ? launchProof(d, q) + (ctx.asset.notice ? "<p>" + clean(ctx.asset.notice) + "</p>" : "") : ""}
    ${
      eth
        ? eth.proof +
          `<details><summary>核验依据与统计范围</summary>
    <p>Ethereum 主网 · Chain ID 1 · 近 ${periods[ctx.asset.period]} · ${d.trades[ctx.asset.period].data?.scope === "pool" ? "主池" : d.trades[ctx.asset.period].data ? "代币聚合" : "成交范围待确认"}<br>群聊首提单独统计，不参与发行时间判断。</p>`
        : ""
    }
    <p>本机会将公开 CA 发送至行情商和链节点查询。</p>
    <p>基础行情 · ${clean(q?.market ?? "—")} · ${date(q?.quoteAtMs)}</p>${pool}${q?.created ? "<p>主池创建　" + date(q.created) + "</p>" : ""}${body}${eth ? "</details>" : ""}</div>`,
    "public",
    enhanced ? "launchDialog" : "",
  )
}

const momentLabels = {
  issued: "发行时间",
  deployed: "合约部署",
  created: "平台创建",
  scheduled: "约定开售",
  opened: "开售时间",
  poolCreated: "当前池创建",
  observedTrade: "最早已验证成交",
  reference: "平台参考",
}
const proofs = {
  event: "链上事件",
  contract: "合约配置",
  receipt: "交易回执",
  index: "索引记录",
  reference: "平台参考",
}
const finality = { pending: "待确认", finalized: "已最终确认", unknown: "最终性未知" }

function explorer(block, hash, tx) {
  const link = (path, name) =>
    `<a href="https://etherscan.io/${path}" target="_blank" rel="noopener noreferrer">${name} ${icon("link", 12)}</a>`
  const valid = (value) => /^0x[\da-f]{64}$/i.test(value)
  return [
    valid(tx) && link("tx/" + tx, "交易 " + short(tx)),
    valid(hash)
      ? link("block/" + hash, "区块 " + clean(block ?? short(hash)))
      : Number.isSafeInteger(block) && block >= 0 && "区块 " + block,
  ]
    .filter(Boolean)
    .join(" · ")
}

function ethereumView(d, q) {
  const enhanced = d.launchProgress !== undefined
  const reading = d.ethereumLaunch
  const withdrawn = ["reorg", "identity_conflict", "chain_mismatch", "version_mismatch"].includes(
    reading?.reason,
  )
  const x = withdrawn ? null : reading?.data
  const legacy = !reading && d.launch.data
  const primary = reading
    ? x?.primary
    : legacy && {
        kind: {
          chain: d.chain === "ethereum" ? "opened" : d.launch.source === "pump" ? "created" : "issued",
          reference: "reference",
          scheduled: "scheduled",
        }[legacy.evidence],
        atMs: legacy.atMs,
        source: d.launch.source,
        proof: legacy.evidence === "reference" ? "reference" : null,
        finality: "unknown",
      }
  const future = primary?.kind === "scheduled" && primary.atMs > Date.now()
  const when = future ? "计划开售" : (momentLabels[primary?.kind] ?? "开售时间")
  const stamp = date(primary?.atMs)
  const time = !primary
    ? "—"
    : future
      ? stamp.slice(0, 10) === date(Date.now()).slice(0, 10)
        ? "今天 " + stamp.slice(11, 16)
        : stamp.slice(0, 16)
      : (primary.kind === "reference" ? "约 " : "") + age(primary.atMs)
  const auction = x?.basis === "minimumRaise"
  const basis =
    !enhanced && { minimumRaise: "最低募集达成率", migration: "迁移目标进度", sold: "已售代币占比" }[x?.basis]
  const phase =
    {
      scheduled: primary?.kind === "scheduled" && !future ? "开售待确认" : "待开售",
      active: auction ? "拍卖中" : "发行中",
      ended: x?.earlyExit ? "提前结束，待确认" : "已到期，待确认",
      unmet: "未达标",
      refunding: "退款中",
      migrated: "已迁移",
      direct: "直接建池",
    }[x?.phase] ??
    (q?.pair || x?.timeline.some((m) => m.kind === "poolCreated") ? "已发现主池" : "发行方式待确认")
  const reason = {
    limited: "核验受限",
    chain_mismatch: "主网不匹配",
    identity_conflict: "代币身份冲突",
    version_mismatch: "版本不匹配",
    unknown_protocol: "发行方式待确认",
    no_pool: "暂无主池",
    time_unverified: "时间待核验",
    time_conflict: "时间分歧",
    reorg: "区块重组，重新核验中",
    timeout: "核验超时",
  }[reading?.reason]
  const warning = enhanced
    ? reading
      ? state(reading)
      : state(d.launch)
    : reading
      ? [...new Set([reason, state(reading)].filter(Boolean))].join(" · ")
      : [state(d.sale) || "进度暂不支持", state(d.launch)].filter(Boolean).join(" · ")
  const note =
    {
      deployed: "部署时间仅代表合约创建。",
      created: "平台创建时间仅代表发行记录建立。",
      poolCreated: "当前池创建时间会随主池变化。",
      scheduled: future ? "这是合约约定的计划时间。" : "约定时间已过。",
      observedTrade: "该时刻已可成交，历史记录可能不完整。",
      reference: "平台提供的时间为约数。",
      opened: "按已核验的开放交易证据展示。",
    }[primary?.kind] ?? ""
  const explain = note + (primary?.kind === "opened" || future ? "" : "实际开售待核验。")
  const unit = x?.currency && x.decimals != null
  const amount = (raw) => {
    if (!unit || raw == null) return "—"
    const digits = raw.padStart(x.decimals + 1, "0")
    const point = digits.length - x.decimals
    const fraction = digits.slice(point).replace(/0+$/, "")
    return clean(digits.slice(0, point) + (fraction ? "." + fraction : ""))
  }
  const currency = clean(x?.currency)
  const ratio =
    !enhanced && unit && x.amountRaw != null && x.targetRaw && BigInt(x.targetRaw) > 0n ? x.ratioPct : null
  const reached = auction && Number(ratio) >= 100
  const pct =
    ratio == null ? "—" : Number(ratio) === 0 && BigInt(x.amountRaw) > 0n ? "&lt;0.01%" : clean(ratio) + "%"
  const hint = !auction
    ? x?.basis === "sold"
      ? "已售 / 可售总量"
      : "实际储备 / 迁移目标"
    : reached
      ? "拍卖仍在继续"
      : ratio == null
        ? "募集数据待核验"
        : `距最低额还差 ${amount(String(BigInt(x.targetRaw) - BigInt(x.amountRaw)))} ${currency}`
  const math =
    basis && x.phase === "active"
      ? `<div class="ethMath"><p>${basis} · ${hint}</p>
    <strong>${amount(x.amountRaw)} ${currency} ÷ ${amount(x.targetRaw)} ${currency} = ${pct}</strong>
    ${auction ? `<p>提前结束上限 · ${amount(x.upperRaw)} ${currency}。卖出可能使募集量下降。</p>` : ""}
    <p>${warning} 达到目标不能证明已经迁移。百分比向下截取至两位小数。</p></div>`
      : ""
  const progress =
    basis && x.phase === "active"
      ? `
    <div class="between ethRate">${act("saleInfo", basis + icon("info", 13))}<b>${reached ? "最低目标已达" : pct}</b></div>
    ${ratio == null ? "" : `<progress max="100" value="${Math.min(100, Number.parseFloat(ratio) || 0)}" aria-label="${basis}"></progress>`}
    <div class="between"><small>${amount(x.amountRaw)} / ${amount(x.targetRaw)} ${currency}</small><small>${hint}</small></div>`
      : `<p>${x?.phase === "direct" ? "内盘不适用。" : "进度 — · "}${explain}</p>`
  const issue = `<section class="part issue ethIssue"><div class="between"><h3>发行与持有</h3>
    ${act("dataSources", "来源与时间" + icon("right", 14), "", "sky")}</div>
    ${
      enhanced
        ? launchHero(d, q)
        : `<div class="ethHero"><div class="between"><strong>${clean(x?.protocol || (x?.phase === "direct" ? "内盘不适用" : "发行平台待确认"))}</strong>
    ${status(phase, x?.phase === "migrated" ? "mint" : warning || ["ended", "unmet", "refunding"].includes(x?.phase) ? "gold" : "sky")}</div>
    ${progress}${warning ? `<p class="gold">${warning}</p>` : ""}</div>`
    }
    <div class="ethMeta">${act(
      "dataSources",
      `${when}${icon("right", 12)}<strong>${time}</strong>
    <small>${primary ? stamp + " · " + (future ? "计划" : primary.kind === "reference" ? "参考" : !reading ? "链上" : finality[primary.finality]) : "暂缺"}</small>`,
      "time",
    )}
    <div>持币地址<strong>${count(d.holders.data)}</strong><small>${state(d.holders) || "读取 " + clock(d.holders.fetchedAtMs / 1000)}</small></div></div>
    <p class="muted">市场数据不随选群变化</p></section>`
  const picked = (m) =>
    primary &&
    m.kind === primary.kind &&
    m.atMs === primary.atMs &&
    m.source === primary.source &&
    m.txHash === primary.txHash &&
    m.blockHash === primary.blockHash &&
    m.logIndex === primary.logIndex &&
    m.poolId === primary.poolId
  const rows = x?.timeline ?? []
  const timeline = (primary && !rows.some(picked) ? [primary, ...rows] : rows)
    .map(
      (m) =>
        `<div class="${picked(m) ? "picked" : ""}"><b>${picked(m) ? when + " · 采用" : momentLabels[m.kind]}</b>
    <time>${date(m.atMs)}</time><small>${[
      clean(platforms[m.source] ?? m.source),
      proofs[m.proof],
      finality[m.finality],
      m.logIndex != null && "日志 " + m.logIndex,
      m.poolId && "池 " + clean(m.poolId),
      explorer(m.blockNumber, m.blockHash, m.txHash),
    ]
      .filter(Boolean)
      .join(" · ")}</small></div>`,
    )
    .join("")
  const source = reading ?? d.launch
  const proof = `<div class="ethProof"><p>Ethereum · ${clean(d.ca)}</p><p class="ethExplain">${enhanced ? "" : phase + " · "}${explain} ${warning}</p>
    <div class="ethTimeline">${timeline}</div>${math}
    ${basis ? `<details><summary>原始数值 · ${basis}</summary><p>实际量 ${clean(x.amountRaw ?? "—")}<br>目标 ${clean(x.targetRaw ?? "—")}<br>提前结束上限 ${clean(x.upperRaw ?? "—")}<br>单位 ${currency || "—"} · 小数位 ${clean(x.decimals ?? "—")}</p></details>` : ""}
    ${enhanced ? "" : `<p>${[clean(platforms[source.source]), clean(x?.protocol), clean(x?.instance), explorer(x?.snapshotBlock, x?.snapshotHash)].filter(Boolean).join(" · ")}</p>`}
    <p>来源更新　${date(source.sourceAtMs)}<br>本机读取　${date(source.fetchedAtMs)}</p></div>`
  return { issue, proof, math, basis }
}

const phaseNames = {
  scheduled: "待开售",
  active: "发行中",
  goalReached: "目标已达 · 等待迁移确认",
  ended: "已到期，待确认",
  unmet: "未达标",
  refunding: "退款中",
  migrated: "已迁移",
  direct: "直接建池",
}
const metrics = {
  funds: ["已募集 / 募集上限", "募集上限尚未证实为迁移条件，仅列金额。"],
  sold: ["已售代币占比", "已售量 ÷ 初始可售量。已售量为初始可售量减去剩余可售量，卖出后比例可以下降。"],
  migration: ["迁移目标进度", "协议认可的净资产量 ÷ 本次发行的迁移目标。达标仍需确认迁移。"],
  protocolRatio: ["协议进度", "合约定点原值 ÷ 协议比例基数。不能据此反推待募集额。"],
  minimumRaise: ["最低募集达成率", "实际募集量 ÷ 最低募集额。允许超募，达到最低额不表示拍卖结束。"],
}
const reasons = {
  upstream: "行情服务暂不可用",
  delayed: "延迟",
  stage_unverified: "阶段待核验",
  unknown_protocol: "发行方式待确认",
  unsupported_version: "协议版本未支持",
  ambiguous_chain: "公链待确认",
  no_target: "发行目标待核验",
  unit_mismatch: "计量单位不匹配",
  no_pool: "暂无主池",
  limited: "来源限流",
  timeout: "读取超时",
  stale: "已过期",
  progress_conflict: "来源分歧 · 进度待复核",
  reorg: "区块重组，重新核验中",
  identity_conflict: "代币身份冲突",
  chain_mismatch: "公链不匹配",
  version_mismatch: "版本不匹配",
  protocol_conflict: "发行平台冲突",
  instance_mismatch: "发行实例不匹配",
}
const keyOf = (asset) => asset.chain + ":" + (asset.chain === "solana" ? asset.ca : asset.ca.toLowerCase())

export function acceptDetail(asset, incoming) {
  if (!incoming?.ca || keyOf(incoming) !== keyOf(asset)) return null
  const next = incoming.launchProgress?.data
  if (!next) return incoming
  if (next.assetKey !== keyOf(asset))
    return { ...incoming, launchProgress: { state: "conflict", reason: "identity_conflict", data: null } }
  const previous = asset.data?.launchProgress?.data
  if (
    previous &&
    (next.revision < previous.revision ||
      (next.revision === previous.revision && previous.instance !== next.instance))
  )
    return asset.data
  return incoming
}

function launchView(asset, reading, quote, now = Date.now()) {
  const reason = reading?.reason
  const withdrawn =
    [
      "identity_conflict",
      "chain_mismatch",
      "version_mismatch",
      "unsupported_version",
      "ambiguous_chain",
      "protocol_conflict",
      "instance_mismatch",
      "reorg",
    ].includes(reason) ||
    (reading?.state === "conflict" && reason !== "progress_conflict")
  const x = !withdrawn && reading?.data?.assetKey === keyOf(asset) ? reading.data : null
  const snap = x?.snapshot
  const elapsed = snap ? now - snap.observedAtMs : null
  const stale =
    ["stale", "expired"].includes(reason) ||
    reading?.state === "stale" ||
    elapsed > 45000 ||
    (x?.expiresAtMs != null && now > x.expiresAtMs)
  const phase =
    x?.phase === "active" && x.basis === "minimumRaise"
      ? "拍卖中"
      : (phaseNames[x?.phase] ??
        (quote?.pair || asset.ethereumLaunch?.data?.timeline?.some((m) => m.kind === "poolCreated")
          ? "已发现主池"
          : "发行方式待确认"))
  const applicable = ["active", "goalReached"].includes(x?.phase)
  const terminal = ["direct", "migrated"].includes(x?.phase)
  const timed = snap?.observedAtMs > 0 && elapsed >= 0
  const items = [x, x?.secondary]
    .filter(
      (m) =>
        timed &&
        m &&
        (reason !== "unit_mismatch" || (m === x ? ["sold", "protocolRatio"].includes(m.basis) : !x.basis)),
    )
    .filter(
      (m) =>
        m.unit?.id &&
        m.unit.symbol &&
        Number.isInteger(m.unit.decimals) &&
        m.unit.decimals >= 0 &&
        m.unit.decimals <= 255 &&
        (Object.hasOwn(metrics, m.basis) || (m === x.secondary && !m.basis && m.numeratorRaw != null)),
    )
    .map((m) => {
      const definition = metrics[m.basis ?? "funds"]
      const unit = m.unit
      const raw = m.basis === "protocolRatio"
      const amount = (value) => {
        if (value == null || !/^\d+$/.test(value)) return "—"
        const decimals = raw ? 0 : unit?.decimals
        const digits = value.padStart(decimals + 1, "0")
        const point = digits.length - decimals
        const fraction = digits.slice(point).replace(/0+$/, "")
        return clean(
          BigInt(digits.slice(0, point)).toLocaleString("en-US") + (fraction ? "." + fraction : ""),
        )
      }
      const n = m.numeratorRaw
      const d = m.denominatorRaw
      const bounded = raw || m.basis === "sold"
      const valid =
        /^\d+$/.test(n) && /^\d+$/.test(d) && BigInt(d) > 0n && (!bounded || BigInt(n) <= BigInt(d))
      const rate = valid ? (BigInt(n) * 10000n) / BigInt(d) : null
      const expected =
        rate === null
          ? null
          : !rate && BigInt(n) > 0n
            ? "<0.01"
            : String(rate / 100n) + "." + String(rate % 100n).padStart(2, "0")
      const show =
        applicable &&
        valid &&
        expected === m.ratioPct &&
        (x.phase === "active" || BigInt(n) > 0n) &&
        m.verification !== "none" &&
        m.ratioPct != null &&
        m.basis !== null
      const prefix = { estimated: "约 ", reference: "平台参考 " }[m.verification] ?? ""
      const pct = show ? prefix + clean(m.ratioPct) + "%" : ""
      const name = definition[0]
      const symbol = raw ? "" : clean(unit?.symbol)
      const equation = amount(n) + " / " + amount(d) + " " + symbol
      const gap =
        !valid || raw || !m.basis
          ? ""
          : BigInt(n) >= BigInt(d)
            ? m.basis === "minimumRaise"
              ? "最低目标已达"
              : "目标已达"
            : (m.basis === "sold" ? "剩余 " : "还差 ") + amount(String(BigInt(d) - BigInt(n))) + " " + symbol
      const math = `<div class="ethMath"><p>${definition[1]}</p>
      <strong>${equation}${pct ? " = " + pct : m.basis ? " · 待核验" : ""}</strong>
      <p>分子原值 ${clean(n ?? "—")}<br>分母原值 ${clean(d ?? "—")}<br>单位 ${clean(unit?.symbol ?? "—")} · 小数位 ${clean(unit?.decimals ?? "—")}<br>${clean(unit?.id)}</p>
      ${m.upperRaw != null ? `<p>提前结束上限 ${amount(m.upperRaw)} ${symbol} · 原值 ${clean(m.upperRaw)}</p>` : ""}
      <p>百分比向下截取至两位小数。上海时间 ${date(snap?.observedAtMs)}</p></div>`
      return {
        primary: m === x,
        name,
        basis: m.basis,
        pct,
        math,
        gap: raw ? "按协议精度换算" : gap,
        equation: raw ? "合约直接返回" : equation,
        ratio: m.ratioPct,
        verified: m.verification === "verified",
      }
    })
  const main = items.find((item) => item.primary)
  const quality = !main?.pct
    ? terminal || ["unmet", "refunding"].includes(x?.phase)
      ? snap?.finality === "finalized"
        ? "已确认"
        : "待确认"
      : "待核验"
    : stale
      ? "已过期"
      : elapsed > 30000
        ? "延迟"
        : reason === "progress_conflict"
          ? "待复核"
          : main.verified
            ? "实时"
            : x.verification === "estimated"
              ? "估算"
              : "平台参考"
  const reference =
    x?.referencePct === "<0.01" || /^\d+(\.\d{1,2})?$/.test(x?.referencePct)
      ? clean(x.referencePct) + "%"
      : ""
  const note = reasons[reason] ?? (reading && reading.state !== "stale" ? state(reading) : "")
  const text = [quality, timed && age(snap.observedAtMs), note !== quality && note]
    .filter(Boolean)
    .join(" · ")
  return { x, phase, applicable, terminal, items, main, quality, text, stale, reference }
}

export function launchBadge(t, now = Date.now()) {
  const r = t.quote?.launchProgress
  if (!r || (t.quote.chain && t.quote.chain !== t.chain)) return ""
  const v = launchView(t, r, t.quote, now)
  if (!v.x || v.x.verification !== "verified" || !v.x.protocol) return ""
  const value =
    v.main?.verified && v.main.pct
      ? (v.stale ? "上次 " : "") + v.main.pct + " · " + v.quality
      : clean(v.phase)
  return `<small class="launchBadge" data-key="${clean(keyOf(t))}" title="${clean(v.x.protocol)} · ${clean(v.main?.name)} ${value}">${value} · ${clean(v.x.protocol)}</small>`
}

function launchHero(d, q) {
  const v = launchView(d, d.launchProgress, q)
  const bars = v.applicable
    ? v.items
        .map(
          (item, i) => `
    <div class="between ethRate">${act("saleInfo", item.name + icon("info", 13), String(i))}
    <b>${item.pct ? (v.stale ? "上次 " : "") + item.pct : item.basis ? "待核验" : ""}</b></div>
    ${item.pct ? `<progress max="100" value="${Math.min(100, Number.parseFloat(item.ratio) || 0)}" aria-label="${item.name}"></progress>` : ""}
    <div class="between"><small>${item.equation}</small><small>${item.gap}</small></div>`,
        )
        .join("")
    : ""
  return `<div class="ethHero launchCard ${v.quality === "实时" ? "live" : ""}">
    <div class="between"><strong>${clean(v.x?.protocol || "发行平台待确认")}</strong>${status(v.phase, v.terminal ? "mint" : "sky")}</div>
    ${bars || `<p>${v.terminal ? "内盘不适用" : v.applicable ? "进度待核验" : "暂无适用的实时进度"}</p>`}
    ${v.reference && !v.terminal ? `<p>平台参考 ${v.reference}</p>` : ""}
    <div class="between launchFoot"><span>${clean(v.text)}</span>${v.stale && !v.terminal ? act("launchRetry", "重新核验" + icon("right", 13), "", "sky") : act("dataSources", "查看依据" + icon("right", 13), "", "sky")}</div></div>`
}

function launchProof(d, q) {
  const v = launchView(d, d.launchProgress, q)
  const x = v.x
  const s = x?.snapshot
  const r = d.launchProgress
  const sol = d.chain === "solana"
  const host = { solana: "solscan.io", bsc: "bscscan.com", ethereum: "etherscan.io" }[d.chain]
  const tx = s?.tx
  const valid = sol ? /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(tx) : /^0x[\da-f]{64}$/i.test(tx)
  return `<div class="ethProof"><p>${choices.chain[d.chain]} 主网 · ${clean(d.ca)}</p>
    <p class="ethExplain">${clean(x?.protocol ?? "发行平台待确认")} · ${v.phase}<br>${clean(v.text)}</p>
    <p>来源 ${clean(r?.source === "rpc" ? choices.chain[d.chain] + " RPC" : (platforms[r?.source] ?? r?.source ?? "—"))} · 版本 ${clean(x?.version ?? "—")}<br>发行实例 ${clean(x?.instance ?? "—")} · 修订号 ${clean(x?.revision ?? "—")}<br>${q?.pair ? "主池 " + clean(q.pair) + "<br>" : ""}
    ${sol ? "Slot" : "区块"} ${clean(s?.height ?? "—")} · ${finality[s?.finality] ?? "待核验"}<br>${clean(s?.hash)}
    ${valid ? `<br><a href="https://${host}/tx/${tx}" target="_blank" rel="noopener noreferrer">交易 ${tx}</a>` : ""}</p>
    <p>链上观测　${date(s?.observedAtMs)}<br>来源更新　${date(r?.sourceAtMs)}<br>本机读取　${date(r?.fetchedAtMs)}</p>
    ${!v.main?.pct && x?.numeratorRaw != null ? `<p>分子原值 ${clean(x.numeratorRaw)}</p>` : ""}
    ${r?.reason ? `<p>核验说明 · ${clean(reasons[r.reason] ?? r.reason)}</p>` : ""}
    ${v.reference ? `<p>平台参考 ${v.reference} · 单独列示</p>` : ""}
    ${v.items.map((item) => `<details><summary>${item.name} · 计算依据</summary>${item.math}</details>`).join("")}</div>`
}
