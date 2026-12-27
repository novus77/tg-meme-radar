import { money } from "./client.js"
export const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
const states = {
  loading: "加载中",
  ready: "",
  partial: "部分数据缺失",
  missing: "暂无数据",
  unsupported: "暂不支持",
  stale: "已过期",
  conflict: "来源差异",
  limited: "来源限流",
  error: "读取失败",
}
const stages = {
  staged: "准备中",
  scheduled: "计划开售",
  active: "内盘中",
  complete: "内盘已完成",
  migrated: "已迁移",
  direct: "直接建池",
  unknown: "—",
}
const sources = {
  rpc: "Ethereum RPC",
  launchlab: "Raydium LaunchLab",
  meteora: "Meteora DBC",
  blockscout: "Blockscout",
  doppler: "Doppler",
  pump: "Pump.fun",
  four: "Four.meme",
  flap: "Flap",
  binance: "Binance Web3",
  dex: "DEX Screener",
}
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
})
const date = (ms) => (ms > 0 ? clock.format(ms) : "—")
const count = (n) => (n == null ? "—" : n.toLocaleString("en-US"))
function age(seconds) {
  if (seconds < 60) return seconds + " 秒"
  if (seconds < 3600) return Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒"
  if (seconds < 86400) return Math.floor(seconds / 3600) + " 小时"
  return Math.floor(seconds / 86400) + " 天"
}
export function usd(value, signed = false) {
  if (value == null) return "—"
  const n = Math.abs(Number(value))
  if (!n) return "$0"
  const sign = Number(value) < 0 ? "−" : signed ? "+" : ""
  return sign + money(n)
}
export function progress(s) {
  if (s?.stage !== "active" || s.progressPct == null) return "—"
  const n = s.progressPct
  if (!n) return s.progressBasis === "reference" ? "0% · 平台参考" : "0%"
  const pct =
    n < 0.01
      ? "&lt;0.01%"
      : n.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          roundingMode: "floor",
        }) + "%"
  return (s.estimate ? "约 " : "") + pct + (s.progressBasis === "reference" ? " · 平台参考" : "")
}
function launchText(l, now) {
  if (!l) return "—"
  if (l.evidence === "scheduled") return "计划开售 " + date(l.atMs)
  if (l.atMs > now) return "时间异常"
  const elapsed = age(Math.floor((now - l.atMs) / 1000))
  return l.evidence === "chain" ? elapsed + "前" : "约 " + elapsed + "前"
}
const kinds = {
  deployed: ["合约部署", "部署仅表示合约已创建。"],
  created: ["平台创建", "平台创建记录不一定代表开放交易。"],
  scheduled: ["约定开售", "合约约定的起始时间，实际成交可能更晚。"],
  opened: ["开售时间", "按核验的开放交易证据展示，换池不会重置开售时间。"],
  poolCreated: ["当前池创建", "仅代表当前主池的创建时间。"],
  observedTrade: ["最早已验证成交", "仅证明该时刻已可成交。"],
  reference: ["平台参考", "平台提供的约数，尚未核验。"],
}
const proofs = {
  legacy: "旧版记录",
  event: "链上事件",
  contract: "合约配置",
  receipt: "交易回执",
  index: "索引记录",
  reference: "平台参考",
}
const finality = { pending: "待确认", finalized: "已最终确认", unknown: "确认状态未知" }
const reasons = {
  delayed: "延迟",
  stage_unverified: "发行阶段待核验",
  not_requested: "暂未读取",
  protocol_conflict: "发行平台冲突",
  instance_mismatch: "发行实例不匹配",
  no_target: "发行目标待核验",
  unsupported_version: "协议版本暂不支持",
  ambiguous_chain: "公链待核验",
  unit_mismatch: "目标单位不匹配",
  stale: "已过期",
  unknown_protocol: "发行方式待确认",
  no_pool: "未发现主池",
  time_unverified: "实际开售待核验",
  limited: "核验受限",
  time_conflict: "时间分歧",
  reorg: "区块重组，重新核验中",
  chain_mismatch: "主网不匹配",
  identity_conflict: "代币身份冲突",
  version_mismatch: "版本不匹配",
  expired: "数据已过期",
  timeout: "核验超时",
  source_limited: "来源限流",
  source_error: "读取失败",
  settlement_pending: "已到期，待确认",
  progress_conflict: "进度分歧",
}
function explorer(type, hash, label) {
  return /^0x[0-9a-fA-F]{64}$/.test(hash)
    ? `<a target="_blank" rel="noopener noreferrer" href="https://etherscan.io/${type}/${hash}">${label}</a>`
    : type === "block"
      ? label
      : ""
}
function issueCard(d, period, now, quote, source, status) {
  const eth = d.chain === "ethereum"
  const enhanced = d.launchProgress !== undefined ? launchCard(d, now, quote) : null
  const r = d.ethereumLaunch
  const data = ["reorg", "identity_conflict", "chain_mismatch", "version_mismatch"].includes(r?.reason)
    ? null
    : r?.data
  const legacy = !r && d.launch.data
  const primary =
    data?.primary ||
    (legacy && {
      ...legacy,
      kind: { chain: "opened", scheduled: "scheduled", reference: "reference" }[legacy.evidence],
      source: d.launch.source,
      proof: legacy.evidence === "reference" ? "reference" : "legacy",
      finality: "unknown",
    })
  const future = primary?.kind === "scheduled" && primary.atMs > now
  const title = future ? "计划开售" : kinds[primary?.kind]?.[0] || "开售时间"
  const stamp = date(primary?.atMs)
  const when = future
    ? (stamp.slice(0, 10) === date(now).slice(0, 10) ? "今天 " : stamp.slice(0, 11)) + stamp.slice(11, 16)
    : launchText(
        primary && { atMs: primary.atMs, evidence: primary.kind === "reference" ? "reference" : "chain" },
        now,
      )
  const auction = data?.basis === "minimumRaise"
  const pool = quote?.pair || data?.timeline.some((m) => m.kind === "poolCreated")
  const phase =
    {
      scheduled: future ? "待开售" : "开售待确认",
      active: auction ? "拍卖中" : "发行中",
      ended: data?.earlyExit ? "提前结束，待确认" : "已到期，待确认",
      unmet: "未达标",
      refunding: "退款中",
      migrated: "已迁移",
      direct: "直接建池",
    }[data?.phase] || (pool ? "已发现主池" : "发行方式待确认")
  const note = {
    scheduled: future ? "尚未开始募集" : "约定时间已过，实际开售待核验",
    direct: "内盘不适用",
    migrated: "迁移已核验",
    refunding: "募集未达标",
    unknown: pool ? "发行方式待确认" : "",
  }[data?.phase]
  const warning = r
    ? [
        ...new Set(
          [
            r.state === "conflict" && r.reason !== "progress_conflict" ? "时间分歧" : status(r),
            reasons[r.reason] || esc(r.reason),
          ].filter(Boolean),
        ),
      ].join(" · ")
    : [!enhanced && "内盘进度暂不支持", status(d.launch)].filter(Boolean).join(" · ")
  const basis = { minimumRaise: "最低募集达成率", migration: "迁移目标进度", sold: "已售代币占比" }[
    data?.basis
  ]
  const unit = esc(data?.currency)
  const amount = (raw) => {
    if (raw == null || data.decimals == null || !unit) return "—"
    if (!data.decimals) return esc(raw)
    const digits = raw.padStart(data.decimals + 1, "0")
    const fraction = digits.slice(-data.decimals).replace(/0+$/, "")
    return esc(digits.slice(0, -data.decimals) + (fraction ? "." + fraction : ""))
  }
  const active = !enhanced && data?.phase === "active" && basis
  const valid =
    active &&
    data.amountRaw != null &&
    data.targetRaw &&
    BigInt(data.targetRaw) > 0n &&
    data.decimals != null &&
    unit &&
    data.ratioPct != null
  const pct = valid ? Number(data.ratioPct) : 0
  const rate = !valid
    ? "—"
    : (pct < 0.01 && BigInt(data.amountRaw) > 0n) || data.ratioPct.startsWith("<")
      ? "&lt;0.01%"
      : esc(data.ratioPct.includes(".") ? data.ratioPct : data.ratioPct + ".00") + "%"
  const actual = amount(data?.amountRaw)
  const target = amount(data?.targetRaw)
  const reached = valid && auction && BigInt(data.amountRaw) >= BigInt(data.targetRaw)
  const hint = !valid
    ? "进度待核验"
    : !auction
      ? data.basis === "sold"
        ? "已售量 / 可售量"
        : "实际储备 / 迁移目标"
      : reached
        ? "拍卖仍在继续 · 尚未迁移"
        : "距最低额还差 " + amount(String(BigInt(data.targetRaw) - BigInt(data.amountRaw))) + " " + unit
  const math = active
    ? `<p class="ethMath">${actual} ÷ ${target} = ${rate}</p>
    <p>${actual} / ${target} ${unit} · ${hint}</p>
    <p>${auction ? "最低募集额 " + target + " " + unit + "，提前结束上限 " + amount(data.upperRaw) + " " + unit + "。卖出可能使募集量下降。" : "达到目标后仍需核对迁移事件。"}</p>`
    : ""
  const timeline = data?.timeline || []
  const picked = (m) =>
    m.kind === primary?.kind &&
    m.atMs === primary.atMs &&
    m.source === primary.source &&
    m.proof === primary.proof
  const rows = primary && !timeline.some(picked) ? [primary, ...timeline] : timeline
  const trades = d.trades[period]
  const evidence =
    (enhanced?.evidence || "") +
    (eth
      ? `<b>Ethereum 主网 · 上海时间</b>
    <p class="ethExplain">${kinds[primary?.kind]?.[1] || ""}${primary?.kind === "opened" || future ? "" : "实际开售待核验"} ${warning}</p>
    ${rows
      .map(
        (m) => `<div class="ethMoment ${picked(m) ? "accent" : ""}">
      <b>${m.kind === "scheduled" && m.atMs > now ? "计划开售" : kinds[m.kind][0]}${picked(m) ? " · 主卡" : ""}</b>
      <time>${date(m.atMs)}</time><small>${esc(sources[m.source] || m.source)} · ${proofs[m.proof]} · ${finality[m.finality]}</small>
      ${explorer("block", m.blockHash, m.blockNumber != null ? "区块 " + m.blockNumber : m.blockHash ? "区块" : "")}
      ${m.txHash ? explorer("tx", m.txHash, "交易") : ""}
      ${m.logIndex != null ? "日志 " + m.logIndex : ""}${m.poolId ? "<code>池 " + esc(m.poolId) + "</code>" : ""}</div>`,
      )
      .join("")}
    ${math}
    <details id="ethScope"><summary>核验依据与统计范围</summary>
      主网 · Chain ID 1
      ${data?.instance ? "<code>发行实例 " + esc(data.instance) + "</code>" : ""}
      ${data?.snapshotBlock != null ? explorer("block", data.snapshotHash, "快照区块 " + data.snapshotBlock) : ""}
      ${source(r ? "发行核验" : title, r || d.launch)}
      ${source("持币地址", d.holders)}地址数不等于人数
      ${source("成交", trades)}${trades.data?.scope === "pool" ? "主池" : trades.data ? "代币聚合" : "范围未知"} · 近 ${period === "m5" ? "5 分钟" : "1 小时"}
      <p>群聊首提单独统计，不参与发行时间判断。</p></details>`
      : `
    ${source("发行", d.launch)}${date(d.launch.data?.atMs)} 上海时间
    ${d.launch.data?.evidence === "reference" ? " · 平台参考，实际开售时间可能不同" : ""}
    ${source("持币地址", d.holders)}地址数不等于人数`)
  return `<section class="launch ethIssue" data-asset="${esc(keyOf(d))}" data-instance="${esc(d.launchProgress?.data?.instance)}">
    <div class="bar"><h2>发行与持有</h2><button id="ethSource" data-proof="evidence" class="accent">来源与时间 ›</button></div>
    ${
      enhanced?.hero ??
      `<div class="ethHero"><div class="bar"><b>${esc(sources[data?.protocol] || data?.protocol || (data?.phase === "direct" ? "直接建池" : "发行平台待确认"))}</b>
      <span class="${data?.phase === "migrated" ? "up" : ["ended", "unmet", "refunding"].includes(data?.phase) ? "gold" : "accent"}">● ${phase}</span></div>
      ${
        active
          ? `<div class="bar"><button id="ethRate" data-proof="calculation">${basis} ⓘ</button><b class="accent">${reached ? "最低目标已达" : rate}</b></div>
        ${valid ? `<progress max="100" value="${Math.min(100, pct || 0)}" aria-label="${basis}"></progress>` : ""}
        <div class="bar"><small>${actual} / ${target} ${unit}</small><small>${hint}</small></div>`
          : note
            ? "<small>" + note + "</small>"
            : ""
      }
      ${warning ? '<small class="gold">' + warning + "</small>" : ""}</div>`
    }
    <div class="grid"><button id="ethWhen" data-proof="evidence"><small>${eth ? title : future ? "计划开售" : d.launch.data?.evidence === "reference" ? "平台参考" : "发行时间"} ›</small><b>${when}</b>
      <small>${stamp.slice(-8)}${primary ? " · " + (future ? "计划" : proofs[primary.proof]) : ""}${primary?.finality === "pending" ? " · 待确认" : ""}</small></button>
      <div><small>持币地址</small><b>${count(d.holders.data)}</b><small class="gold">${status(d.holders)}</small><small>更新 ${date(d.holders.sourceAtMs || d.holders.fetchedAtMs).slice(-8)}</small></div></div>
    ${dialog("evidence", "来源与时间", evidence)}${enhanced?.dialogs ?? (active ? dialog("calculation", basis, math) : "")}</section>`
}

