import { platformLogin, request } from "./api.js"
import { canonical, evmAddress } from "./target.js"
import { canConfigure, deliveryQueue, frameBatch, hostSite, okxPage, matchesFrame, subscription } from "./web-worker.js"

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
const id = chrome.runtime.id
const hosts = new Map()
const queue = deliveryQueue()
let stream
let timer
const cursors = new Map()
const confirmed = new Map()
let active
let generation = 0
let latest
let badge = null

// Monitoring can stop even while Telegram is online and no trading tab is open.
function indicate(state, monitoring) {
  const transport = {
    retrying:"Telegram 正在重试",
    interrupted:"Telegram 收信中断",
    delayed:"Telegram 收信延迟",
    stopped:"Telegram 收信已停止",
    paused:"机器人已暂停",
    service:"无法连接雷达服务",
  }[state]
  const loading = active && !active.frame && Date.now()-active.created>5000
  const warning = transport ?? (monitoring?.paused ? monitoring.paused+" 个群监控中断，请检查群聊管理" :
    monitoring?.retrying ? monitoring.retrying+" 个群正在重试身份验证" :
    loading ? "网页提醒加载较慢，正在等待连接" : undefined)
  if (badge === warning) return
  badge = warning
  const temporary = transport ? ["retrying","delayed","paused"].includes(state) : !monitoring?.paused
  if (warning) chrome.action.setBadgeBackgroundColor({color:temporary ? "#945400" : "#B12D3D"})
  chrome.action.setBadgeText({text:warning ? "!" : ""})
  chrome.action.setTitle({title:warning ? warning + " · 点击查看状态" : "打开 Meme 雷达"})
}

function hide() {
  clear()
  latest = undefined
}

function reset() {
  hide()
  queue.clear()
  receipts.clear()
  cursors.clear()
  confirmed.clear()
  chrome.storage.session.remove("resume")
}

function allowed(prefs) {
  return !hosts.size || Array.from(hosts.values()).some(host => prefs.sites.includes(host.site))
}

// Re-read unconfirmed events from the server after worker eviction. Never cache CA or group text.
function checkpoint() {
  if (!latest || !account) return
  const waiting = queue.read(Date.now())
  const pending = new Set(waiting.map(event => event.eventId))
  for (const id of cursors.keys()) if (!pending.has(id)) cursors.delete(id)
  for (const [id, at] of confirmed) if (Date.now() - at > 30000) confirmed.delete(id)
  const position = cursors.values().next().value ?? latest.position
  chrome.storage.session.set({resume:{key:account.key, position, confirmed:[...confirmed], pending:[...pending]}})
}

function poll() {
  if (latest && Date.now() - latest.checked > 15000) hide()
  stream?.tick(batch => {
    if (batch.reset) reset()
    const resumed = !latest
    latest = { ...batch, checked: Date.now() }
    queue.add(batch.events, Date.now(), batch.prefs.types)
    queue.enrich(batch.quotes)
    if (batch.deliveryId && batch.events.length)
      receipts.set(batch.deliveryId, new Set(batch.events.map(event => event.eventId)))
    const waiting = new Set(queue.read(Date.now()).map(event => event.eventId))
    for (const [key, ids] of receipts) {
      for (const id of ids)
        if (!waiting.has(id) && !active?.shown.has(id)) ids.delete(id)
      if (!ids.size) receipts.delete(key)
    }
    for (const id of waiting) if (!cursors.has(id)) cursors.set(id, batch.previous)
    checkpoint()
    if (active && !batch.prefs.sites.includes(active.site)) clear()
    if (active?.frame) deliver(active, batch.events, batch.quotes)
    if (!active && (resumed || (waiting.size && !retryProbe))) probeForeground()
  }, reset, hide)
}

