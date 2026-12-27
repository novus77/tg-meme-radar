import { applySkin, entrySkin, listenForSkin, rememberLoginSkin, skinNames, skinPicker } from "./skins.js"
import { showReception, showMonitoring } from "./reception.js"

const $ = (id) => document.getElementById(id)
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
const paths = {
  radar: "M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12l9-9 M12 11v2",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  star: "M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z",
  source: "M4 4h16v5H4zM4 15h16v5H4zM8 6.5h.1M8 17.5h.1",
  gear: "M10 2h4l.7 2.5 2.4 1.3 2.5-.5 2 3.4-1.8 2v2.6l1.8 2-2 3.4-2.5-.5-2.4 1.3L14 22h-4l-.7-2.5-2.4-1.3-2.5.5-2-3.4 1.8-2v-2.6l-1.8-2 2-3.4 2.5.5 2.4-1.3z M15.4 12a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 1 1 6.8 0",
  screen: "M2 4h20v13H2zM12 17v4M8 21h8",
  plugin: "M3 4h18v16H3zM14 4v16M17 8h1",
  admin: "M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6",
  moon: "M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  reset: "M3 4v6h6M4 9a8.5 8.5 0 1 1 1 9",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  people: "M15 20v-2a6 5 0 0 0-12 0v2M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3 3 0 0 1 0 6m1 4q4 0 4 5",
  chat: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
  box: "M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M8 5l8 5",
  spark: "M10 3Q9 10 2 12q7 1 8 9 1-8 8-9-7-2-8-9z M19 2v6m-3-3h6",
  fire: "M12 22C2 21 2 12 8 7q0 4 2 4 4-5 2-9 8 4 8 12 0 7-8 8zM10 21q-2-3 2-7 4 4 2 7",
  trend: "M3 17l6-6 4 4 8-9m-6 0h6v6",
  arrow: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M6 18L18 6",
  menu: "M3 6h18M3 12h18M3 18h18",
  key: "M13 14a6 6 0 1 0-3-3l-8 8v3h4l2-2v-2h2zM16 7h1",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",
  world: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  log: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h4",
  copy: "M9 9h12v12H9zM15 6V3H3v12h3",
  check: "M4 12l5 5 11-11",
  link: "M9 15l6-6m-4-2 2-2a4 4 0 1 1 6 6l-2 2M7 11l-2 2a4 4 0 1 0 6 6l2-2",
  send: "M2 11l20-8-5 18-6-5-4 2 1-5 9-6-10 5z",
}
function ic(n, size = 17, c = "currentColor") {
  return (
    '<svg width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" stroke="' +
    c +
    '" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    paths[n] +
    '"/></svg>'
  )
}
const logo = ic("radar", 34).replace("<svg", '<svg class="logo"')
const btn = (label, action, style = "btn", icon = "") =>
  '<button class="' + style + '" data-do="' + action + '">' + (icon ? ic(icon, 16) : "") + label + "</button>"
const ib = (i, a, t) =>
  '<button class="icon" data-do="' + a + '" title="' + t + '" aria-label="' + t + '">' + ic(i) + "</button>"
const tag = (s, c = "") => '<span class="tag ' + c + '">' + s + "</span>"
const seg = (list, idx, a) =>
  '<div class="seg">' + list.map((t, i) => btn(t, a + ":" + i, idx === i ? "sel" : "")).join("") + "</div>"
const sw = (on, a, label) =>
  '<button class="switch ' +
  (on ? "on" : "") +
  '" role="switch" aria-checked="' +
  on +
  '" aria-label="' +
  label +
  '" data-do="' +
  a +
  '"></button>'
const tile = (i, n = 0) => '<span class="tile tone' + n % 6 + '">' + ic(i, 19) + "</span>"
const chains = ["Solana", "BSC", "Ethereum", "X Layer"]
const ci = (i) =>
  '<svg width="14" height="14" viewBox="0 0 20 20">' +
  [
    '<path fill="#23ddb2" d="M4 3h14l-3 3H1z"/><path fill="#7875ed" d="M1 8h14l3 3H4z"/><path fill="#a968ff" d="M4 13h14l-3 3H1z"/>',
    '<path fill="#edb000" d="M10 0l6 6-2 2-4-4-4 4-2-2zM0 10l3-3 3 3-3 3zm14 0 3-3 3 3-3 3zM10 20l-6-6 2-2 4 4 4-4 2 2zM7 10l3-3 3 3-3 3z"/>',
    '<path fill="#7186ff" d="M10 0l6 10-6 3-6-3zM4 11l6 4 6-4-6 9z"/><path fill="#5262c7" d="M10 0l6 10-6 3zM10 15l6-4-6 9z"/>',
    '<path d="M3 3l14 14M17 3L3 17" fill="none" stroke="currentColor" stroke-width="3"/>',
  ][i] +
  "</svg>"
const minutes = ["5 分钟", "15 分钟", "1 小时"]
const empty = (t = "当前筛选下暂无信号") => '<div class="empty">' + ic("pulse", 25) + t + "</div>"
const title = (s, right = "", i = "", color = "currentColor") =>
  '<div class="title"><h2>' + (i ? ic(i, 18, color) : "") + s + "</h2>" + right + "</div>"
const card = (s, h, r = "", i = "", c) => '<section class="card">' + title(s, r, i, c) + h + "</section>"
const row = (a, b = "", c = "", action = "") =>
  '<div class="item" ' +
  (action ? 'data-do="' + action + '" tabindex="0" role="button"' : "") +
  ">" +
  a +
  '<div class="grow">' +
  b +
  "</div>" +
  c +
  "</div>"