export function detailHtml(d, period, now, quote) {
  if (!d) return "<section class=muted>" + (d === null ? "暂无可用详情" : "详情补数未开启") + "</section>"
  const sale = d.sale.data
  const launch = d.launch.data
  const trades = d.trades[period]
  const t = trades.data
  const total = t?.buys != null && t.sells != null ? t.buys + t.sells : null
  const conflict = trades.state === "conflict"
  const status = (r) => {
    if (r.state === "stale" && r.fetchedAtMs)
      return (
        (r.reason === "amount_conflict" ? "金额待核对 · " : "") +
        "已过期 · " +
        age(Math.max(0, Math.floor((now - r.fetchedAtMs) / 1000))) +
        "前"
      )
    if (r.reason === "no_trade_breakdown") return "缺少分向金额"
    if (r.reason === "time_conflict" || r.reason === "progress_conflict") return "来源差异"
    return states[r.state]
  }
  const source = (label, r) =>
    `<p>${label} · ${sources[r.source] || "—"} ${status(r)}<small>来源更新 ${date(r.sourceAtMs)}<br>本机读取 ${date(r.fetchedAtMs)}</small></p>`
  const reserve = sale?.stage === "active" && sale.progressBasis !== "reference" && sale.reserve != null
  const net = conflict || t?.buyUsd == null || t.sellUsd == null ? null : t.netBuyUsd
  const stamp = (ms) => date(ms).slice(-8)
  const issue =
    d.chain === "ethereum" || d.launchProgress !== undefined
      ? issueCard(d, period, now, quote, source, status)
      : `<section class="launch">
    <div class="bar"><h2>发行与持有</h2></div>
    <div class="launchLine"><b>${esc(sale?.platform || sources[d.sale.source] || "—")}</b>
    <span class="${sale?.stage === "active" ? "up" : ""}">${stages[sale?.stage] || (quote?.pair ? "已发现主池" : "—")}</span>
    ${reserve ? `<small>${d.sale.source === "four" ? "已募集" : "实际储备"} ${esc(sale.reserve)} ${sale.target != null ? " / 目标 " + esc(sale.target) : ""} ${esc(sale.currency)}</small>` : ""}</div>
    <div class="bar progress"><small>内盘进度</small><b class="accent">${progress(sale)}</b><small>${sale?.progressBasis === "migration" ? "迁移进度" : sale?.progressBasis === "sold" ? "已售比例" : ""}</small></div>
    <small class="gold">${status(d.sale)}</small>
    <div class="grid">
      <div><small>发行时间</small><b>${launchText(launch, now)}</b><small class="gold">${status(d.launch)}</small><small>${stamp(launch?.atMs)}${launch?.evidence === "reference" ? " · 参考" : launch?.evidence === "chain" ? " · 链上" : ""}</small></div>
      <div><small>持币地址</small><b>${count(d.holders.data)}</b><small class="gold">${status(d.holders)}</small><small>更新 ${stamp(d.holders.sourceAtMs || d.holders.fetchedAtMs)}</small></div>
    </div>
    <details id="evidence"><summary>来源与时间</summary>
    ${source("进度", d.sale)}${sale?.progressBasis === "sold" ? "按已售代币比例" : sale?.progressBasis === "migration" ? "按迁移目标计算" : ""}
    ${source("发行", d.launch)}${date(launch?.atMs)} 上海时间
    ${launch?.evidence === "reference" ? " · 实际开售时间可能不同" : d.launch.source === "pump" ? " · 按发行平台创建事件" : ""}
    ${source("持币地址", d.holders)}按平台统计，地址数不等于人数</details>
  </section>`
  return `${issue}
  <section class="trades"><div class="bar"><h2>买卖数据</h2><div class="periods">
  ${["m5", "h1"].map((key) => `<button id="${key}" data-period="${key}" aria-pressed="${period === key}">${key === "m5" ? "5 分钟" : "1 小时"}</button>`).join("")}</div></div>
  <small class="gold">${conflict ? "金额待核对" : status(trades)}</small>
  <table><thead><tr><th>方向</th><th>笔数</th><th>成交额 (USD)</th></tr></thead>
  <tbody><tr><td class="up">买入</td><td>${count(t?.buys)}</td><td>${usd(t?.buyUsd)}</td></tr>
  <tr><td class="down">卖出</td><td>${count(t?.sells)}</td><td>${usd(t?.sellUsd)}</td></tr>
  <tr><td>合计</td><td>${count(total)}</td><td>${usd(t?.totalUsd)}</td></tr></tbody></table>
  <div class="tradeSummary"><span class="${net > 0 ? "up" : net < 0 ? "down" : ""}"><small>净买入额</small><b>${usd(net, true)}</b></span>
  <span><small>买入笔数占比</small><b>${total && t.buySharePct != null ? t.buySharePct.toFixed(1) + "%" : "—"}</b></span></div>
  <details id="marketSource"><summary><span>${t?.scope === "pool" ? "主池 · " + esc(t.pair ? t.pair.slice(0, 6) + "…" + t.pair.slice(-5) : "DEX Screener") : t ? "代币聚合" : "—"} · ${stamp(trades.fetchedAtMs)}</span>数据来源</summary>${source("成交", trades)}
  ${t?.pair ? `主池 <code>${esc(t.pair)}</code><button id="copyPair">复制池地址</button>` : ""}
  净买入额为同一来源买入额减卖出额。占比按笔数计算。</details></section>`
}

