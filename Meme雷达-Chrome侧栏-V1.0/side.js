import {
  snapshotState,
  poolQuery,
  debot,
  local,
  fullPage,
  gmgn,
  queryFor,
  request,
  percent,
  growth,
  money,
} from "./client.js"
import { Follower, delay } from "./follow.js"
import { canonical } from "./target.js"

const el = (id) => document.getElementById(id)
import { MarketWatch } from "./market.js"
import { esc, boardProgress, currentDetail, detailHtml, tokenView } from "./detail.js"
const short = (ca) => ca.slice(0, 6) + "…" + ca.slice(-5)
const time = (at) => (at ? new Date(at * 1000).toLocaleTimeString("zh-CN", { hour12: false }) : "—")
const stamp = (at) => (at ? new Date(at * 1000).toLocaleString("zh-CN", { hour12: false }) : "—")
const color = (n) => (n > 0 ? "up" : n < 0 ? "down" : "")
const chainName = (chain) => ({ bsc: "BSC", ethereum: "ETH", solana: "SOL" })[chain]
const href = (label, url, cls = "") =>
  url ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noreferrer">${label}</a>` : ""
const empty = (title, msg, action = "") =>
  `<section class="empty"><h2>${esc(title)}</h2><p>${esc(msg)}</p>${action}</section>`
const grid = (rows) =>
  `<div class="grid">${rows.map(([label, value, cls]) => `<div><small>${label}</small><b class="${cls || ""}">${esc(value ?? "—")}</b></div>`).join("")}</div>`
const who = (people) =>
  people
    .map(
      (p) =>
        `<div class="line"><div><b class="gold">${esc(p.name)}</b><small>${esc(p.group)}</small></div><time>${time(p.at)}</time></div>`,
    )
    .join("")
const windowId = (await chrome.windows.getCurrent()).id
let view = "token",
  width = 15,
  chain = "all",
  board = "hot"
let period = "m5",
  selected = "",
  caps,
  session,
  restore,
  timer,
  serial = 0,
  controller,
  last,
  failures = 0,
  toastTimer,
  retryTimer,
  lastHtml = "",
  back
let market = { state: "checking", detail: null }
let issue = ""
let accepted
let freshnessTimer
const watch = new MarketWatch((data) => {
  const fallback = data.legacy && !market.legacy
  const prior = accepted?.launchProgress
  market =
    data.error && !data.terminal && data.error !== "行情身份不符" && prior?.data && prior.state !== "conflict"
      ? {
          ...data,
          detail: {
            ...accepted,
            launchProgress: {
              ...prior,
              state: "stale",
              reason: prior.reason || (data.limited ? "limited" : "source_error"),
            },
          },
        }
      : data
  showToken()
  if (fallback) void poll()
})
function showToken() {
  if (view !== "token" || !follow.token || document.hidden) return
  const model = tokenView(follow.token, last, market, width, issue)
  if (!market.legacy || last) accepted = currentDetail(follow.token, accepted, model.detail)
  content(current({ ...model, detail: accepted }))
  scheduleFreshness([accepted?.launchProgress], showToken)
}