const table = (cols, rows) =>
  '<div class="overflow"><table><thead><tr>' +
  cols.map((c) => "<th>" + c + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows.join("") +
  "</tbody></table></div>" +
  (!rows.length ? empty() : "")
const tr = (cols, a = "") =>
  "<tr " +
  (a ? 'data-do="' + a + '" tabindex="0"' : "") +
  ">" +
  cols.map((c) => "<td>" + c + "</td>").join("") +
  "</tr>"
const stats = (list) =>
  '<div class="stats">' +
  list
    .map(
      ([n, v, i], j) =>
        '<div class="stat card">' +
        tile(i, j) +
        "<div><small>" +
        n +
        "</small><strong>" +
        v +
        "</strong></div></div>",
    )
    .join("") +
  "</div>"
const label = (a, b) => "<b>" + a + "</b><small>" + b + "</small>"
const link = (t, a) => btn(t, a, "link")
function notify(t) {
  clearTimeout(timer)
  $("status").innerHTML = '<div class="notice">' + esc(t) + "</div>"
  timer = setTimeout(() => ($("status").innerHTML = ""), 2900)
}
const deskNav = ["雷达首页", "实时信号", "重点追踪", "信号源管理", "系统设置"]

const encode = encodeURIComponent
const networks = ["all", "solana", "bsc", "ethereum", "xlayer"]
const windows = [5, 15, 60]
const time = (value) => (value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—")
function money(item) {
  const stale = item.status === "stale" && item.cap != null
  const amount = item.cap == null ? "市值未知" : "$" + item.cap.toLocaleString("en-US")
  return '<span class="capValue" title="行情更新于 ' + time(item.updated) + '">' + amount + "</span>" +
    (stale ? '<small class="oldQuote">上次市值 · ' + time(item.updated).split(" ").at(-1) + "</small>" : "") +
    (item.notice ? '<span class="tag dispute" title="'+esc(item.notice)+'">数据存在分歧</span>' : "")
}
const key = (item) => item.chain + ":" + item.ca
const network = (name) => chains[networks.indexOf(name) - 1] || "未知链"
const entry = typeof document === "undefined" ? "cat" : entrySkin()
const admin = '<a href="/admin?skin=' + entry + '">管理后台</a>'
const app = typeof document === "undefined" ? null : $("app")
let botUrl, intent, cooldown, challenge, localProduction
let recent = [],
  groupQuery = "",
  groupFilter = 0,
  choosing = false
let membershipData, cashier, clockTimer
let timer, demo, me, prefs, draft, detail, board, bind, invite, lease
let sources = [],
  watches = [],
  requests = [],
  devices = []
let page = 0,
  tab = 0,
  chain,
  period,
  source = "all",
  query = "",
  token = ""
let generation = 0,
  pending = false,
  writing = false

async function api(path, method = "GET", body = {}) {
  const response = await fetch("/api/v2" + path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(10000),
    ...(method === "GET"
      ? {}
      : {
          headers: { "Content-Type": "application/json", "X-Radar": "v2", "Idempotency-Key":crypto.randomUUID() },
          body: JSON.stringify(body),
        }),
  })
  const data = response.status === 204 ? {} : await response.json()
  if (!response.ok) {
    const retry = response.headers.get("Retry-After")
    throw Object.assign(new Error(data.error || "请求失败"), {
      status: response.status,
      code: data.code,
      seconds: Number(retry) || Math.ceil((Date.parse(retry) - Date.now()) / 1000) || 60,
    })
  }
  return data
}

function reset() {
  generation++
  pending = false
  clearTimeout(lease)
  clearInterval(cooldown)
  cooldown = undefined
  intent = challenge = undefined
  choosing = false
  recent = []
  groupQuery = ""
  groupFilter = 0
  chain = period = undefined
  membershipData = undefined
  cashier = undefined
  clearTimeout(clockTimer)
  me = prefs = draft = detail = board = bind = invite = undefined
  sources = watches = requests = devices = []
  page = tab = 0
  source = "all"
  query = token = ""
  applySkin("auto", entry)
  $("status").textContent = app.textContent = ""
}

function telegram(url, caption) {
  if (!/^https:\/\/t\.me\/[a-z0-9_]+(?:\?[^\s]*)?$/i.test(url)) return ""
  return `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${caption} ↗</a>`
}

function login(message = "") {
  reset()
  app.innerHTML = `<div class="entry card">
    <div class="poster"><div class="brand">${logo} Meme 雷达</div>
    <h1>一个账号，<br>同步你的群聊信号。</h1>
    <p>从 Telegram 到工作台，再到浏览器侧栏。</p>
    ${entry === "cat" ? '<img src="/assets/cat.webp" width="1400" height="1120" alt="">' : ""}
    <div>设备独立授权，随时可撤销</div></div>
    <div class="stack access">
      <div class="between"><h2>登录 Meme 雷达</h2>${ib(document.body.classList.contains("dark") ? "sun" : "moon","appearance","切换主题")}</div>
      ${localProduction && !botUrl ? '<p role="status">本机 V2 已启动，Telegram 收信暂未开启。接通专用机器人后，即可获取绑定码并登录。</p>' : '<p>在机器人私聊中发送 /start，选择「绑定工作台」。输入 8 位绑定码，5 分钟内有效，仅可使用一次。</p>'}
      <form id="pin" ${localProduction && !botUrl ? "hidden" : 'class="stack"'}>
        <div class="digits">${'<span aria-hidden="true"></span>'.repeat(8)}
          <input id="digits" aria-label="8 位工作台绑定码" inputmode="numeric" autocomplete="off" required pattern="[0-9]{8}">
        </div>
        <div id="pinError" role="alert">${esc(message)}</div>
        <button id="confirm" class="btn primary" disabled>确认绑定</button>
      </form>
      ${telegram(botUrl,"前往 Telegram 获取绑定码")}
      ${demo ? "<small>隔离演示 · 选择账号</small>" + ["陆遥","陈安","许夏"].map((name,i)=>btn(name,"login:u"+(i+1))).join("") :
      localProduction ? "" : '<a href="/api/v2/auth/telegram/start">使用 Telegram 登录</a>'}
      <div class="between">${link("重新检查登录状态","retry")}${admin}</div>
    </div></div>`
}

function drawCode() {
  const input = $("digits")
  const digits = input.value.replace(/\D/g, "").slice(0, 8)
  if (digits !== input.value) input.value = digits
  input.parentElement.querySelectorAll("span").forEach((cell,i) => {
    cell.textContent = input.value[i] || ""
    cell.classList.toggle("cursor", i === Math.min(input.selectionStart,7))
  })
  $("confirm").disabled = writing || !!cooldown || input.value.length !== 8
}

async function exchange() {
  if ($("confirm").disabled || writing) return
  generation++
  pending = false
  writing = true
  drawCode()
  const input = $("digits")
  input.readOnly = true
  const error = $("pinError")
  error.textContent = "正在核验…"
  try {
    await api("/auth/code/exchange","POST",{target:"web",code:input.value,deviceName:"浏览器工作台"})
  } catch (failure) {
    if (failure.status === 429) {
      const until = Date.now() + failure.seconds * 1000
      const tick = () => {
        const seconds = Math.ceil((until - Date.now()) / 1000)
        if (seconds > 0) return error.textContent = `尝试过于频繁，请在 ${seconds} 秒后重试`
        clearInterval(cooldown)
        cooldown = undefined
        error.textContent = "可以重新提交"
        drawCode()
      }
      cooldown = setInterval(tick, 1000)
      return tick()
    }
    if (failure.status && failure.status < 500) {
      input.value = ""
      error.textContent = "绑定码无效，请回机器人重新获取工作台绑定码。"
      return
    }
    const session = await api("/me").catch(() => null)
    if (!session) {
      error.textContent = "连接中断，未确认登录。请重新检查登录状态，仍未登录请重新取码。"
      return
    }
  } finally {
    writing = false
    input.readOnly = false
    input.focus()
    drawCode()
  }
  input.value = ""
  app.textContent = "正在同步账号…"
  return sync(true)
}

const active = () => sources.filter((s) => s.allowed && s.enabled)
const valid = () => ["all", "private", "public"].includes(source) || active().some((s) => s.id === source)
const params = () => new URLSearchParams({ window: period, chain, source })
const defaults = () => {
  chain = prefs.prefs.chain
  period = prefs.prefs.window
}

// Only publish a snapshot while the account, access version and view still match.
function serviceError(error) {
  if (!$("syncError")) {
    app.innerHTML =
      '<div id="syncError" class="login card stack"><div class="reception" id="reception" hidden></div><div id="reason"></div>' +
      btn("重试", "retry") +
      btn("返回首页", "page:0") +
      btn("管理信号源", "page:3") +
      btn("退出登录", "logout") +
      "</div>"
  }
  $("reason").textContent = error?.status ? error.message : ""
  if (error?.status && error.status < 500) {
    $("reception").hidden = true
    return
  }
  showReception($("reception"), {state:error?.status ? "unavailable" : "service"})
}

async function sync(force = false) {
  if (!force && (pending || writing)) return
  const ticket = ++generation
  pending = true
  try {
    if (demo === undefined || (localProduction && force)) {
      const config = await api("/config")
      demo = config.demo
      localProduction = config.localProduction === true
      botUrl = config.botUrl
      if (!demo) deskNav[3] = "群聊管理"
    }
    const user = await api("/me")
    if (ticket !== generation) return
    if (user.role !== "user") return login("管理员请进入管理后台")
    if (me && me.id !== user.id) {
      reset()
      return sync(true)
    }
    const first = !me || chain === undefined
    const changed = first || me.accessVersion !== user.accessVersion
    if (changed) {
      app.textContent = "正在更新访问权限…"
      board = detail = undefined
      sources = watches = devices = requests = []
      token = query = ""
    }
    // Use this account's fresh counts immediately. Group names wait for /sources.
    const notice = $("monitoring")
    if (notice && !changed && (user.monitoring?.paused !== me.monitoring?.paused ||
        user.monitoring?.retrying !== me.monitoring?.retrying)) {
      showMonitoring(notice,user.monitoring)
    }
    me = user
    const started = Date.now()
    const data = await Promise.all([
      api("/sources"),
      api("/preferences"),
      api("/watchlists"),
      page === 3 && tab === 2 ? api("/source-requests") : null,
      page === 4 ? api("/devices") : null,
      page === 3 && !tab && intent && !finished(intent)
        ? api("/group-intents/" + encode(intent.intentId)).catch(error => {
            if (error.status === 404) return { ...intent, state: "expired" }
            if (error.status === 503) return { ...intent, reason: "TELEGRAM_UNAVAILABLE" }
            throw error
          })
        : null,
      page === 3 && !tab ? api("/signals?source=private&window=60&chain=all") : null,
      page === 4 && tab===1 ? api("/membership") : null,
      page === 4 && tab === 1 && cashier
        ? api("/orders/" + encode(cashier.id) + "/instructions").catch(error => {
            if (error.status === 401 || error.code === "SESSION_EXPIRED") throw error
            return null
          })
        : null,
    ])
    if (ticket !== generation) return
    if ([data[0],data[6]].some(result => result?.accessVersion != null && result.accessVersion !== user.accessVersion)) {
      app.textContent = "权限已更新，正在重新核验…"
      return
    }
    me.quota = data[0].quota || user.quota
    if (data[5]) intent = data[5]
    recent = data[6]?.events || []
    membershipData = data[7]
    sources = data[0].items
    if (!sources.some(s => s.id === challenge && !s.verified)) challenge = undefined
    const follow = first || !prefs || (prefs.prefs.chain === chain && prefs.prefs.window === period)
    prefs = data[1]
    if (follow) defaults()
    watches = data[2].items
    if (data[3]) requests = data[3].items
    if (data[4]) devices = data[4].items
    if (location.hash === "#alerts") {
      history.replaceState(null,"",location.pathname + location.search)
      return navigate(4,3)
    }
    if (location.hash === "#monitor") {
      history.replaceState(null,"",location.pathname + location.search)
      return act("review")
    }
    const incoming = location.hash.match(/^#token\/xlayer\/(0x[0-9a-fA-F]{40})$/)
    if (incoming) {
      history.replaceState(null,"",location.pathname + location.search)
      page = 0
      chain = "xlayer"
      source = "all"
      query = ""
      token = "xlayer:" + incoming[1].toLowerCase()
    }
    if (!token && first && !active().length) return navigate(3)
    board = detail = undefined
    if (page < 3 && valid()) {
      const search = params()
      if (query) search.set("q", query)
      const path = token
        ? "/tokens/" + token.split(":").map(encode).join("/")
        : query
          ? "/search"
          : page === 0
            ? "/boards"
            : "/signals"
      const result = await api(path + "?" + search)
      if (ticket !== generation) return
      detail = token ? result : undefined
      board = token ? result.discussion : result
      if (board.accessVersion !== user.accessVersion) {
        app.textContent = "权限已更新，正在重新核验…"
        board = detail = undefined
        return
      }
    }
    const verified = await api("/me")
    if (ticket !== generation) return
    if (verified.id !== user.id || verified.accessVersion !== user.accessVersion) {
      app.textContent = "权限已更新，正在重新核验…"
      return
    }
    me = { ...verified, quota:me.quota }
    if (demo !== true || membershipData?.fixed !== true) cashier = undefined
    if (cashier) cashier = readOrder(cashier,data[8],started)
    clearTimeout(lease)
    lease = setTimeout(() => {
      generation++
      pending = false
      serviceError()
      sync(true)
    }, 15000)
    render()
  } catch (error) {
    if (ticket !== generation) return
    if (error.status === 401 || error.code === "SESSION_EXPIRED" || (error.status === 403 && !me)) {
      if (localProduction && (!botUrl || $("pin")?.hidden)) return login()
      if ($("digits")) {
        $("pinError").textContent = "尚未登录，请重新取码"
        return
      }
      return login(me ? "登录已失效，请重新绑定" : "")
    }
    if ($("digits")) return $("pinError").textContent = "连接失败，请重试"
    if (!me) return login("连接失败，请重试")
    clearTimeout(lease)
    serviceError(error)
  } finally {
    if (ticket === generation) pending = false
  }
}

function navigate(next, index = 0) {
  $("status").textContent = ""
  cashier = undefined
  clearTimeout(clockTimer)
  page = next
  tab = index
  query = token = ""
  app.textContent = "正在同步…"
  return sync(true)
}

function select(name, caption, options, value) {
  return (
    '<select aria-label="' +
    caption +
    '" name="' +
    name +
    '">' +
    options
      .map(
        ([id, text]) =>
          '<option value="' + esc(id) + '"' + (id === value ? " selected" : "") + ">" + esc(text) + "</option>",
      )
      .join("") +
    "</select>"
  )
}

function filters() {
  const options = [
    ["all", "全部来源"],
    ["private", "私人群聊"],
    ["public", "公共信号源"],
    ...active().map((s) => [s.id, s.name]),
  ]
  if (!valid()) options.unshift([source, "来源已失效，请重新选择"])
  return (
    '<div class="between"><div class="controls">' +
    select("source", "信号来源", options, source) +
    seg(["全部链", ...chains.map((n, i) => ci(i) + n)], networks.indexOf(chain), "chain") +
    "</div>" +
    seg(minutes, windows.indexOf(period), "period") +
    "</div>" +
    '<form class="controls" id="search"><input aria-label="搜索" name="q" placeholder="搜索代币、CA 或私人群成员" value="' +
    esc(query) +
    '">' +
    '<button class="btn">搜索</button><button class="btn" value="lookup">按 CA 查行情</button></form>' +
    (query ? link("清除搜索", "clear") : "")
  )
}

function coin(item) {
  const action = "detail:" + encode(key(item))
  const avatar = item.icon?.startsWith("https://cdn.dexscreener.com/")
    ? '<img class="tokenPhoto" alt="" width="36" height="36" loading="lazy" referrerpolicy="no-referrer" src="' + esc(item.icon) + '">'
    : ""
  const name = item.name || item.symbol || "未知代币"
  const symbol = item.name && item.symbol && item.name !== item.symbol ? '<span class="ticker">' + esc(item.symbol) + '</span>' : ""
  const ca = esc(item.ca.slice(0,6) + "…" + item.ca.slice(-5))
  return `<div class="tokenCell">${avatar}<div class="tokenText">
    <div class="tokenLine">${btn('<b title="'+esc(name)+'">'+esc(name)+'</b>'+symbol,action,"coin")}
      <span class="chainLabel ${esc(item.chain)}">${network(item.chain)}</span></div>
    <div class="address"><button type="button" data-do="${action}" title="${esc(item.ca)}" aria-label="查看合约 ${esc(item.ca)}">${ca}</button>
      ${ib("copy","copy:"+encode(item.ca),"复制 CA")}</div></div></div>`
}
app?.addEventListener("load",event=>{
  if(event.target.matches?.(".tokenPhoto"))event.target.classList.add("loaded")
},true)
app?.addEventListener("error",event=>{
  if(event.target.matches?.(".tokenPhoto"))event.target.remove()
},true)
const watched = (kind, id) => watches.some((w) => w.kind === kind && w.id === id)
function watch(kind, id) {
  const on = watched(kind, id)
  return btn(on ? "取消关注" : "关注", "watch:" + kind + ":" + encode(id), on ? "link" : "btn", "star")
}

function home() {
  const s = board.stats
  const items = board.items.toSorted((a, b) => b.heat - a.heat)
  const mini = (list, rising) =>
    list
      .slice(0, 5)
      .map((i) => row(coin(i), "", rising ? tag("+" + (100 * i.growth).toFixed(1) + "%") : time(i.firstAt)))
      .join("") || empty()
  return (
    stats([
      ["有效提及", s.mentions, "chat"],
      ["参与账号", s.people, "people"],
      ["活跃代币", s.tokens, "box"],
      ["来源数", s.sources, "source"],
    ]) +
    '<div class="columns">' +
    card(
      "热度榜",
      table(
        ["#", "代币 / CA", "热度 ↓", "提及", "人数", "来源", "市值 · USD", "关注"],
        items.map((i, n) =>
          tr([
            '<span class="rank r' + n + '">' + (n + 1) + "</span>",
            coin(i),
            i.heat,
            i.mentions,
            i.people,
            i.groups,
            money(i),
            watch("token", key(i)),
          ]),
        ),
      ),
      tag(period + " 分钟"),
      "fire",
      "#f3712a",
    ) +
    '<div class="stack">' +
    card(
      "热度飙升",
      mini(
        items.filter((i) => i.growth > 0).sort((a, b) => b.growth - a.growth),
        true,
      ) + (items.some((i) => i.growth == null) ? '<p class="hint">部分代币历史数据不足</p>' : ""),
      "",
      "trend",
      "#247af8",
    ) +
    card("窗口内首次发现", mini(items.toSorted((a, b) => b.firstAt - a.firstAt)), "", "spark", "#ed9a26") +
    "</div></div>"
  )
}

function feed(events) {
  if (!events.length) return empty()
  const rows = events.toSorted((a,b)=>b.at-a.at).map(e=>{
    const privateGroup=e.visibility==="private"
    const actor=privateGroup ? esc(e.actor || "未知成员") : "匿名成员"
    const follow=privateGroup&&e.actorId ? link(watched("private_member",e.actorId)?"取消关注成员":"关注成员","watch:private_member:"+encode(e.actorId)) : ""
    return `<div class="signal">
      ${coin(e)}
      <div class="origin"><div class="tokenLine"><b title="${esc(e.sourceName)}">${esc(e.sourceName)}</b>${tag(privateGroup?"私人群":"公共源")}</div>
      <small>${actor} ${follow}</small></div>
      <time title="${time(e.at)}">${time(e.at).split(" ").at(-1)}</time>
      <div class="valuation">${e.status==="stale" || e.cap==null ? "" : '<small class="nowLabel">当前市值 · USD</small>'}${money(e)}</div>
      ${watch("token",key(e))}
    </div>`
  })
  return '<div class="signal head"><span>代币 / 合约地址</span><span>来源 / 发言人</span><span>提及时间</span><span>当前市值 · USD</span><span>关注</span></div>'+rows.join("")
}

function tracking() {
  const members = board.events.filter(
    (e) => e.visibility === "private" && e.actorId && watched("private_member", e.actorId),
  )
  const counts = new Map()
  members.forEach((e) => {
    if (!counts.has(key(e))) counts.set(key(e), new Set())
    counts.get(key(e)).add(e.actorId)
  })
  const threshold = prefs.prefs.threshold
  const kind = tab === 0 ? "token" : "private_member"
  const list = watches
    .filter((w) => w.kind === kind)
    .map((w) => row(tile(tab ? "people" : "star"), esc(w.name), watch(kind, w.id)))
    .join("")
  return (
    seg(["关注代币", "关注成员", "共同提及"], tab, "tab") +
    (tab === 2
      ? card(
          "至少 " + threshold + " 位已关注成员共同提及",
          feed(members.filter((e) => counts.get(key(e)).size >= threshold)),
        )
      : card("我的关注", list || empty("从实时信号添加关注")) +
        card("相关信号", feed(tab ? members : board.events.filter((e) => watched("token", key(e))))))
  )
}

function dashboard() {
  if (!valid()) return filters() + '<div class="hint">原来源已暂停或失效，请选择其他来源。</div>'
  if (detail) {
    const m = detail.market
    return (
      link("返回列表", "back") +
      card(
        esc(m.name || m.symbol || "未知代币"),
        '<div class="pad stack"><div class="controls"><code>' +
          esc(m.ca) +
          "</code>" + ib("copy","copy:"+encode(m.ca),"复制 CA") + '</div>' +
          '<div class="controls">' +
          network(m.chain) +
          (m.cap == null || m.status === "stale" ? " · " : " · 当前市值 ") +
          money(m) +
          " · " +
          ({ demo: "演示行情", stale: "行情已过期", fresh: "最新行情", unavailable: "行情不可用" }[m.status] ||
            "行情时间") +
          " " +
          time(m.updated) +
          " · 讨论列表刷新于 " +
          time(board.asOf) +

          watch("token", key(m)) +
          "</div>" + (m.notice ? '<small class="dispute">'+esc(m.notice)+'</small>' : "") + "</div>",
      ) +
      card("可见讨论", feed(board.events))
    )
  }
  return (
    filters() +
    "<small>看板刷新于 " +
    time(board.asOf) +
    " · 公共账号按来源分别计数</small>" +
    (!active().length ? btn("前往接入信号源", "page:3") : "") +
    (page === 0 ? home() : page === 1 ? card("实时信号", feed(board.events)) : tracking())
  )
}

function form(id, placeholder, action) {
  return (
    '<form class="controls pad" id="' +
    id +
    '"><input name="' +
    id +
    '" required aria-label="' +
    placeholder +
    '" placeholder="' +
    placeholder +
    '"><button class="btn primary">' +
    action +
    "</button></form>"
  )
}

const guidance = {
  OPEN_BOT: "打开机器人私聊，选择要监控的群。",
  VERIFY: "请本人在群内发送机器人私聊提供的 /verify 命令。",
  PERMISSION_REQUIRED: "群接入范围尚未确认，请联系运营。",
  STALE: "群状态已变化，请重新选群。",
  BOT_UNAVAILABLE: "机器人已离群或普通成员身份不符合要求，请检查身份与隐私模式后重新选择。",
  QUOTA_FULL: "额度已满，请暂停其他群或查看会员权益。",
  VERSION_CONFLICT: "状态已变化，请核对最新状态后重试。",
  SOURCE_UNAVAILABLE: "来源不可用，请重新选群。",
  MEMBER_REQUIRED: "请先加入该群，再验证身份。",
  MEMBER_LEFT: "已离群，请重新加入后验证。",
  MEMBER_EXPIRED: "身份已过期，请重新验证。",
  VERIFY_REQUIRED: "请在群内完成 /verify 验证。",
  VERIFY_FAILED: "未能核验身份，请回机器人重新验证。",
  BOT_LEFT: "机器人已离群，请重新邀请。",
  INVITE_FORBIDDEN: "没有邀请权限，请联系有权限的群成员邀请机器人。",
  TELEGRAM_UNAVAILABLE: "Telegram 暂时不可用，请稍后重试。",
}
function explain(reason) {
  return guidance[String(reason).toUpperCase()] || reason || ""
}

function quotaCard() {
  const q = me.quota
  if (!q) return ""
  return `<section class="card capacity stack pad">
    <div class="between"><b>个人监控额度</b>${tag(esc(me.planName||planTitle(q.plan)))}</div>
    <div><strong>${q.used}</strong> / ${q.limit} 个群</div>
    <progress aria-label="个人监控额度" value="${q.used}" max="${q.limit}"></progress>
    <div class="between">还可添加 ${q.remaining} 个群 ${link("查看权益","vip")}</div>
    ${q.remaining ? "" : "<small>额度已满，暂停监控可释放名额。</small>"}
  </section>`
}

const complete = (item) => item.state === "active"
const finished = (item) => complete(item) || ["failed","expired","cancelled","canceled","rejected"].includes(item.state) || item.expiresAt <= Date.now()

function picker() {
  if (intent) {
    const done = finished(intent)
    const expired = intent.state === "expired" || intent.expiresAt <= Date.now()
    const title = complete(intent) ? "已开启监控" : done ? expired ? "选群请求已过期" : "选群已结束" : "待验证"
    return card(title,`<div class="pad stack">
      ${esc(explain(intent.reason))}
      ${done ? btn("返回群聊","dismiss") : `
        <small>请在 Telegram 私聊选择群并按提示核验本人身份。有效至 ${time(intent.expiresAt)}</small>
        ${intent.nextAction ? esc(explain(intent.nextAction)) : ""}
        ${telegram(intent.botUrl || botUrl,"前往机器人继续") || "<small>未配置机器人链接，请直接打开机器人私聊。</small>"}
        <div class="between">${link("刷新状态","retry")}${link("取消选群","cancel")}</div>`}
    </div>`)
  }
  if (!choosing) return ""
  return card("添加监控群",`<div class="stack pad">
    <small>只选择自己加入且允许接入的群。机器人仅需普通成员身份。没有邀请权限时，请联系有权限的成员邀请后再复用。</small>
    ${btn("复用群内机器人","pick:reuse","btn primary")}
    ${btn("首次邀请机器人","pick:invite")}
    ${link("取消","dismiss")}
  </div>`)
}

function groups() {
  const unique = new Map(sources.filter(s => s.visibility === "private").map(s => [s.chat_id ?? s.chatId ?? s.id,s]))
  const urgency = s => s.pauseReason && !s.enabled ? 2 : s.retry ? 1 : 0
  const list = [...unique.values()].sort((a,b)=>urgency(b)-urgency(a)).filter(s => s.name.toLowerCase().includes(groupQuery.trim().toLowerCase()) &&
    (!groupFilter || !!(s.allowed && s.enabled) === (groupFilter === 1)))
  const events = recent.filter(e => list.some(s => s.id === e.sourceId && s.allowed && s.enabled)).toSorted((a,b)=>b.at-a.at)
  const rows = list.map(s => {
    const id = encode(s.id)
    const on = s.enabled && s.allowed
    const latest = events.find(e => e.sourceId === s.id)
    const unavailable = !s.allowed && s.nextAction === null
    const status = s.retry ? "续验中" : on ? "监控中" : s.allowed ? "已暂停" : unavailable ? "来源暂停" : "待验证"
    const cause = {timeout:"验证超时",rate_limit:"Telegram 限流",network:"网络波动",upstream:"Telegram 暂不可用"}
    const note = s.retry ? cause[s.retry.cause] + " · 自动重试中，验证有效至 " + new Date(s.validUntil).toLocaleTimeString("zh-CN",{hour12:false}) :
      on ? latest ? "最近信号 · " + time(latest.at) : "已验证 · 等待新消息" :
      s.id === challenge ? guidance.VERIFY :
      unavailable ? "请确认机器人仍在群内，或稍后重试。" :
      s.pauseReason === "QUOTA_FULL" ? "额度调整后暂停，请检查剩余名额" :
      s.allowed && s.pauseReason ? "已验证，请重新开启监控" :
      s.allowed ? "暂停期间的消息不补发" :
      s.pauseReason === "MEMBER_REQUIRED" ? "成员验证已失效，请重新验证并开启监控" :
      explain(s.pauseReason || s.reason) || "请验证群成员身份"
    return row(tile("source",2),label(esc(s.name),esc(note)),
      '<div class="controls">' + tag(status,s.retry ? "checking" : on ? "online" : s.pauseReason ? "bad" : "") +
      (s.allowed ? sw(on,"monitor:"+id+":"+Number(!on),esc(s.name)+" 监控") : unavailable ? "" : btn("验证身份","verify:"+id)) +
      (demo && s.verified ? link("模拟离群","leave:"+id) : "") + "</div>")
  }).join("")
  const add = intent || choosing ? "" : btn("添加监控群","add","btn primary","plus")
  const toolbar = `<div class="pad stack">
    <input id="groupQuery" type="text" name="groupQuery" placeholder="搜索群名称" aria-label="搜索群名称" value="${esc(groupQuery)}">
    <div class="between wrap">${seg(["全部","监控中","未监控"],groupFilter,"filter")}${telegram(botUrl,"机器人菜单")}</div>
  </div>`
  return `<div class="groupLayout">
    <div class="stack">${picker()}${card("我的群聊",toolbar + (rows || empty(unique.size ? "没有匹配的群聊" : "暂无群聊，请添加监控群")) +
      '<div class="hint">暂停可释放额度，不影响其他成员。</div>',add)}
      ${card("最近信号 · 1 小时",events.slice(0,5).map(e=>row(tile("pulse"),label(esc(e.symbol || e.ca),esc(e.sourceName)+" · "+time(e.at)),ib("copy","copy:"+encode(e.ca),"复制 CA"))).join("") || empty("暂无新信号"))}
    </div><aside class="stack">${quotaCard()}${card("接入说明",'<div class="hint">请先在 Telegram 加入目标群。需要审批时，由该群管理员处理。已获采集许可的群可复用普通机器人，按私聊提示验证本人。首次接入需有邀请权限，或请有权限的成员添加机器人。</div>',link("设备管理","devices"))}</aside>
  </div>`
}

function ownerTools(s) {
  const id=encode(s.id)
  const activeInvite=invite?.sourceId===s.id&&invite.expiresAt>Date.now()
  const grant=s.grant
  const members=row(tile("people"),label("群成员接入","仅供已在群内的成员验证身份，接入码有效期 15 分钟。重新生成后旧码失效。"),
    btn("生成群接入码","invite:"+id))
  const distribution=grant
    ? row(tile("world",2),label("公共信号分发 · "+esc(grant.name),(grant.enabled?"已上架":"尚未上架")+" · "+time(grant.expiresAt)+" 到期。撤销分发不影响私人监控。"),
        link("撤销分发","revoke:"+encode(grant.id)))
    : `<details class="distribution"><summary>${tile("world",2)}<span class="grow">${label("公共信号分发","群主另行授权，平台审核上架后，已订阅的会员可查看匿名信号。")}</span>
        <span class="link">申请公共分发 ${ic("down",14)}</span></summary>
        <div class="hint">授权 30 天，可随时撤销。仅提供公开别名、链、CA、时间、行情和匿名统计。请勿在别名中填写私人群名或成员信息。</div>
        ${form("distribute-"+s.id,"独立公开别名","同意匿名分发并提交审核")}</details>`
  return card(esc(s.name),'<div class="ownerTools">'+members+
    (activeInvite?'<div class="hint">仅分享给本群成员，'+time(invite.expiresAt)+' 到期。<code>'+esc(invite.code)+'</code></div>':"")+
    distribution+row(tile("lock",4),label("全群采集","撤销后，本群所有成员的私人监控和公共分发都会停止。只想自己停用，请在上方暂停监控。"),
      btn("撤销全群采集","revoke-all:"+id,"link danger"))+"</div>",tag("群主工具"),"source")
}

function management() {
  const tabs = ["我的群聊", "公共信号源", "旧版接入申请"]
  const bar = '<div class="between">' + seg(tabs, tab, "tab") + "</div>"
  if (tab === 2) {
    const labels = {
      pending_owner: "待群主授权",
      pending_bind: "待群主授权",
      pending: "待审核",
      bound: "待审核",
      pending_review: "待审核",
      approved: "已接入，请验证身份",
      rejected: "已拒绝，可重新申请",
      expired: "已过期，请重新申请",
    }
    return (
      bar +
      card(
        "旧版私人群接入申请",
        '<div class="hint">个人监控请优先用「我的群聊 → 添加监控群」。这里供需单独接入的群使用，不能代办 Telegram 入群。群名仅作备注。请群主将官方机器人作为普通成员加入群聊，在群内提交一次性 /bind 命令（15 分钟内有效，请及时复制）。仅群成员可见，平台审核后仍需验证本人身份。身份限时有效，退群识别可能有延迟。</div>' +
          form("apply", "群名备注", "提交申请"),
      ) +
      (demo
        ? ""
        : card(
            "群主确认",
            '<div class="hint">完成群内绑定后，输入申请人提供的申请编号。确认后允许机器人采集群内代币提及，用于群成员看板和提醒，不授权公共分发。</div>' +
              form("consent", "申请编号", "确认仅群成员可见"),
          )) +
      card(
        "申请记录",
        requests
          .map((r) => {
            const code = r.bindCode || (bind?.id === r.id && bind.bindCode)
            const waiting = r.status === "binding" || r.status === "waiting"
            return row(
              tile("lock"),
              label(esc(r.name), waiting ? "待群主授权" : esc(labels[r.status] || r.status) + (r.status==="rejected" && r.reason ? " · "+esc(r.reason) : "")) +
                (waiting && !demo ? "<small>申请编号 " + esc(r.id) + "</small>" : "") +
                (waiting && code
                  ? "<code>" +
                    "/bind " +
                    esc(code) +
                    "</code>" +
                    ib("copy", "copy:" + encode("/bind " + code), "复制绑定命令")
                  : ""),
              waiting && demo
                ? btn("模拟群主授权", "bind:" + encode(r.id))
                : r.status === "approved"
                  ? link("验证身份", "tab:0")
                  : "",
            )
          })
          .join("") || empty("暂无申请"),
      )
    )
  }
  const pub = tab === 1
  return (
    bar +
    (!pub ? groups() : "") +
    (!pub ? '<details class="card legacy"><summary>已有群接入码</summary><div class="hint">这是旧版验证入口。需要先加入 Telegram 群，验证成功后再开启个人监控。</div>'+form("join","15 分钟内有效的接入码","验证并接入")+"</details>" : "")+
    (!pub ? sources.filter(s=>s.owner&&s.visibility==="private").map(ownerTools).join("") : "")+
    (pub && !me.vip ? '<div class="hint">进阶版和专业版可订阅公共源。' + link("激活会员", "vip") + "</div>" : "") +
    (pub ? card(
      tabs[tab],
      sources
        .filter((s) => s.visibility === (pub ? "public" : "private"))
        .map((s) => {
          const id = encode(s.id)
          const state = s.allowed ? (s.enabled ? "监控中" : "已暂停") : s.reason || "未订阅"
          const action = s.subscribed
            ? btn("取消订阅", "subscription:" + id + ":0")
            : me.vip ? btn("订阅", "subscription:" + id + ":1") : link("激活会员", "vip")
          return row(
            tile("world", 1),
            label(esc(s.name), esc(state)),
            '<div class="controls">' +
              action +
              (s.allowed
                ? "监控" + sw(s.enabled, "monitor:" + id + ":" + Number(!s.enabled), esc(s.name) + " 监控")
                : "") +
              "</div>",
          )
        })
        .join("") || empty("暂无可订阅的公共源"),
    ) : "")
  )
}

function planTitle(id) {
  return {free:"免费版",plus:"进阶版",vip:"专业版"}[id]||"免费版"
}

const orderStates={pending:"待付款",expired:"已关闭",paid:"已付待开通",active:"已发放",review:"待复核",refund_review:"退款待复核",refunded:"已退款"}

// Only these four non-payable labels have a QR. Rows are 21 bits, leftmost bit first.
// python-qrcode: version=1, ERROR_CORRECT_Q, mask_pattern=0, border=0, optimize=0.
const demoQR = {
  "DEMO-BSC-A":[
    0x1fde7f,0x105a41,0x17515d,0x175c5d,0x17505d,0x104641,0x1fd57f,
    0x001500,0x0d675f,0x153861,0x07cb1b,0x0da254,0x16d063,0x001297,
    0x1fd1dd,0x104994,0x175aff,0x17486a,0x175d25,0x105c5b,0x1fc171,
  ],
  "DEMO-BSC-B":[
    0x1fd97f,0x105441,0x175c5d,0x17505d,0x175b5d,0x104f41,0x1fd57f,
    0x001800,0x0d665f,0x072661,0x1f6a1b,0x0c3864,0x124453,0x0013a7,
    0x1fd1fd,0x104d94,0x175bff,0x17406a,0x175125,0x10545b,0x1fcd71,
  ],
  "DEMO-SOLANA-A":[
    0x1fd27f,0x105341,0x17535d,0x17585d,0x175a5d,0x104741,0x1fd57f,
    0x001e00,0x0d6f5f,0x042b51,0x07eedb,0x0d0204,0x0fee03,0x001707,
    0x1fdbec,0x104487,0x17504f,0x174ab2,0x175275,0x105bb3,0x1fc251,
  ],
  "DEMO-SOLANA-B":[
    0x1fd77f,0x105f41,0x17585d,0x17505d,0x17505d,0x104b41,0x1fd57f,
    0x001600,0x0d655f,0x080951,0x01c5db,0x02b404,0x1fff03,0x001807,
    0x1fd4ec,0x1045c7,0x17564f,0x174eb2,0x175675,0x1057b3,0x1fc651,
  ],
}

function addressBlock(order) {
  const address = order.address
  if (typeof address !== "string" || !Object.hasOwn(demoQR,address) ||
      !address.startsWith("DEMO-" + order.network.toUpperCase() + "-")) return ""
  const path = demoQR[address].map((bits,y) => bits.toString(2).padStart(21,"0").split("")
    .map((bit,x) => bit === "1" ? "M"+x+" "+y+"h1v1h-1z" : "").join("")).join("")
  return `<div class="cashierTarget">
    <svg class="cashierQR" viewBox="-4 -4 29 29" width="145" height="145" shape-rendering="crispEdges"
      role="img" aria-label="模拟代号二维码，不可支付">
      <rect x="-4" y="-4" width="29" height="29" fill="white"/><path fill="black" d="${path}"/>
    </svg>
    <div><small>模拟收款代号 · 不可支付</small>
      <code id="cashierAddress">${address}</code>
      ${btn("复制代号","copyAddress:"+address,"btn","copy")}
    </div></div>`
}

export function validLookup(chain, tx) {
  if (!tx) return true
  if (chain === "bsc") return /^0x[0-9a-f]{64}$/i.test(tx)
  return chain === "solana" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(tx)
}

function openCashier(id) {
  cashier = {id}
  render()
  $("cashier").focus({preventScroll:true})
  $("cashier").scrollIntoView({block:"start"})
}

export function readOrder(previous,info,started) {
  if (info?.id !== previous.id) return {id:previous.id,error:true,expiresAt:previous.expiresAt}
  // Charge the entire request and render delay against the server's remaining window.
  const expiresAt = Math.min(previous.expiresAt ?? Infinity, started + (info.deadline - info.now))
  return {...info,expiresAt}
}

function tickCashier() {
  clearTimeout(clockTimer)
  const clock = $("cashierClock")
  if (!clock || !cashier) return
  const left = cashier.expiresAt - Date.now()
  if (left <= 0) return render()
  const seconds = Math.ceil(left/1000)
  clock.textContent = [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":")
  clockTimer = setTimeout(tickCashier,left%1000 || 1000)
}

function awaitingReview(order) {
  return (order.pendingReview || order.located) && ["pending","expired","review"].includes(order.status)
}

function cashierLabel(order) {
  if (order.networkBlocked) return "暂停收款"
  if (awaitingReview(order)) return "待核对"
  if (order.status === "expired") return "已过期"
  if (order.status === "pending" && order.submitted) return "尚未定位"
  return orderStates[order.status] || "待更新"
}

function cashierView(order) {
  const header = `<div class="title"><h2 id="cashierTitle">${ic("lock")}模拟收银台</h2>
    <div class="row">${btn("刷新","refreshOrder","link","reset")}${ib("x","closeCashier","关闭收银台")}</div></div>`
  const start = `<section class="card cashier" id="cashier" tabindex="-1" aria-labelledby="cashierTitle">${header}`
  if (!order.status) return start + '<p role="status" class="hint">' +
    (order.error ? "订单信息暂不可用，请刷新重试。" : "正在读取订单…") + "</p></section>"
  const status = order.status
  const review = order.networkBlocked || awaitingReview(order)
  const pending = status === "pending" && !review
  const lookup = pending || status === "expired"
  const target = pending && !order.submitted ? addressBlock(order) : ""
  const notices = {
    active:"会员权益已发放，可在权益记录中查看。",
    paid:"已确认模拟到账，等待开通会员，请勿重复支付。",
    refund_review:"退款待核对，请等待复核结果。",
    refunded:"该订单已退款。",
    review:"订单待核对，请勿重复支付。",
    expired:"订单已过期，收款代号已隐藏。仍可查询原订单。",
    pending:target ? "" : "收款代号暂不可用，请刷新订单。",
  }
  const note = order.networkBlocked ? "该网络的链上凭据需要重新核实，已暂停收款和开通。请勿重复支付。" : review
    ? (order.discrepancy ? "已发现转账，存在" + esc(order.discrepancy) + "情况，" :
       order.submitted && order.located ? "已发现转账，" : "") + "归属待核对，请勿重复支付"
    : order.submitted && lookup
      ? "已提交查询，尚未定位到匹配的模拟转账。可核对交易标识后复查，请勿重复支付。"
      : notices[status] ?? "订单状态待更新，请刷新。"
  const hint = order.network === "bsc" ? "0x 开头的模拟交易哈希" : "模拟 Solana 交易签名"
  return start + `<div class="cashierBody">
    <div class="cashierDetails">
      <div class="between wrap"><small>${target ? "应到账金额" : "订单金额"} · ${planTitle(order.plan)}</small>
        <span id="cashierStatus" role="status">${tag(cashierLabel(order),status==="active"?"online":status==="expired"&&!review?"bad":"")}</span></div>
      <div class="cashierAmount">${esc(order.display)}</div>
      <dl>
        <dt>受益账号</dt><dd>${esc(order.beneficiary)}</dd>
        <dt>网络与资产</dt><dd>${ci(networks.indexOf(order.network)-1)} ${network(order.network)} · ${esc(order.assetLabel)}</dd>
        <dt>有效期至</dt><dd>${time(order.deadline)}${pending ? ' <span id="cashierClock" role="timer" aria-label="剩余时间"></span>' : ""}</dd>
        <dt>订单号</dt><dd>${esc(order.id)}</dd>
      </dl>
    </div>
    ${target || `<p class="cashierNote" role="status">${ic(status === "active" ? "check" : "log",20)}${note}</p>`}
  </div>
  ${review ? `<form id="cashierLookup">
    <small>仅查询核对进度，无需再提交交易标识。</small>
    <button class="btn">${ic("search",16)}重新查询</button>
  </form>` : lookup ? `<form id="cashierLookup" autocomplete="off">
    <label for="cashierTx">模拟交易标识 <small>选填 · 仅用于定位，留空只查状态</small></label>
    <input id="cashierTx" name="tx" placeholder="${hint}" autocapitalize="off" spellcheck="false" aria-describedby="cashierHelp">
    <button class="btn primary">${ic("search",16)}${target ? "我已付款，查询到账" : "重新查询"}</button>
    <small id="cashierHelp">仅限本地演示，请勿转账或填写真实交易信息。提交查询不代表到账。</small>
  </form>` : ""}
  </section>`
}

export function memberCenter(data,q,demo,selection) {
  if(!data)return empty("正在读取会员信息…")
  const channels={web:"官网（历史）",telegram:"Telegram（历史）",transfer:"链上转账"}
  const fixed=demo===true && data.fixed===true
  const order=selection?.status==="pending" && (selection.now>=selection.deadline || selection.expiresAt<=Date.now())
    ? {...selection,status:"expired"} : selection
  const active=data.active
  const plans=data.plans.map(plan=>{
    const now=active.plan===plan.plan
    const free=plan.plan==="free"
    const offers=fixed ? plan.offers.filter(o=>data.networks.includes(o.network)) : plan.offers
    return `<section class="card tier ${now?"currentTier":""}">
      <div class="between"><h2>${esc(plan.name)}</h2>${now?tag("当前方案"):tag(plan.limit+" 个群")}</div>
      <div class="rate"><strong>${free?"免费":esc(plan.monthly)}</strong>${free?"":"<span>"+esc(plan.currency)+" / 月</span>"}</div>
      <small>${free?"长期可用":"每期 1 个自然月 · 到期不自动扣款"}</small>
      <p>同时监控 <b>${plan.limit}</b> 个私人群</p>
      <p>${free?"多链看板、实时信号与提醒":"可主动订阅已获授权的公共源"}</p>
      ${offers.length?'<div class="monthlyOrders">'+offers.map(o=>btn(ci(networks.indexOf(o.network)-1)+" "+network(o.network)+" 模拟建单","order:"+plan.plan+":"+esc(o.network))).join("")+"</div>":""}
    </section>`
  }).join("")
  const expiry=active.until?"有效至 "+time(active.until):"私人群按当前开启数量计算"
  const next=active.next?" · 到期切换至"+planTitle(active.next.plan)+"，有效至 "+time(active.next.until):""
  const rows=data.orders.map(o=>{
    const description=label(planTitle(o.plan)+" · "+(o.network?network(o.network)+" ":"")+channels[o.channel],time(o.created)+" · "+esc(o.id))
    if(!fixed || o.fixed!==true)return row(tile("key"),description,label(esc(o.display),orderStates[o.status]))
    const selected=order?.id===o.id
    const state=selected && order.status ? cashierLabel(order) : o.status==="pending" ? "查看订单" : cashierLabel(o)
    const amount=label(esc(o.display),state)
    return `<button class="item cashierOrder" data-do="cashier:${encode(o.id)}" aria-expanded="${selected}">
      ${tile("key")}<span class="grow">${description}</span><span class="end">${amount}</span>${ic("arrow",15)}</button>`
  }).join("")
  const availability = !fixed ? "暂未开放收款" : !data.networks.length ? "暂无可用网络" :
    (data.networks.length===1 ? "仅开放此网络 · " : "请选择订单网络 · ")+"模拟演示，不可支付"
  const entries=data.history.map(entry=>row(tile("people"),label(planTitle(entry.result.plan),time(entry.at)),
    label(({extend:"开通或顺延",reset:"重设期限",revoke:"撤销",refund:"退款调整"})[entry.kind],
    entry.result.next?"下期 "+planTitle(entry.result.next.plan):entry.result.until?"至 "+time(entry.result.until):"已回到免费额度"))).join("")
  return `<section class="card pad memberSummary"><div><b>${planTitle(active.plan)}</b><small>${expiry+next}</small></div>
    <div><b>${q.used} / ${q.limit} 个私人群</b><small>还可添加 ${q.remaining} 个群</small></div></section>
    ${fixed && order ? cashierView(order) : ""}
    <div class="tiers">${plans}</div>
    <section class="card monthlyInfo">
      <div class="monthlyNetworks"><b>USDT 链上转账</b>
        ${data.networks.map(n=>'<span>'+ci(networks.indexOf(n)-1)+network(n)+'</span>').join("")}
        <small>${availability}</small>
      </div>
      <small>续费从当前到期时间顺延一个自然月，按 UTC 计算。下月没有对应日期时，到期日取当月最后一天。</small>
    </section>`+
    card("会员码兑换",'<div class="hint">已有会员码可直接兑换权益，私人群仍需验证本人身份'+
      (demo?" · 仅供隔离演示":"")+"</div>"+form("redeem","个人兑换码","兑换会员"))+
    '<div class="memberLog">'+card("我的订单",rows||empty("暂无订单"))+
      card("权益记录",entries||empty("暂无权益变更"))+"</div>"
}

function settings() {
  const tabs = ["我的账号", "会员中心", "设备管理", "弹窗设置", "看板偏好"]
  const bar = seg(tabs, tab, "tab")
  const membership = esc(me.planName||planTitle(me.quota?.plan))
  if (!tab)
    return (
      bar +
      card(
        "我的账号",
        row(tile("people"), label(esc(me.name), membership), btn("退出登录", "logout")) +
          row(
            tile("key"),
            label("会员权益", me.vip ? "到期时间 " + time(me.expiresAt) : "激活后可订阅公共信号源"),
            link("会员中心", "vip"),
          ),
      )
    )
  if (tab === 1) return bar + memberCenter(membershipData,me.quota,demo,cashier)
  if (tab === 2)
    return (
      bar +
      card(
        "已登录设备",
        devices
          .map((d) =>
            row(
              tile("screen"),
              label(
                (d.kind === "web" ? "工作台" : d.kind === "extension" ? "Chrome 扩展" : esc(d.kind)) +
                  (d.current ? " · 当前设备" : ""),
                (d.deviceName ? esc(d.deviceName) + " · " : "") + "最后活动 " + time(d.lastSeen),
              ),
              btn("退出设备", "remove:" + encode(d.id)),
            ),
          )
          .join("") || empty("暂无设备"),
        link("退出全部设备", "all"),
      )
    )
  const p = (draft || prefs).prefs
  const choice = (name, text, options) => row("", text, select(name, text, options, p[name]))
  const amount = (name, text) =>
    row(
      "",
      text,
      '<input aria-label="' +
        text +
        '" name="' +
        name +
        '" type="number" min="' +
        (name === "threshold" ? 2 : 1) +
        '" max="' +
        { threshold: 50, max: 5, seconds: 60 }[name] +
        '" required value="' +
        esc(p[name]) +
        '">',
    )
  return (
    bar +
    card(
      tabs[tab],
      '<form id="preferences">' +
        (tab === 3
          ? '<radar-alerts>正在加载弹窗设置…</radar-alerts>'
          : choice(
              "chain",
              "默认链",
              networks.map((id, i) => [id, ["全部链", ...chains][i]]),
            ) +
            choice(
              "window",
              "默认窗口",
              windows.map((id, i) => [id, minutes[i]]),
            ) +
            choice("theme", "界面皮肤", Object.entries(skinNames)) +
            amount("threshold", "共同提及人数")) +
        (draft && draft.version !== prefs.version
          ? '<div class="hint">偏好已在其他设备修改，请重新读取后再编辑。</div>'
          : "") +
        '<div class="controls pad"><button class="btn primary">保存设置</button><button type="button" class="btn" data-do="reload">重新读取</button></div></form>',
    )
  )
}

// Keep live updates from destroying keyboard focus or unsent form values.
function update(id, html) {
  const node = $(id)
  if (node.previous === html) return
  const focus = document.activeElement
  const current = node.contains(focus) ? focus : null
  const inputs = [...node.querySelectorAll("input")].map((input) => [input.name, input.value])
  const expanded = [...node.querySelectorAll("details[open]")].map(el=>el.querySelector("form")?.id).filter(Boolean)
  node.innerHTML = html
  node.previous = html
  for (const el of node.querySelectorAll("details")) {
    if(expanded.includes(el.querySelector("form")?.id))el.open=true
  }
  for (const input of node.querySelectorAll("input")) {
    const old = inputs.find(([name]) => name === input.name)
    if (old && input.type === "text" && input.id !== "groupQuery") input.value = old[1]
  }
  if (!current) return
  if (current.id === "cashier") return $("cashier")?.focus({preventScroll:true})
  const next = [...node.querySelectorAll("button,input,select")].find((el) =>
    current.name ? el.name === current.name : current.dataset.do && el.dataset.do === current.dataset.do,
  )
  next?.focus({ preventScroll: true })
  if (next?.type === "text") next.setSelectionRange(current.selectionStart, current.selectionEnd)
}

function render() {
  const dark = applySkin(prefs.prefs.theme, entry)
  if (!$("view"))
    app.innerHTML =
      '<div class="navtop" id="header"></div><div class="shell"><nav id="nav"></nav><main><div class="top" id="top"></div><div class="reception" id="reception" hidden></div><div id="monitoring" class="monitoring" hidden><div role="status"><strong></strong><small></small></div><button data-do="review">查看群聊 →</button></div><div class="stack" id="view"></div></main></div>'
  update(
    "header",
    '<div class="brand">' +
      '<button class="icon menu" data-do="menu" aria-label="工作台导航">' + ic("menu") + "</button>" +
      logo +
      '<span class="wordmark">Meme 雷达</span>' +
      tag("V2.1.1") +
      '</div><div class="controls">' +
      skinPicker(prefs.prefs.theme, entry) +
      ib(dark ? "sun" : "moon", "theme", "切换主题") +
      ib("reset", "retry", "立即同步") +
      "</div>",
  )
  update(
    "nav",
    "<label>我的工作台</label>" +
      deskNav
        .map(
          (name, i) =>
            (i === 3 ? "<hr><label>管理</label>" : "") +
            btn(
              ic(["grid", "pulse", "star", "source", "gear"][i], 18) + name,
              "page:" + i,
              page === i ? "sel" : "",
            ),
        )
        .join("") +
      '<div class="grow"></div>' +
      btn(tile("source", 2) + "监控来源 · " + active().length, "page:3", "") +
      btn(
        '<span class="face">' +
          esc(me.name[0]) +
          '</span><div class="grow">' +
          label(esc(me.name), esc(me.planName||planTitle(me.quota?.plan))) +
          "</div>",
        "page:4",
        "user",
      ),
  )
  update(
    "top",
    "<h1>" +
      deskNav[page] +
      '</h1><div class="controls">' +
      (demo ? tag("隔离演示 · 模拟数据") : "") +
      (!me.market ? tag("行情不可用", "bad") : "") +
      "</div>",
  )
  showReception($("reception"), me.reception ?? (me.bot === false ? {state:"paused"} : undefined))
  showMonitoring($("monitoring"),me.monitoring,sources)
  $("monitoring").querySelector("button").hidden = page === 3 && !tab && !groupQuery && !groupFilter
  update("view", page === 4 ? settings() : page === 3 ? management() : dashboard())
  if (cashier) tickCashier()
  const editor=app.querySelector("radar-alerts")
  if(editor)import("./preview.js").then(()=>{
    if(!editor.isConnected)return
    const settings=draft||prefs
    editor.load(settings.prefs, settings.version, changes=>{
      draft??=structuredClone(prefs)
      draft.prefs=changes
    })
  }).catch(()=>{
    editor.textContent="弹窗设置未能加载，请检查工作台与服务版本。"
  })
}

async function mutate(path, method = "POST", body = {}) {
  if (writing) return
  writing = true
  const ticket = ++generation
  pending = false
  try {
    if (me && (await api("/me")).id !== me.id) return
    if (ticket !== generation) return
    const started = Date.now()
    const result = await api(path, method, body)
    if (ticket !== generation) return
    if (path === "/orders" && demo === true && membershipData?.fixed === true && result.fixed === true)
      return openCashier(result.id)
    if (cashier && path === "/orders/" + encode(cashier.id) + "/lookup") {
      cashier = readOrder(cashier,result,started)
      $("cashierLookup")?.reset()
      render()
      return notify(body.tx ? "已提交查询，交易标识仅用于定位" : "已查询订单状态")
    }
    if (path === "/group-intents") {
      choosing = false
      intent = result
    }
    if (path.startsWith("/group-intents/")) intent = result.state === "active" ? result : undefined
    if(path.startsWith("/invites/"))invite=result.code?result:undefined
    if(path==="/invites/join")app.querySelector("#join")?.reset()
    if (path === "/source-requests") bind = result
    if (path === "/demo/bind") bind = undefined
    if (path === "/preferences") {
      draft = undefined
      prefs = undefined
    }
    if (path === "/auth/logout" || devices.some((d) => d.current && path === "/devices/" + encode(d.id)))
      return login("已退出登录")
    if (path === "/auth/demo") reset()
    const field = app.querySelector(
      path.startsWith("/bindings/") ? "#consent input" : "#apply input, #redeem input",
    )
    if (field) field.value = ""
    if (path.endsWith("/verify")) {
      if (result.state === "pending_challenge" || result.pending_challenge) {
        challenge = decodeURIComponent(path.split("/")[2])
        return notify(guidance.VERIFY)
      }
      challenge = undefined
      return notify(result.verified ? "身份已验证，请按需开启监控" : guidance.VERIFY_FAILED)
    }
    if (path !== "/auth/demo") notify(path === "/demo/bind" ? "群主已授权，等待后台审核" : "操作成功")
  } catch (error) {
    if (error.status === 401 || error.code === "SESSION_EXPIRED") return login("登录已失效，请重新绑定")
    if (error.code === "QUOTA_FULL") choosing = false
    notify(error.status === 429 ? `请在 ${error.seconds} 秒后重试` : guidance[error.code] || error.message)
  } finally {
    writing = false
    if (me || path === "/auth/demo") await sync(true)
  }
}

function act(action) {
  const [name, arg, extra] = action.split(":")
  const id = decodeURIComponent(arg || "")
  if (name === "review") {
    groupQuery = ""
    groupFilter = 0
    return navigate(3)
  }
  if (name === "devices") return navigate(4,2)
  if (name === "filter") {
    groupFilter = Number(id)
    return render()
  }
  if (name === "dismiss") {
    choosing = false
    intent = undefined
    return render()
  }
  if (name === "cancel") return mutate("/group-intents/"+encode(intent.intentId),"DELETE")
  if (name === "pick" || name === "add") {
    if (me.quota?.remaining === 0) {
      groupFilter = 1
      groupQuery = ""
      render()
      return notify(guidance.QUOTA_FULL)
    }
    if (name === "pick") return mutate("/group-intents","POST",{mode:id})
    choosing = true
    return render()
  }
  if(name==="invite")return mutate("/invites/"+arg)
  if (name==="revoke" || name==="revoke-all"){
    if(confirm(name==="revoke"?"停止本群所有公共订阅，私人采集不受影响。确认撤销？":"停止本群私人采集及公共分发，影响全部使用者。确认撤销？"))return mutate("/grants/"+arg+"/revoke")
    return
  }
  if (name === "appearance") {
    const dark = applySkin(document.body.classList.contains("dark") ? "light" : "dark", entry)
    app.querySelector('[data-do="appearance"]').innerHTML = ic(dark ? "sun" : "moon")
    return
  }
  if (name === "menu") return $("nav").classList.toggle("open")
  if (name === "retry") return sync(true)
  if (name === "login") return mutate("/auth/demo", "POST", { userId: id })
  if (name === "logout") return mutate("/auth/logout")
  if (name === "page") return navigate(Number(id))
  if (name === "order") return mutate("/orders","POST",{plan:id,channel:"transfer",network:extra})
  if (name === "cashier") {
    openCashier(id)
    return sync(true)
  }
  if (name === "refreshOrder") return sync(true).then(() => {
    if (cashier?.status && $("cashier")) notify("订单状态已刷新")
  })
  if (name === "closeCashier") {
    clearTimeout(clockTimer)
    cashier = undefined
    return render()
  }
  if (name === "vip") return navigate(4, 1)
  if (name === "tab") return navigate(page, Number(id))
  if (name === "copyAddress") {
    const code = $("cashierAddress")
    if (!cashier || code?.textContent !== id || cashier.address !== id) return
    if (awaitingReview(cashier) || cashier.expiresAt <= Date.now()) return render()
    const selectCode = () => {
      if (!code.isConnected) return
      window.getSelection().selectAllChildren(code)
      notify("已选中模拟代号，请手动复制")
    }
    if (!navigator.clipboard?.writeText) return selectCode()
    return navigator.clipboard.writeText(id).then(()=>notify("已复制模拟代号"),selectCode)
  }
  if (name === "copy") {
    const fallback=()=>{
      const box=document.createElement("dialog")
      box.className="manualCopy"
      box.innerHTML='<h2>请手动复制</h2><p>浏览器未允许自动复制，已选中完整内容。</p><input readonly aria-label="完整内容"><button type="button" class="btn">关闭</button>'
      box.querySelector("button").onclick=()=>box.close()
      app.append(box)
      box.onclose=()=>box.remove()
      box.querySelector("input").value=id
      box.showModal()
      box.querySelector("input").select()
    }
    if(!navigator.clipboard?.writeText)return fallback()
    return navigator.clipboard.writeText(id).then(()=>notify(id.startsWith("/bind ")?"已复制绑定命令":"已复制完整 CA"),fallback)
  }
  if (name === "verify") return mutate("/sources/" + arg + "/verify")
  if (name === "monitor") {
    const item = sources.find(s => s.id === id)
    if (extra === "1" && item.visibility === "private" && me.quota?.remaining === 0) return notify(guidance.QUOTA_FULL)
    return mutate("/sources/" + arg + "/monitor","PUT",{enabled:extra === "1",version:item.version})
  }
  if (name === "subscription")
    return mutate("/sources/" + arg + "/" + name, "PUT", { enabled: extra === "1" })
  if (name === "bind") return mutate("/demo/bind", "POST", { requestId: id })
  if (name === "leave") return mutate("/demo/leave", "POST", { sourceId: id })
  if (name === "remove") {
    const device = devices.find(d => d.id === id)
    if (confirm("确认退出" + (device.current ? "当前工作台" : device.deviceName || "该设备") + "？其他设备不受影响。"))
      return mutate("/devices/" + arg, "DELETE")
    return
  }
  if (name === "all") return revokeAll()
  if (name === "watch")
    return mutate("/watchlists/" + arg + "/" + extra, watched(arg, decodeURIComponent(extra)) ? "DELETE" : "PUT")
  if (name === "theme") {
    return saveSkin(document.body.classList.contains("dark") ? "light" : "dark")
  }
  if (name === "reload") {
    draft = undefined
    $("view").previous = undefined
    return sync(true)
  }
  if (name === "detail") token = id
  if (name === "back") token = ""
  if (name === "chain") chain = networks[id]
  if (name === "period") period = windows[id]
  if (name === "clear") query = ""
  app.textContent = "正在同步…"
  return sync(true)
}

async function revokeAll() {
  if (!confirm("确认退出所有设备，包括当前工作台？")) return
  for (const device of devices.filter((d) => !d.current)) await api("/devices/" + encode(device.id), "DELETE")
  return mutate("/auth/logout")
}

function saveSkin(theme) {
  if (writing || !prefs || theme === prefs.prefs.theme) return
  if (draft) return notify("请先保存设置或重新读取")
  return mutate("/preferences", "PATCH", {version: prefs.version, prefs: {theme}})
}

if (app) {
  applySkin("auto", entry)
  listenForSkin(saveSkin)
  document.addEventListener("selectionchange", () => {
    if (document.activeElement.id === "digits") drawCode()
  })
  app.addEventListener("click", (event) => {
    if (event.target.closest('a[href="/api/v2/auth/telegram/start"]')) rememberLoginSkin(entry)
    const button = event.target.closest("[data-do]")
    if (!button) return
    event.preventDefault()
    if (!writing)
      Promise.resolve()
        .then(() => act(button.dataset.do))
        .catch((error) => notify(error.message))
  })
  app.addEventListener("input", (event) => {
    const field = event.target
    if (field.id === "digits") return drawCode()
    if (field.id === "groupQuery") {
      groupQuery = field.value
      return render()
    }
    if (field.form?.id !== "preferences" || field.closest("radar-alerts")) return
    draft ??= structuredClone(prefs)
    draft.prefs[field.name] = ["window", "threshold", "seconds", "max"].includes(field.name)
      ? Number(field.value)
      : field.value
  })
  app.addEventListener("change", (event) => {
    if (event.target.name !== "source") return
    source = event.target.value
    navigate(page, tab)
  })
  app.addEventListener("submit", (event) => {
    event.preventDefault()
    const data = new FormData(event.target)
    const value = String(data.get(event.target.id) || "").trim()
    if(event.target.id.startsWith("distribute-"))return mutate("/distribution/"+encode(event.target.id.slice(11)),"POST",{name:value,policy:"anonymous-v1"})
    switch (event.target.id) {
      case "pin": return exchange()
      case "cashierLookup": {
        if (!cashier) return
        const tx = awaitingReview(cashier) ? "" : data.get("tx").trim()
        if (!validLookup(cashier.network,tx))
          return notify(cashier.network === "bsc" ? "请填写 0x 加 64 位十六进制模拟哈希" : "请填写 64 至 88 位 Base58 模拟签名")
        return mutate("/orders/" + encode(cashier.id) + "/lookup","POST",{tx})
      }
      case "search":
        const valueToFind = data.get("q").trim()
        if (event.submitter?.value === "lookup") {
          if (chain === "all") return notify("请先选择具体链")
          const pattern = chain === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[a-fA-F0-9]{40}$/
          if (!pattern.test(valueToFind)) return notify("请输入该链的完整 CA")
          token = chain + ":" + valueToFind
        }
        if (event.submitter?.value !== "lookup") query = valueToFind
        app.textContent = "正在搜索…"
        return sync(true)
      case "join":
        return mutate("/invites/join","POST",{code:value})
      case "apply":
        return mutate("/source-requests", "POST", { name: value })
      case "consent":
        if (!/^[a-f0-9-]{36}$/i.test(value)) return notify("请输入完整申请编号")
        return mutate("/bindings/" + encode(value) + "/confirm")
      case "redeem":
        return mutate("/membership/redeem", "POST", { code: value })
      case "preferences":
        return mutate("/preferences", "PATCH", draft || prefs)
    }
  })
  window.addEventListener("hashchange", () => {
    if (me && (["#monitor","#alerts"].includes(location.hash) || location.hash.startsWith("#token/xlayer/"))) sync()
  })
  function resumeDesk() {
    if (!document.hidden && !writing && !$("digits")) sync(true)
  }
  document.addEventListener("visibilitychange", resumeDesk)
  window.addEventListener("online", resumeDesk)
  window.addEventListener("pageshow", event => {
    if (event.persisted) resumeDesk()
  })
  setInterval(() => {
    if (me) sync()
  }, 1800)
  sync()
}
