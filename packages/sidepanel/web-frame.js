import { mountCards } from "./web-cards.js"

const root = document.getElementById("cards")
window.addEventListener("message", function bind(event) {
  if (event.source !== parent || parent === window || event.data?.type !== "toast-bind") return
  if (!["https://debot.ai", "https://gmgn.ai", "https://dexscreener.com","https://web3.okx.com"].includes(event.origin)) return
  window.removeEventListener("message", bind)
  const port = chrome.runtime.connect({ name: "toast-frame" })
  port.postMessage({ key: event.data.key })
  const cards = mountCards(root, (chain, ca) => {
    if (navigator.userActivation.isActive) port.postMessage({ type: "open", chain, ca })
  }, confirm)
  let sequence = 0
  let applied = 0
  let timer
  const pending = new Map()
  const since = new Map()

  function confirm(events) {
    const items = []
    for (const event of events) {
      if (pending.get(event.eventId) !== event.revision) continue
      items.push([event.eventId, event.revision])
      pending.delete(event.eventId)
      since.delete(event.eventId)
    }
    if (items.length) port.postMessage({ type: "delivered", items })
    if (!pending.size) {
      clearInterval(timer)
      timer = undefined
    }
  }

  // Only count time after the parent has exposed the card through its clip.
  function check() {
    if (document.hidden || !applied || applied !== sequence) {
      since.clear()
      return
    }
    const now = performance.now()
    const visible = cards.visibleEvents()
    const ids = new Set(visible.map(event => event.eventId))
    for (const id of since.keys()) if (!ids.has(id)) since.delete(id)
    confirm(visible.filter(event => {
      if (!pending.has(event.eventId)) return false
      if (!since.has(event.eventId)) since.set(event.eventId, now)
      return now - since.get(event.eventId) >= 650
    }))
  }

  function bounds(event) {
    port.postMessage({ type: "bounds", sequence: ++sequence, rects: event.detail.map((r) => [r.x, r.y, r.width, r.height]) })
  }
  window.addEventListener("toast-bounds", bounds)
  port.onMessage.addListener((batch) => {
    if (batch.type === "applied") {
      if (batch.sequence === sequence) applied = sequence
      return
    }
    if (batch.waiting) {
      const waiting = new Set(batch.waiting)
      for (const id of pending.keys()) {
        if (waiting.has(id)) continue
        pending.delete(id)
        since.delete(id)
      }
      for (const event of batch.events) {
        if (waiting.has(event.eventId)) pending.set(event.eventId, event.revision)
      }
      if (!pending.size) confirm([])
    }
    cards.update(batch)
    if (pending.size && !timer) timer = setInterval(check, 100)
  })
  port.onDisconnect.addListener(() => {
    window.removeEventListener("toast-bounds", bounds)
    clearInterval(timer)
    cards.destroy()
  })
})