function scheduleFreshness(readings, paint) {
  clearTimeout(freshnessTimer)
  const now = Date.now()
  const deadlines = readings
    .flatMap((reading) => {
      const data = reading?.data
      const at = data?.snapshot?.observedAtMs
      return at ? [at + 30001, at + 45001, data.expiresAtMs == null ? 0 : data.expiresAtMs + 1] : []
    })
    .filter((at) => at > now)
  if (deadlines.length) freshnessTimer = setTimeout(paint, Math.min(...deadlines) - now)
}
function watchToken(force = false) {
  if (document.hidden || view !== "token" || !follow.token) return watch.stop()
  if (!watch.key || watch.key !== selected) market = { state: "checking", detail: null }
  showToken()
  void watch.start(follow.token, force)
}
const follow = new Follower(() => {
  const key = follow.token?.chain + ":" + follow.token?.ca
  if (selected !== key) {
    accepted = undefined
    period = "m5"
  }
  selected = key
  clearTimeout(retryTimer)
  if (follow.retry) retryTimer = setTimeout(() => scan(true), 15000)
  controls()
  if (view === "token") reset()
})
function controls() {
  el("follow").checked = follow.enabled
  el("lock").disabled = !follow.token
  el("lock").querySelector("span").textContent = follow.locked ? "已锁定 · 解锁" : "锁定"
  el("lock").setAttribute("aria-pressed", String(follow.locked))
  el("ranks").hidden = view !== "boards"
  el("chain").hidden = view !== "boards"
  el("scope").hidden = view !== "boards"
  for (const [kind, value] of Object.entries({ view, board, chain, time: width })) {
    for (const b of document.querySelectorAll("[data-" + kind + "]"))
      b.setAttribute("aria-pressed", String(b.dataset[kind] === String(value)))
  }
}
function current(d) {
  const t = d.token
  const detail = d.detail && (d.detail.chain !== t.chain || d.detail.ca !== t.ca) ? null : d.detail
  const stage =
    detail?.launchProgress === undefined ? detail?.sale.data?.stage : detail.launchProgress?.data?.phase
  const q =
    t.curve &&
    ["direct", "migrated", "complete", "goalReached", "ended", "unmet", "refunding"].includes(stage)
      ? null
      : t.quote
  const rule = t.rule
  const rate =
    t.growth != null
      ? growth(t.growth)
      : t.status !== "ranked"
        ? "—"
        : d.coverage !== "complete"
          ? "样本不足"
          : t.fresh
            ? "首次发现"
            : "上期为零"
  const pool = follow.token.pair
  const different =
    pool &&
    q?.pair &&
    pool !== q.pair &&
    !(t.chain !== "solana" && pool.toLowerCase() === q.pair.toLowerCase())
  const notes = [
    t.fresh ? "本期首见" : "",
    t.groups > 1 ? "多群提及" : "",
    t.growth > 0 ? "讨论升温" : "",
    t.members?.length ? "重点人员提及" : "",
  ].filter(Boolean)
  const full = fullPage(t, width)
  return `${back ? '<button id="back" class="accent">‹ 返回' + (back.view === "boards" ? "热榜" : "动态") + "</button>" : ""}
 <section class="tokenID">
 <span class="avatar">${esc(Array.from(t.symbol || t.ca.replace(/^0x/, ""))[0]?.toUpperCase())}</span>
 <div class="identity"><div class="coin"><strong>${esc(t.symbol || short(t.ca))}</strong><span class="badge ${t.chain}">${chainName(t.chain)}</span></div>
 <details id="address"><summary>${esc(short(t.ca))}</summary><code>${esc(t.ca)}</code>
 <small>${follow.locked ? "已锁定" : follow.manual ? "手动查看" : follow.enabled ? "跟随网页" : "联动关闭"}</small></details></div>
 <button id="copy"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M5 16H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1"/></svg>复制 CA</button>
 </section>
 <section class="chatScore">
 <div class="bar"><details id="heat"><summary>热度 <b class="score">${t.heat ?? "—"}</b> ⓘ</summary>
 <small>本链排名 ${t.rank ? "#" + t.rank : "—"} · ${notes.join(" · ") || "全部启用群 · 近 " + width + " 分钟"}</small></details>
 <div id="tokenWindows">${el("windows").innerHTML}</div></div>
  ${t.notice ? `<small class="gold">${esc(t.notice)}</small>` : ""}
 ${grid([
   ["有效提及", t.mentions],
   ["参与账号", t.accounts],
   ["覆盖群聊", t.groups],
   ["讨论增速", rate, color(t.growth)],
 ])}
 </section>
 <section class="market"><div class="bar"><h2>基础行情</h2><small class="${q?.stale ? "gold" : ""}">${esc(t.market || (q ? "本机主池" : "暂无本机行情"))}${q?.quoteAtMs > 0 ? " · " + time(q.quoteAtMs / 1000) : ""}${q?.stale ? " · 已过期" : ""}</small></div>
 ${grid([
   ["价格", q && money(q.price)],
   ["市值", q && money(q.cap)],
   ["5 分钟涨跌", q && percent(q.change), q?.stale ? "muted" : color(q?.change)],
 ])}
 ${different ? '<small class="gold">网页交易池与本机报价主池不同</small>' : ""}
 <small>本机会用链和公开 CA 向行情商及链节点查询。扩展不读取网页正文或钱包，不发送原始网址。</small>
 </section>
 ${detailHtml(detail, period, Date.now(), q)}
 <section class="origins"><div class="bar"><h2>提及来源</h2>${href((t.mentions ?? "—") + " 次有效提及 ›", full)}</div>
 <div class="distribution">${t.origins.map((g) => `<i style="flex:${Number(g.mentions)}"></i>`).join("")}</div>${t.origins.map((g) => `<div class="line"><span>${esc(g.name)}</span><b>${g.mentions} 次</b></div>`).join("") || (t.mentions == null ? "<small>来源暂不可用</small>" : "<small>暂无有效来源</small>")}</section>
 <section><div class="bar"><h2>重点人员 · ${t.members?.length ?? "—"}</h2>${href("重点追踪 ↗", local + "/focus")}</div>
 ${t.members?.length ? who(t.members) : `<small>${t.members ? "本期暂无关注对象提及" : "重点追踪暂不可用"}</small>`}
 ${rule ? `<div class="details"><small>共同提及 · ${rule.minutes} 分钟内至少 ${rule.min} 人${t.incomplete ? " · 观察不完整" : ""}</small>${t.joint ? shared(t.joint) : "尚未达到条件"}</div>` : ""}</section>
 ${href("查看完整详情 ↗", full, "primary")}
 <div class="bar">${href("GMGN ↗", gmgn(t))}${href("Debot ↗", debot(t))}${rule && t.status !== "ranked" && t.chain !== "ethereum" ? href("历史来源 ↗", local + "/focus?token=" + t.ca + "&from=radar") : ""}</div>`
}
function shared(m) {
  return `<details data-shared="${esc(m.chain)}:${esc(m.ca)}" class="details"><summary class="gold">${m.count} 人共同提及 · 跨度 ${Math.floor(m.span / 60)} 分 ${m.span % 60} 秒</summary>${who(m.members)}</details>`
}
function entry(t, value, sub, rank = "") {
  const ca = canonical(t.chain, t.ca)
  if (!ca) return ""
  return `<div class="listRow">${rank ? `<span class="place">${rank}</span>` : ""}
 <button data-ca="${ca}" data-network="${t.chain}"><b>${esc(t.symbol || short(ca))}</b><small>${chainName(t.chain)} · ${short(ca)}</small>${boardProgress(t, Date.now())}</button>
 <div class="value"><b>${esc(value)}</b><small>${esc(sub)}</small></div>
 ${href("GMGN ↗", gmgn(t))}</div>`
}
function lists(d) {
  if (view === "boards") {
    const rows = d.boards[board]
    scheduleFreshness(
      rows.map((row) => row.quote?.launchProgress),
      () => {
        if (view === "boards" && last === d && !document.hidden) content(lists(d))
      },
    )
    if (!rows.length)
      return empty(
        d.groupCount ? "本期暂无上榜代币" : "还没有启用群聊",
        board === "rising" && d.coverage !== "complete"
          ? "需要两期连续观察数据才能比较讨论增速"
          : "试试切换时间窗口或公链",
      )
    return `<section>${rows.map((t) => entry(t, board === "hot" ? t.heat + " 分" : board === "first" ? time(t.firstAt) : growth(t.growth), t.mentions + " 次提及", t.rank)).join("")}</section>`
  }
  const f = d.tracking
  if (!f) return empty("重点追踪暂不可用", "请检查本机工作台")
  return `<section><h2>共同提及</h2><small>${f.rule.minutes} 分钟内至少 ${f.rule.min} 人 · 全部监控范围</small>
 ${f.joint.map((m) => entry(m, m.count + " 人", time(m.last)) + shared(m)).join("") || '<p class="muted details">暂未达到条件</p>'}</section>
 <section><div class="bar"><h2>重点人员动态</h2>${href("查看全部 ↗", local + "/focus?tab=activity")}</div>
 ${f.activity.map((e) => entry(e, e.name, e.group + " · " + stamp(e.at) + (e.confirmed ? "" : " · 待确认"))).join("") || "<small>关注对象提及 CA 后会出现在这里</small>"}</section>`
}
function content(html) {
  if (lastHtml === html) return
  const proof = document.querySelector(".ethIssue dialog[open]")
  const active = document.activeElement
  const focus = el("content").contains(active) ? active : null
  const expanded = [...document.querySelectorAll("details[open]")].map((e) => e.id || e.dataset.shared)
  const pos = el("content").parentElement.scrollTop
  el("content").innerHTML = html
  for (const e of document.querySelectorAll("details"))
    if (expanded.includes(e.id || e.dataset.shared)) e.open = true
  if (proof) {
    const next = el(proof.id)
    if (
      next?.parentElement.dataset.asset === proof.parentElement.dataset.asset &&
      next?.tagName === "DIALOG" &&
      next.parentElement.dataset.instance === proof.parentElement.dataset.instance
    ) {
      next.dataset.trigger = proof.dataset.trigger
      next.showModal()
      next.scrollTop = proof.scrollTop
    }
  }
  lastHtml = html
  const target = restore?.focus || focus
  if (target) {
    const same = target.id
      ? el(target.id)
      : target.closest("details")?.id
        ? el(target.closest("details").id)?.querySelector("summary")
        : [...el("content").querySelectorAll("button[data-ca],a,summary")].find(
            (node) =>
              node.tagName === target.tagName &&
              (target.href
                ? node.href === target.href
                : target.dataset.ca
                  ? target.dataset.ca === node.dataset.ca && target.dataset.network === node.dataset.network
                  : node.closest("details")?.dataset.shared === target.closest("details")?.dataset.shared),
          )
    same?.focus({ preventScroll: true })
  }
  el("content").parentElement.scrollTop = restore?.scroll ?? pos
  restore = undefined
}
function pickerPrompt() {
  content(
    empty(
      follow.busy ? "正在核对交易池" : follow.error || "等待选择代币",
      follow.enabled
        ? "打开 Debot、GMGN 或 DEX Screener 的受支持页面，或手动输入 CA。"
        : "网页联动已关闭，可手选代币。",
      '<button class="primary" id="pick">输入代币地址</button>',
    ),
  )
}
function render(d) {
  el("status").textContent = "接收中"
  el("status").className = "ok"
  el("sync").textContent = "同步 " + time(d.asOf)
  const warnings = view === "token" || caps?.panelV2 ? [] : ["请升级本机服务以查看三链和详情"]
  el("workbench").href = view === "token" && follow.token ? fullPage(follow.token, width) : local + "/radar"

  if (view === "token" && follow.manual && follow.error) warnings.push(follow.error)
  if (d.groupCount && view === "boards" && d.coverage !== "complete")
    warnings.push(d.coverage === "gap" ? "统计存在缺口" : "数据积累中")
  if (view === "activity" && d.tracking?.incomplete) warnings.push("观察不完整，仅统计已收到的信号")
  el("message").textContent = warnings.join(" · ")
  if (view === "token" && follow.token) {
    last = d
    issue = d.unsupported ? "请升级本机服务以查看本链讨论" : ""
    return showToken()
  }
  if (d.unsupported) {
    content(empty("当前服务不支持 Ethereum", "请升级本机服务，或手动选择其他链。"))
  } else if (view === "token" && !follow.token) {
    pickerPrompt()
  } else content(lists(d))
  last = d
}
async function load(signal) {
  // A status probe also detects a service downgrade before sending extended parameters.
  for (const attempt of [0, 1]) {
    const status = await request("status", signal)
    if (signal.aborted) return
    if (status.session && status.session !== session) {
      if (session) {
        accepted = undefined
        watch.stop()
        watchToken()
      }
      session = status.session
      last = null
      if (view === "token") showToken()
      else content('<section class="muted">正在同步会话…</section>')
    }
    if (snapshotState(last, status).state !== "online") return status
    caps = status.capabilities
    for (const option of document.querySelectorAll('[data-chain="ethereum"]'))
      option.disabled = !caps?.panelV2
    const query = queryFor(
      view,
      follow.token,
      chain,
      width,
      market.legacy ? caps : { ...caps, tokenDetail: false },
    )
    if (!query) return { ...status, unsupported: view !== "token" || !!follow.token }
    const result = await request("snapshot?" + query, signal)
    if (signal.aborted) return
    if (result.session && result.session !== session) {
      last = null
      if (view === "token") showToken()
      else content('<section class="muted">会话已切换</section>')
      if (!attempt) continue
      return { error: "会话已切换" }
    }
    if (result.rejected && caps?.panelV2 && !attempt) continue
    if (result.rejected && query.includes("detail=1"))
      return request("snapshot?" + query.replace("&detail=1", ""), signal)
    return result
  }
}
async function poll() {
  if (document.hidden) return
  clearTimeout(timer)
  controller?.abort()
  const id = ++serial
  controller = new AbortController()
  const currentRequest = controller
  const timeout = setTimeout(() => currentRequest.abort(), 4500)
  const result = await load(controller.signal).catch(() => ({
    error: currentRequest.signal.aborted ? "群聊同步超时" : "本机服务不可用",
  }))
  clearTimeout(timeout)
  if (id !== serial) return
  const changed = result?.session && result.session !== session
  const next = snapshotState(changed ? null : last, !result || changed ? { error: "同步中断" } : result)
  if (next.state === "online") {
    const recovered = failures > 0
    failures = 0
    render(result)
    if (recovered && view === "token" && follow.enabled && !follow.locked)
      return scan(follow.retry).then(() => {
        if (id === serial) timer = setTimeout(poll, delay(0))
      })
  } else {
    failures++
    last = view === "token" ? null : next.snapshot
    const offline = result?.error === "本机服务不可用" ? "本机服务不可用" : "接收中断"
    const problem = {
      disconnected: ["机器人未连接", "请连接机器人并启用监控群聊。"],
      interrupted: ["接收中断", "等待 Telegram 恢复接收，暂不更新统计。"],
      upgrade: ["请更新本机服务", "当前 3766 服务不支持此版侧栏，请加载新版面板服务。"],
      offline: [view === "token" ? offline : "同步中断", "请检查本机 3766 面板与 3765 接收服务。"],
    }[next.state]
    el("status").textContent = problem[0]
    el("status").className = ""
    el("message").textContent = last ? "数据已过期 · 上次同步 " + stamp(last.asOf) : ""
    if (view === "token" && follow.token) {
      issue = problem[0]
      el("sync").textContent = "群聊未同步"
      showToken()
    } else if (view === "token") {
      el("sync").textContent = "群聊未同步"
      pickerPrompt()
    } else if (!last) {
      el("sync").textContent = "等待同步"
      content(
        empty(
          ...problem,
          next.state === "disconnected"
            ? href("机器人管理 ↗", "http://127.0.0.1:3765/")
            : '<button class="primary" id="retry">重新连接</button>',
        ),
      )
    }
  }
  timer = setTimeout(poll, delay(failures))
}

