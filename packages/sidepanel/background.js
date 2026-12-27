import { debot } from "./client.js"
import { canConfigure, deliveryQueue, frameBatch, hostSite, matchesFrame, preferences, subscription } from "./web-worker.js"

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
const id = chrome.runtime.id
const hosts = new Map()
const queue = deliveryQueue()
let stream
let timer
let disconnectTimer
let active
let generation = 0
let latest

function reset() {
  clear()
  latest = undefined
  queue.clear()
}

function allowed(prefs) {
  return !hosts.size || Array.from(hosts.values()).some(host => prefs.sites.includes(host.site))
}

function poll() {
  stream?.tick(batch => {
    if (batch.reset) reset()
    latest = batch
    queue.add(batch.events, Date.now(), batch.prefs.types)
    if (!hosts.size) latest = undefined
    if (active && !batch.prefs.sites.includes(active.site)) clear()
    if (active?.frame) deliver(active, batch.events)
  }, reset)
}

function deliver(owner, changes = []) {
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
  owner.frame.postMessage(frameBatch({ ...batch, waiting: [...owner.pending.keys()], events: [...events, ...updates] }, owner.site, owner.context))
}

function clear() {
  generation++
  if (!active) return
  const previous = active
  active = undefined
  previous.frame?.disconnect()
  if (!previous.closed) previous.host.postMessage({ type: "remove" })
}

chrome.windows.onFocusChanged.addListener(windowId => {
  if (active?.windowId !== windowId) clear()
})
chrome.tabs.onActivated.addListener((info) => {
  if (info.windowId === active?.windowId && info.tabId !== active.host.sender.tab.id) clear()
})

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!canConfigure(sender, id)) return
  const save = message?.type === "toast-save"
  if (!save && message?.type !== "toast-load") return
  if (save && !message.settings) return reply({ error: "缺少设置" })
  preferences(save ? message.settings : undefined).then(
    (result) => {
      if (save) {
        reset()
        stream?.stop()
        if (hosts.size) stream = subscription(allowed)
      }
      reply(result) // Includes dockingV1 only when advertised by the service.
    },
    (error) => reply({ error: error.message }),
  )
  return true
})

chrome.runtime.onConnect.addListener((port) => {
  const sender = port.sender
  if (port.name === "toast-frame") return connectFrame(port)
  const site = hostSite(sender, id)
  if (!site || port.name !== "toast-host") return port.disconnect()
  clearTimeout(disconnectTimer)
  hosts.set(port, { site })
  if (hosts.size === 1) {
    stream ??= subscription(allowed)
    timer = setInterval(poll, 1000)
    poll()
  }
  port.onDisconnect.addListener(() => {
    hosts.delete(port)
    if (active?.host === port) {
      active.closed = true
      clear()
    }
    if (!hosts.size) {
      clearInterval(timer)
      // A navigation can disconnect the last host before its replacement mounts.
      latest = undefined
      disconnectTimer = setTimeout(() => {
        if (hosts.size) return
        stream?.stop()
        stream = undefined
        reset()
      }, 30000)
    } else if (latest && !allowed(latest.prefs)) reset()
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
    const current = await chrome.tabs.get(tab.id).catch(() => null)
    const win = current?.active && await chrome.windows.get(current.windowId).catch(() => null)
    if (!hosts.has(port) || before !== generation) return
    if (!win?.focused) {
      if (active?.host === port) clear()
      return
    }
    if (active?.host === port && active.windowId === current.windowId && message.type !== "lost") {
      if (active.frame || Date.now() - active.created <= 5000) return
      chrome.action.setTitle({ tabId: tab.id, title: "网页提醒无法加载，请打开 Meme 雷达侧栏" })
    }
    clear()
    active = { host: port, site, windowId: current.windowId, pending: new Map(), shown: new Set(), keyId: crypto.randomUUID(), key: crypto.randomUUID(), created: Date.now() }
    port.postMessage({ type: "mount", key: active.key })
  })
})

function connectFrame(port) {
  const owner = active
  if (!owner?.key || !matchesFrame(owner.host.sender, port.sender, id, owner.windowId)) return port.disconnect()
  port.onMessage.addListener((message) => {
    if (active !== owner) return port.disconnect()
    if (owner.frame !== port) {
      if (!owner.key || message.key !== owner.key) return port.disconnect()
      owner.key = undefined
      owner.frame = port
      deliver(owner)
      return
    }
    if (message.type === "delivered") {
      const events = []
      for (const [id, revision] of message.items) {
        const event = owner.pending.get(id)
        if (event?.revision !== revision) continue
        events.push(event)
        owner.pending.delete(id)
      }
      queue.ack(events)
      for (const event of events) owner.shown.add(event.eventId)
      while (owner.shown.size > 2048) owner.shown.delete(owner.shown.values().next().value)
    }
    if (message.type === "bounds") owner.host.postMessage({ ...message, keyId: owner.keyId })
    if (message.type === "open") {
      const url = debot(message)
      if (url) chrome.tabs.create({ url })
    }
  })
  port.onDisconnect.addListener(() => {
    if (active === owner && owner.frame === port) clear()
  })
}
