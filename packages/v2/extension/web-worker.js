export function okxPage(url) {
  return /^https:\/\/web3\.okx\.com\/(?:zh-hans\/)?(?:token\/x-layer|dex-swap)\/?(?:[?#].*)?$/.test(url)
}

const sites = new Map([
  ["https://debot.ai", "debot"],
  ["https://gmgn.ai", "gmgn"],
  ["https://dexscreener.com", "dex"],
])

export function hostSite(sender, id) {
  if (
    sender.id !== id ||
    sender.frameId !== 0 ||
    !sender.documentId ||
    !sender.tab ||
    sender.documentLifecycle !== "active" ||
    !sender.url?.startsWith(sender.origin + "/")
  )
    return
  if (sender.origin==="https://web3.okx.com" && okxPage(sender.url))return "okx"
  return sites.get(sender.origin)
}

export function matchesFrame(host, child, id, windowId = host.tab.windowId) {
  const origin = "chrome-extension://" + id
  return (
    child.id === id &&
    child.frameId > 0 &&
    !!child.documentId &&
    child.documentLifecycle === "active" &&
    child.origin === origin &&
    child.url === origin + "/web-frame.html" &&
    child.tab?.id === host.tab.id &&
    child.tab.windowId === windowId
  )
}

export function canConfigure(sender, id) {
  return sender.id === id && !sender.tab && sender.url === "chrome-extension://" + id + "/side.html"
}

export function frameBatch(batch, site, context) {
  if (!batch.prefs.docking) return batch
  return {
    ...batch,
    context: {
      site,
      scheme: context?.scheme ?? null,
      chain: context?.chain ?? null,
      anchor: context?.anchor ?? null,
      avoid: context?.avoid ?? [],
      bottom: context?.bottom ?? false,
    },
  }
}

export function freshEvents(seen, batch, now, lifetime = 8000) {
  if (batch.reset) {
    seen.clear()
    return []
  }
  return batch.events.filter((event) => {
    const revision = seen.get(event.eventId)
    if (revision === 0 && (event.operation === "retract" || now - event.receivedAtMs > lifetime)) return false
    if (
      revision === undefined &&
      (event.revision > 1 || event.operation === "retract" || now - event.receivedAtMs > lifetime)
    )
      return false
    if (revision >= event.revision) return false
    seen.set(event.eventId, event.revision)
    if (seen.size > 2048) seen.delete(seen.keys().next().value)
    return true
  })
}

const recoveryMs = 30000

// Keep only undelivered first mentions. A quote can replace one, never create one.
export function deliveryQueue() {
  const waiting = new Map()
  function prune(now) {
    for (const [id, event] of waiting)
      if (now - event.receivedAtMs > recoveryMs) waiting.delete(id)
  }
  return {
    clear: () => waiting.clear(),
    add(events, now, types) {
      // A filtered event has no visible frame to acknowledge it. It must
      // not survive a tab change or hold the delivery cursor open.
      const muted = event => types && !event.eligible?.some(kind => types.includes(kind))
      if (types) for (const [id, event] of waiting) if (muted(event)) waiting.delete(id)
      for (const event of events) {
        if (event.operation === "retract" || muted(event)) waiting.delete(event.eventId)
        else if (event.revision === 1 || waiting.has(event.eventId) || event.recovered) waiting.set(event.eventId, event)
      }
      prune(now)
      while (waiting.size > 500) waiting.delete(waiting.keys().next().value)
    },
    enrich(quotes = []) {
      for (const patch of quotes) {
        const event = waiting.get(patch.eventId)
        if (event?.revision === patch.revision) waiting.set(patch.eventId, { ...event, quote: patch.quote })
      }
    },
    read(now) {
      prune(now)
      return Array.from(waiting.values())
    },
    ack(events) {
      for (const event of events) waiting.delete(event.eventId)
    },
  }
}

export function subscription(allowed, send, now = Date.now, checkpoint) {
  const seen = new Map()
  for (const [id] of checkpoint?.confirmed ?? []) seen.set(id, Number.MAX_SAFE_INTEGER)
  for (const id of checkpoint?.pending ?? []) seen.set(id, 0)
  const controller = new AbortController()
  const signal = controller.signal
  let position = checkpoint?.position ?? { session: null, cursor: null }
  let pending = false
  let next = 0
  let failures = 0
  let deadline = 0
  function reset(remove) {
    position = { session: null, cursor: null }
    seen.clear()
    deadline = 0
    remove()
  }
  return {
    stop: () => controller.abort(),
    async tick(render, remove, hide = remove) {
      if (signal.aborted || pending) return
      if (deadline && now() >= deadline) reset(remove)
      if (now() < next) return
      pending = true
      const start = now()
      const baseline = position.session === null
      try {
        const batch = await send("/alerts/pull", position, signal)
        if (signal.aborted) return
        failures = 0
        const last = now()
        if (deadline && last >= deadline) return reset(remove)
        deadline = 0
        if (!batch.prefs.enabled || !allowed(batch.prefs)) {
          next = start + 5000
          return reset(remove)
        }
        const reset = baseline || batch.reset || batch.session !== position.session || batch.accessVersion !== position.accessVersion
        const previous = position
        position = { session: batch.session, cursor: batch.cursor, accessVersion: batch.accessVersion }
        next = start + (batch.hasMore ? 0 : 950)
        const events = freshEvents(seen, { ...batch, reset }, last, recoveryMs)
        render({ ...batch, previous, position, reset, events: events.map(event =>
          checkpoint?.pending.includes(event.eventId) ? { ...event, recovered:true } : event) })
        checkpoint = undefined
      } catch (error) {
        if (signal.aborted) return
        next = now() + Math.max(error.delay || 0, [1000, 2000, 5000, 10000][Math.min(failures++, 3)])
        const transient = !error.status || error.status >= 500 || [408,429].includes(error.status)
        if (!transient || baseline) return reset(remove)
        // Keep the cursor and unconfirmed queue private until the server revalidates scope.
        deadline ||= start + recoveryMs
        if (now() >= deadline) return reset(remove)
        next = Math.min(next, deadline)
        hide()
      } finally {
        pending = false
      }
    },
  }
}