const marketStates = {
  checking: "正在核对公链和合约",
  loading: "已核验，等待报价",
  partial: "部分行情可用",
  stale: "行情过期",
  unavailable: "行情暂缺",
  invalid_contract: "所选链的合约无效",
  rpc_pending: "等待链节点核验",
  no_pool: "主池待确认",
  limited: "行情来源限流",
  upstream: "行情来源暂不可用",
}

export function tokenView(target, snapshot, market, width, issue) {
  const source = snapshot?.token
  const row = source?.chain === target.chain && source.ca === target.ca ? source : null
  const groups = row && snapshot.groupCount && row.status !== "no_groups"
  const complete = groups && (snapshot.windowComplete ?? snapshot.coverage === "complete")
  const known = groups && (complete || row.mentions > 0)
  const discussion = !row
    ? issue || "正在同步群聊"
    : !groups
      ? "尚未开启监控群聊"
      : !complete
        ? "观察不完整，仅统计已收到的信号"
        : row.status === "pending"
          ? row.verification || "候选地址验证中"
          : row.mentions === 0
            ? "近 " + width + " 分钟暂无群聊提及"
            : ""
  const legacy = market.legacy
  const quote = legacy ? row?.quote : market.quote
  const label = market.error || marketStates[market.reason] || marketStates[market.state]
  const description =
    market.state === "partial" && quote?.market
      ? quote.market
      : [label, quote?.market].filter(Boolean).join(" · ")
  const detail = legacy ? (row ? snapshot.detail : null) : market.detail
  const summary = legacy ? row?.market : description
  return {
    asOfMs: legacy ? snapshot?.asOf * 1000 : market.asOfMs,
    coverage: snapshot?.coverage,
    detail,
    token: {
      ...(known ? row : { ...target, mentions: null, accounts: null, groups: null, origins: [] }),
      notice: [discussion, legacy && "请升级本机服务或开启独立行情，当前使用群聊快照"]
        .filter(Boolean)
        .join(" · "),
      symbol: quote?.symbol || row?.symbol,
      curve: legacy ? row?.curve : quote?.curve,
      quote: market.state === "stale" && quote ? { ...quote, stale: true } : quote,
      market:
        detail?.launchProgress === undefined
          ? summary
          : summary
              ?.split(" · ")
              .filter((part) => !/(进度|占比|达成率).*%/.test(part))
              .join(" · "),
    },
  }
}