function deliver(owner, changes = [], quotes = []) {
  const waiting = queue.read(Date.now())
  const current = new Set(waiting.map(event => event.eventId))
  for (const id of owner.pending.keys()) {
    if (!current.has(id)) owner.pending.delete(id)
  }
  const events = waiting.filter(event => owner.pending.get(event.eventId)?.revision !== event.revision)
  for (const event of events) owner.pending.set(event.eventId, event)
  const updates = changes.filter(event => event.operation === "retract" || owner.shown.has(event.eventId))
  const batch = { session: latest.session, prefs: latest.prefs, reset: false, catchUp: true }
  owner.layout = { ...batch, events: [] }
  owner.frame.postMessage(frameBatch({ ...batch, quotes, waiting: [...owner.pending.keys()], events: [...events, ...updates] }, owner.site, owner.context))
  if (updates.length) acknowledge(updates)
}

function clear() {
  generation++
  if (!active) return
  const previous = active
  active = undefined
  previous.frame?.disconnect()
  if (!previous.closed) previous.host.postMessage({ type: "remove" })
}

// Visibility and Chrome's active-window state can settle in either order on restore.
let retryProbe
function probeForeground(attempt = 0) {
  clearTimeout(retryProbe)
  retryProbe = undefined
  if (!latest || !hosts.size || active?.frame) return
  for (const [port, host] of hosts) {
    if (latest.prefs.sites.includes(host.site)) port.postMessage({ type: "probe" })
  }
  const delay = [150, 500, 1200][attempt]
  if (delay) retryProbe = setTimeout(() => probeForeground(attempt + 1), delay)
}

async function foreground(port) {
  const tab = await chrome.tabs.get(port.sender.tab.id).catch(() => null)
  if (!tab?.active || (hosts.get(port)?.site==="okx" && !okxPage(tab.url))) return
  const win = await chrome.windows.get(tab.windowId).catch(() => null)
  if (win?.focused && win.state !== "minimized") return win
}

chrome.windows.onBoundsChanged.addListener(win => {
  if (win.state === "minimized") {
    if (active?.windowId === win.id) clear()
    return
  }
  if (!active && win.focused) probeForeground()
})
chrome.windows.onFocusChanged.addListener(windowId => {
  if (active?.windowId !== windowId) clear()
  if (windowId !== chrome.windows.WINDOW_ID_NONE) probeForeground()
})
chrome.tabs.onUpdated.addListener((tabId,change)=>{
  if(active?.site==="okx"&&active.host.sender.tab.id===tabId&&change.url&&!okxPage(change.url))clear()
})
chrome.tabs.onActivated.addListener((info) => {
  if (!active || (info.windowId === active.windowId && info.tabId !== active.host.sender.tab.id)) clear()
  if (!active) probeForeground()
})

let account
const initialized = chrome.storage.session.get(["account","resume"]).then(data => {
  account = data.account
  restart(account && data.resume?.key === account.key ? data.resume : undefined)
})
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "radar-sync") initialized.then(poll)
})
const receipts = new Map()

function restart(resume) {
  indicate()
  stream?.stop()
  if (!resume) reset()
  clearInterval(timer)
  stream = undefined
  if (!account) {
    chrome.alarms.clear("radar-sync")
    return
  }
  for (const [id, at] of resume?.confirmed ?? []) confirmed.set(id, at)
  stream = subscription(() => true, send, Date.now, resume)
  chrome.alarms.create("radar-sync", {periodInMinutes:1})
  timer = setInterval(poll, 1000)
  poll()
}

async function replace(value) {
  account = value
  restart()
  chrome.runtime.sendMessage({ type: "invalidate" }).catch(() => {})
  await chrome.storage.session.set({ account: value ?? null })
}

async function send(path, body, signal) {
  const current = account
  if (!current) throw Error("请登录")
  const data = await request(path, current.token, body, signal).catch(async error => {
    if (current === account && [401,403].includes(error.status)) await replace()
    if (path === "/alerts/pull" && current === account && hosts.size && !signal?.aborted && latest && allowed(latest.prefs))
      indicate("service")
    throw error
  })
  if (account !== current) throw Error("会话已变更")
  if (path === "/alerts/pull" && !signal?.aborted)
    indicate(hosts.size && data.prefs.enabled && allowed(data.prefs) ? data.reception : undefined, data.monitoring)
  return data
}