function reset() {
  clearTimeout(freshnessTimer)
  last = null
  el("workbench").href = view === "token" && follow.token ? fullPage(follow.token, width) : local + "/radar"
  el("content").parentElement.scrollTop = 0
  el("message").textContent = ""
  el("sync").textContent = "正在同步"
  issue = ""
  el("status").textContent = "同步中"
  el("status").className = ""
  if (view !== "token") {
    clearTimeout(retryTimer)
    if (follow.busy || follow.retry) follow.page = ""
    follow.cancel()
  }
  watchToken()
  if (view === "token" && !follow.token) pickerPrompt()
  if (view !== "token") content('<section class="muted">正在读取本机统计…</section>')
  void poll()
}
async function active() {
  const [tab] = await chrome.tabs.query({ active: true, windowId }).catch(() => [])
  return tab?.pendingUrl || tab?.url
}
async function resolve(target, signal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(6000)])
  const path = poolQuery(target, { panelV2: true })
  return request(path, timeout).catch(() => ({ error: "无法确认基础币，请检查本机服务或手动输入 CA" }))
}
function scan(force = false) {
  if (document.hidden || view !== "token") return Promise.resolve()
  return follow.read(active, resolve, force)
}
function choose(t) {
  if (follow.locked && !confirm("解除当前代币锁定并查看所选代币？")) return
  if (view !== "token")
    back = { view, width, focus: document.activeElement, scroll: el("content").parentElement.scrollTop }
  view = "token"
  follow.accept(t, true)
}
function manual() {
  el("problem").textContent = ""
  el("ca").value = ""
  el("network").value = follow.token?.chain || "solana"
  el("picker").showModal()
}
el("webPrefs").onclick = async () => {
  const dialog = el("webDialog")
  const root = el("webSettings")
  const { mountSettings } = await import("./web-settings.js")
  dialog.showModal()
  const panel = mountSettings(root, {
    load: () => chrome.runtime.sendMessage({ type: "toast-load" }),
    save: (settings) => chrome.runtime.sendMessage({ type: "toast-save", settings }),
  })
  dialog.onclose = () => panel.destroy()
}
el("webClose").onclick = () => el("webDialog").close()
el("manual").onclick = manual
el("cancel").onclick = () => el("picker").close()
el("picker").querySelector("form").onsubmit = (e) => {
  e.preventDefault()
  const chain = el("network").value
  const ca = canonical(chain, el("ca").value.trim())
  if (!ca) {
    el("problem").textContent = "地址格式与所选公链不符"
    return
  }
  el("picker").close()
  choose({ chain, ca })
}
document.addEventListener("click", (event) => {
  const menu = el("chain")
  if (!menu.contains(event.target)) menu.open = false
  const option = event.target.closest("[data-chain]")
  if (!option) return
  chain = option.dataset.chain
  menu.open = false
  menu.querySelector("summary").textContent = option.textContent
  menu.querySelector("summary").focus()
  controls()
  reset()
})
el("follow").onchange = async (e) => {
  follow.enable(e.target.checked)
  if (follow.enabled) void scan(true)
  await chrome.storage.local.set({ following: follow.enabled })
}
el("lock").onclick = () => {
  follow.lock(!follow.locked)
  if (!follow.locked) void scan(true)
}
el("refresh").onclick = () => {
  if (view === "token" && follow.enabled && !follow.locked && (follow.retry || !follow.token))
    return scan(true)
  watchToken(true)
  void poll()
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button")
  if (!b) return
  const v = b.dataset
  if (b.id === "launchRetry") {
    watchToken(true)
    return poll()
  }
  if (v.proof) {
    const dialog = el(v.proof)
    dialog.dataset.trigger = b.id
    dialog.showModal()
    return
  }
  if (v.period && follow.token) {
    period = v.period
    showToken()
    return
  }
  if ((b.id === "copy" || b.id === "copyPair") && follow.token) {
    el("toast").textContent = await navigator.clipboard
      .writeText(b.id === "copy" ? follow.token.ca : el("marketSource").querySelector("code").textContent)
      .then(
        () => "地址已复制",
        () => "请展开地址手动复制",
      )
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (el("toast").textContent = ""), 1800)
  }
  if (b.id === "pick") manual()
  if (b.id === "retry") void poll()
  if (v.ca) return choose({ chain: v.network, ca: v.ca })
  if (b.id === "back" && back) {
    view = back.view
    width = back.width
    const previous = back
    back = undefined
    controls()
    reset()
    restore = previous
    return
  }
  if (v.view) {
    restore = undefined
    const returning = view !== "token" && v.view === "token"
    view = v.view
    back = undefined
    if (returning && follow.enabled && !follow.locked) {
      controls()
      const previous = serial
      await scan()
      if (previous === serial && view === "token") reset()
      return
    }
  }
  if (v.time) width = Number(v.time)
  if (v.board) board = v.board
  if (v.view || v.time || v.board) {
    controls()
    reset()
  }
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.following) return
  const enabled = changes.following.newValue !== false
  if (enabled === follow.enabled) return
  follow.enable(enabled)
  if (enabled) void scan(true)
})
document.addEventListener(
  "close",
  (e) => {
    if (e.target.dataset?.trigger) el(e.target.dataset.trigger)?.focus({ preventScroll: true })
  },
  true,
)
document.addEventListener("keydown", (e) => {
  const box = e.target.closest("details")
  if (e.key === "Escape" && box) {
    e.preventDefault()
    box.open = false
    box.querySelector("summary").focus()
  }
  const group = e.target.closest("nav,#windows,#tokenWindows,#ranks,.periods")
  if (!group || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return
  e.preventDefault()
  const buttons = [...group.querySelectorAll("button")]
  buttons[
    (buttons.indexOf(e.target) + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 1) + buttons.length) %
      buttons.length
  ].focus()
})
const stored = await chrome.storage.local.get(["following", "theme"])
function theme(light) {
  document.documentElement.classList.toggle("light", light)
  document.documentElement.dataset.theme = light ? "light" : "dark"
  el("theme").title = light ? "切换深色" : "切换浅色"
  el("theme").setAttribute("aria-label", el("theme").title)
}
theme(stored.theme !== "dark")
el("theme").onclick = () => {
  const light = !document.documentElement.classList.contains("light")
  theme(light)
  void chrome.storage.local.set({ theme: light ? "light" : "dark" })
}
follow.enabled = stored.following !== false
chrome.tabs.onActivated.addListener((info) => {
  if (info.windowId === windowId) void scan()
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (tab.windowId === windowId && tab.active && (change.url || change.status)) void scan()
})
function pause() {
  serial++
  clearTimeout(timer)
  clearTimeout(freshnessTimer)
  clearTimeout(retryTimer)
  controller?.abort()
  watch.stop()
  last = null
  issue = ""
  follow.cancel()
}
window.addEventListener("pagehide", pause)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return pause()
  const previous = serial
  void scan(!follow.token).then(() => {
    if (previous !== serial) return
    watchToken()
    void poll()
  })
})
controls()
if (follow.enabled) void scan()
void poll()