const labels = {
  sold: "已售代币占比",
  migration: "迁移目标进度",
  protocolRatio: "协议进度",
  minimumRaise: "最低募集达成率",
}
const meanings = {
  sold: "已售量 ÷ 初始可售量。回卖会使占比下降，售完仍需核验迁移。",
  migration: "协议认可的净募集量 ÷ 本次发行的迁移目标。达标后仍需核验迁移。",
  protocolRatio: "合约定点原值 ÷ 比例基数。不能据此推算剩余募集额。",
  minimumRaise: "实际募集量 ÷ 最低募集额。达标并不意味着结束，回卖可能使比例下降。",
}
const phases = {
  scheduled: "待开售",
  active: "发行中",
  goalReached: "目标已达 · 等待迁移确认",
  ended: "已到期，待确认",
  unmet: "未达标",
  refunding: "退款中",
  migrated: "已迁移",
  direct: "直接建池",
}
const verification = { verified: "已核验", estimated: "估算", reference: "平台参考", none: "待核验" }
const raw = (value) => typeof value === "string" && /^\d+$/.test(value)
const percentage = (value) =>
  value === "<0.01" || (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value))
const keyOf = (asset) => asset.chain + ":" + (asset.chain === "solana" ? asset.ca : asset.ca.toLowerCase())