async function handle(message) {
  await initialized
  if (message.type === "config") {
    const config = await request("/config")
    return { localProduction:config.localProduction === true, botUrl: /^https:\/\/t\.me\//.test(config.botUrl) ? config.botUrl : "" }
  }
  if (message.type === "bind") {
    if (account || !/^\d{8}$/.test(message.code)) throw Error("无法绑定")
    const result = await request("/auth/code/exchange", null, {
      target:"extension", code:message.code, deviceName:"Chrome 侧栏",
    })
    if (!result.token || account) throw Error("绑定失败")
    await replace({ token:result.token, key:crypto.randomUUID() })
    return {}
  }
  if (RADAR_DEMO && (message.type === "login" || message.type === "platform")) {
    if (account || (message.type === "login" && !["u1","u2","u3"].includes(message.userId))) throw Error("请先退出")
    const result = message.type === "platform"
      ? await platformLogin(options => chrome.identity.launchWebAuthFlow(options), chrome.identity.getRedirectURL())
      : await request("/auth/demo", null, { userId: message.userId, kind: "extension" })
    if (!result.token || account) throw Error("登录失败")
    await replace({ token: result.token, key: crypto.randomUUID() })
    return {}
  }
  if (!account) return { signedOut: true }
  if (message.key !== account.key) return { key: account.key, changed: true }
  if (message.type === "logout") {
    const current = account
    await replace()
    await request("/auth/logout", current.token, {})
    return { signedOut: true }
  }
  if (message.type === "save") {
    await send("/preferences", message.settings)
    restart()
    return {}
  }
  if (message.type !== "sync") throw Error("未知操作")
  const current = account
  const [me, settings, sources] = await Promise.all([send("/me"), send("/preferences"), send("/sources")])
  if (current !== account || me.role !== "user") throw Error("会话不可用")
  if (sources.accessVersion != null && sources.accessVersion !== me.accessVersion) throw Object.assign(Error("权限更新中"), {status:409})
  const issues = sources.items.filter(s=>s.visibility==="private" && (s.pauseReason || s.retry?.attempts>=2))
  if (message.devices) {
    const devices = await send("/devices")
    return { me,settings,issues,devices:devices.items }
  }
  const items = sources.items.filter(item => item.allowed && item.enabled)
  const source = ["private","public"].includes(message.source) || items.some(item => item.id === message.source)
    ? message.source : "all"
  const query = new URLSearchParams({ source, chain: message.chain || settings.prefs.chain, window: message.minutes || settings.prefs.window })
  const target = message.target
  const pair=target?.pair && ["bsc","solana","ethereum"].includes(target.chain) && /^[a-zA-Z0-9]{32,44}$/.test(target.pair)
  const resolved=pair ? await send("/pairs/"+target.chain+"/"+target.pair).catch(()=>null) : null
  if (current!==account)throw Error("会话已更新")
  const ca = target?.chain === "xlayer" ? evmAddress(target.ca) : target && canonical(target.chain, pair ? resolved?.ca : target.ca)
  const path = ca ? "/tokens/" + target.chain + "/" + ca : message.live ? "/signals" : "/boards"
  const data = await send(path + "?" + query)
  const board = ca ? data.discussion : data
  const verified = await send("/me")
  if (verified.id !== me.id || verified.accessVersion !== me.accessVersion || me.accessVersion !== board.accessVersion) throw Object.assign(Error("权限更新中"), {status:409})
  return { me:verified, settings, issues, items, source, board, market: data.market, unresolved: !!pair&&!ca }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!canConfigure(sender, id)) return
  handle(message).then(reply, error => reply({ error: error.message, status: error.status, retry:error.retry }))
  return true
})

function acknowledge(events) {
  for (const [deliveryId, ids] of receipts) {
    for (const event of events) ids.delete(event.eventId)
    if (ids.size) continue
    receipts.delete(deliveryId)
    send("/alerts/ack", { deliveryId }).catch(() => {})
  }
}