function quantity(value, decimals) {
  if (!raw(String(value))) return "—"
  const digits = String(value).padStart(decimals + 1, "0")
  const point = digits.length - decimals
  const fraction = digits.slice(point).replace(/0+$/, "")
  return BigInt(digits.slice(0, point)).toLocaleString("en-US") + (fraction ? "." + fraction : "")
}

function metric(m, phase, secondary = false) {
  if (!m || !["active", "goalReached"].includes(phase)) return
  const unit = m.unit
  if (
    !unit?.id ||
    !unit.symbol ||
    !Number.isInteger(unit.decimals) ||
    unit.decimals < 0 ||
    unit.decimals > 255
  )
    return
  const symbol = esc(unit.symbol)
  const amount = (v) => quantity(v, m.basis === "protocolRatio" ? 0 : unit.decimals)
  if (secondary && !m.basis && raw(m.numeratorRaw)) {
    return {
      label: "已募集 / 募集上限",
      amounts: amount(m.numeratorRaw) + " / " + amount(m.denominatorRaw) + " " + symbol,
      quality: m.verification,
      math: `<p>募集上限尚未证实为迁移条件，仅列金额。</p>
        <code>分子 ${m.numeratorRaw} · 分母 ${esc(m.denominatorRaw ?? "—")}<br>单位 ${symbol} · 精度 ${unit.decimals}<br>${esc(unit.id)}</code>`,
    }
  }
  if (
    !Object.hasOwn(labels, m.basis) ||
    !raw(m.numeratorRaw) ||
    !raw(m.denominatorRaw) ||
    !percentage(m.ratioPct) ||
    m.verification === "none"
  )
    return
  const n = BigInt(m.numeratorRaw)
  const d = BigInt(m.denominatorRaw)
  if (!d || (!n && phase !== "active") || (n > d && ["sold", "protocolRatio"].includes(m.basis))) return
  const rate = (n * 10000n) / d
  const pct = n && !rate ? "<0.01" : String(rate / 100n) + "." + String(rate % 100n).padStart(2, "0")
  if (pct !== m.ratioPct) return
  const hint =
    m.basis === "protocolRatio"
      ? "按协议精度换算"
      : n >= d
        ? m.basis === "minimumRaise"
          ? "最低目标已达"
          : "目标已达"
        : (m.basis === "sold" ? "剩余 " : "还差 ") + amount(d - n) + " " + symbol
  const cap =
    m.basis === "minimumRaise" && raw(m.upperRaw) ? "提前结束上限 " + amount(m.upperRaw) + " " + symbol : ""
  return {
    label: labels[m.basis],
    pct: esc(pct) + "%",
    width: Number(rate > 10000n ? 10000n : rate) / 100,
    amounts: m.basis === "protocolRatio" ? "合约直接返回" : amount(n) + " / " + amount(d) + " " + symbol,
    hint,
    quality: m.verification,
    math: `<p class="ethMath">${amount(n)} ÷ ${amount(d)} = ${esc(pct)}%</p>
      <p>${meanings[m.basis]} ${cap}</p><code>分子 ${n} · 分母 ${d}<br>单位 ${symbol} · 精度 ${unit.decimals}<br>${esc(unit.id)}</code>`,
  }
}

function launchView(asset, reading, now, pool) {
  const mismatch = reading?.data && reading.data.assetKey !== keyOf(asset)
  const reason = mismatch ? "identity_conflict" : reading?.reason
  const invalid = [
    "identity_conflict",
    "chain_mismatch",
    "ambiguous_chain",
    "protocol_conflict",
    "instance_mismatch",
    "reorg",
    "version_mismatch",
    "unsupported_version",
  ].includes(reason)
  const p =
    invalid || (reading?.state === "conflict" && reason !== "progress_conflict") ? null : reading?.data
  const snap = p?.snapshot
  const elapsed = now - snap?.observedAtMs
  const timed = snap?.observedAtMs > 0 && elapsed >= 0
  const expired =
    elapsed > 45000 ||
    reading?.state === "stale" ||
    ["stale", "expired"].includes(reason) ||
    (p?.expiresAtMs != null && now > p.expiresAtMs)
  const conflict = reading?.state === "conflict" || reason === "progress_conflict"
  // Four can verify token sales while the quote asset precision is still unknown.
  const usable = timed && (reason !== "unit_mismatch" || p.basis === "sold" || p.basis === "protocolRatio")
  const primary = usable && metric(p, p.phase)
  const secondary = timed && (reason !== "unit_mismatch" || !p.basis) && metric(p.secondary, p.phase, true)
  const phase =
    p?.phase === "active" && p.basis === "minimumRaise"
      ? "拍卖中"
      : phases[p?.phase] || (pool ? "已发现主池" : "发行方式待确认")
  const terminal = ["direct", "migrated", "refunding", "unmet"].includes(p?.phase)
  const quality = !primary
    ? terminal
      ? snap?.finality === "finalized"
        ? "已确认"
        : "待确认"
      : "待核验"
    : expired
      ? "已过期"
      : elapsed > 30000
        ? "延迟"
        : conflict
          ? "待复核"
          : primary.quality !== "verified"
            ? verification[primary.quality]
            : "实时"
  const note = ["direct", "migrated"].includes(p?.phase)
    ? "内盘不适用"
    : p?.phase === "unknown" && pool
      ? "发行方式待确认"
      : p?.phase === "active" && !primary
        ? "进度待核验"
        : ""
  const warning = reasons[reason] || esc(reason) || states[reading?.state] || ""
  return { p, snap, phase, primary, secondary, expired, quality, note, warning, elapsed, timed }
}