chrome.runtime.onConnect.addListener((port) => {
  const sender = port.sender
  if (port.name === "toast-frame") return connectFrame(port)
  const site = hostSite(sender, id)
  if (!site || port.name !== "toast-host") return port.disconnect()
  hosts.set(port, { site })
  initialized.then(poll)
  port.onDisconnect.addListener(() => {
    hosts.delete(port)
    if (active?.host === port) {
      active.closed = true
      clear()
    }
    if (!latest || !allowed(latest.prefs) || !hosts.size) indicate(undefined,latest?.monitoring)
  })
  port.onMessage.addListener(async (message) => {
    if (message.type === "applied") {
      if (active?.host === port && active.keyId === message.keyId) active.frame?.postMessage(message)
      return
    }
    if (message.type === "context") {
      if (active?.host !== port) return
      active.context = message.context
      // A layout change must not pull, replay events or repeat a reset.
      if (active.frame && active.layout)
        active.frame.postMessage(frameBatch(active.layout, site, active.context))
      return
    }
    if (message.type !== "tick" && message.type !== "lost") return
    if (!message.visible || !latest?.prefs.sites.includes(site)) {
      if (active?.host === port) clear()
      return
    }
    const tab = sender.tab
    const before = generation
    // Port.sender keeps the original window ID when a tab moves to a new window.
    const win = await foreground(port)
    if (!hosts.has(port) || before !== generation) return
    if (!win) {
      if (active?.host === port) clear()
      return
    }
    if (active?.host === port && active.windowId === win.id && message.type !== "lost") {
      // Slow starts must be able to finish. Leave time for a second mount within the 30s queue.
      if (active.frame || Date.now() - active.created <= 12000) return
    }
    clear()
    active = { host: port, site, windowId: win.id, pending: new Map(), shown: new Set(), keyId: crypto.randomUUID(), key: crypto.randomUUID(), created: Date.now() }
    port.postMessage({ type: "mount", key: active.key })
  })
})

function connectFrame(port) {
  const owner = active
  if (!owner?.key || !matchesFrame(owner.host.sender, port.sender, id, owner.windowId)) return port.disconnect()
  port.onMessage.addListener(async (message) => {
    if (active !== owner) return port.disconnect()
    if (owner.frame !== port) {
      if (!owner.key || message.key !== owner.key) return port.disconnect()
      owner.key = undefined
      owner.frame = port
      deliver(owner)
      return
    }
    if (message.type === "delivered") {
      // A delayed frame receipt may arrive during a window switch. Keep it queued on blur.
      const win = await foreground(owner.host)
      if (active !== owner || owner.frame !== port) return
      if (win?.id !== owner.windowId) {
        clear()
        probeForeground()
        return
      }
      const events = []
      for (const [id, revision] of message.items) {
        const event = owner.pending.get(id)
        if (event?.revision !== revision) continue
        events.push(event)
        owner.pending.delete(id)
      }
      queue.ack(events)
      for (const event of events) confirmed.set(event.eventId, event.receivedAtMs)
      checkpoint()
      acknowledge(events)
      for (const event of events) owner.shown.add(event.eventId)
      while (owner.shown.size > 2048) owner.shown.delete(owner.shown.values().next().value)
    }
    if (message.type === "bounds") owner.host.postMessage({ ...message, keyId: owner.keyId })
    if (message.type === "open") {
      const ca = message.chain === "xlayer" ? evmAddress(message.ca) : canonical(message.chain, message.ca)
      const route = { ethereum: "eth", solana: "solana", bsc: "bsc" }[message.chain]
      if (ca && message.chain === "xlayer") chrome.tabs.create({url:RADAR_ORIGIN+"/#token/xlayer/"+ca})
      if (ca && route) chrome.tabs.create({ url: "https://debot.ai/token/" + route + "/" + ca })
    }
  })
  port.onDisconnect.addListener(() => {
    if (active === owner && owner.frame === port) {
      clear()
      probeForeground()
    }
  })
}