export function boardProgress(asset, now) {
  const reading = asset.quote?.launchProgress
  if (!reading || (asset.quote.chain && asset.quote.chain !== asset.chain)) return ""
  const view = launchView(asset, reading, now, asset.quote.pair)
  if (!view.p?.protocol || view.p.verification !== "verified") return ""
  if (!view.primary) return `<small class="boardProgress">${esc(view.p.protocol)} · ${view.phase}</small>`
  return `<small class="boardProgress">${esc(view.p.protocol)} · ${view.primary.label}
    ${view.expired ? "上次 " : ""}${view.primary.pct} · ${view.quality}</small>`
}

function dialog(id, label, body) {
  return `<dialog id="${id}" aria-label="${label}"><div class="bar"><h2>${label}</h2><form method="dialog"><button class="accent">关闭</button></form></div>${body}</dialog>`
}

function launchCard(d, now, quote) {
  const reading = d.launchProgress
  const view = launchView(
    d,
    reading,
    now,
    quote?.pair || d.ethereumLaunch?.data?.timeline?.some((m) => m.kind === "poolCreated"),
  )
  const p = view.p
  const snap = view.snap
  const protocol = esc(p?.protocol || "发行平台待确认")
  const status = view.quality + (view.timed ? " · " + age(Math.floor(view.elapsed / 1000)) + "前" : "")
  const metrics = [view.primary, view.secondary].map((item, index) => {
    if (!item) return { html: "", popup: "" }
    const id = index ? "secondaryCalculation" : "calculation"
    const prefix =
      (view.expired ? "上次" : "") + (item.quality === "verified" ? "" : verification[item.quality])
    return {
      html: `<div class="bar"><button id="${index ? "secondaryRate" : "ethRate"}" data-proof="${id}">${prefix}${item.label} ⓘ</button><b class="accent">${item.pct || ""}</b></div>
        ${item.pct ? `<progress max="100" value="${item.width}" aria-label="${item.label}"></progress>` : ""}
        <div class="bar"><small>${item.amounts}</small><small>${item.hint || ""}</small></div>`,
      popup: dialog(
        id,
        item.label,
        `<b>${protocol} · ${verification[item.quality]}</b>${item.math}<p>${item.amounts}</p><p>${status} · ${date(snap.observedAtMs)} 上海时间</p>`,
      ),
    }
  })
  const reference =
    percentage(p?.referencePct) && !["direct", "migrated"].includes(p.phase)
      ? "<small>平台参考 " + esc(p.referencePct) + "%</small>"
      : ""
  const sol = d.chain === "solana"
  const network = { solana: "Solana", ethereum: "Ethereum", bsc: "BSC" }[d.chain]
  const domain = sol ? "solscan.io" : d.chain === "bsc" ? "bscscan.com" : "etherscan.io"
  const tx = sol ? /^[1-9A-HJ-NP-Za-km-z]{64,88}$/ : /^0x[0-9a-fA-F]{64}$/
  const link = tx.test(snap?.tx)
    ? `<a href="https://${domain}/tx/${snap.tx}" target="_blank" rel="noopener noreferrer">交易 ↗</a>`
    : ""
  const evidence = `<b>${network} 主网 · 上海时间</b><code>CA ${esc(d.ca)}</code>
    <p class="ethExplain">${protocol} · ${view.phase} · ${status}<br>${view.warning || view.note}${reference}</p>
    <div class="ethMoment">来源 ${esc(reading?.source === "rpc" ? network + " RPC" : sources[reading?.source] || reading?.source || "—")} · 版本 ${esc(p?.version || "—")}
    <code>发行实例 ${esc(p?.instance || "—")}</code>
    ${
      snap
        ? `${sol ? "Slot" : "区块"} ${esc(snap.height)} · ${finality[snap.finality]} ${link}
      <code>${esc(snap.hash)}</code><time>链上观测 ${date(snap.observedAtMs)}</time>`
        : ""
    }
    <time>本机读取 ${date(reading?.fetchedAtMs)}</time>
    ${reading?.sourceAtMs ? "<time>来源更新 " + date(reading.sourceAtMs) + "</time>" : ""}
    ${p ? "修订号 " + esc(p.revision) : ""}
    ${p?.phase === "active" && !view.primary && raw(p.numeratorRaw) ? "<code>分子原值 " + p.numeratorRaw + "</code>" : ""}
    ${quote?.pair ? "<code>主池 " + esc(quote.pair) + "</code>" : ""}</div>`
  const hero = `<div class="ethHero coverage ${view.quality === "实时" ? "" : "quiet"}">
    <div class="bar"><b>${protocol}</b><span class="accent">● ${view.phase}</span></div>
    ${metrics.map((item) => item.html).join("")}
    ${view.note ? "<small>" + view.note + "</small>" : ""}${reference}
    ${view.warning && view.warning !== view.quality ? '<small class="gold">' + view.warning + "</small>" : ""}
    <div class="bar freshness"><span>${status}</span>${view.expired ? '<button id="launchRetry">重新核验 ›</button>' : '<button id="launchProof" data-proof="evidence">查看依据 ›</button>'}</div></div>`
  return { hero, evidence, dialogs: metrics.map((item) => item.popup).join("") }
}

// Revisions are scoped to one asset and service session, including retractions.
export function currentDetail(asset, previous, next) {
  if (!next) return next
  if (keyOf(next) !== keyOf(asset)) return null
  const reading = next.launchProgress
  const prior = previous?.launchProgress?.data
  const data = reading?.data
  if (data && data.assetKey !== keyOf(asset))
    return { ...next, launchProgress: { ...reading, data: null, reason: "identity_conflict" } }
  if (
    data &&
    prior?.assetKey === data.assetKey &&
    (prior.revision > data.revision || (prior.revision === data.revision && prior.instance !== data.instance))
  )
    return previous
  return next
}
