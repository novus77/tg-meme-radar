import { local } from "./client.js"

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

async function request(path, body, signal) {
  const response = await fetch(local + path, {
    method: body !== undefined ? "POST" : "GET",
    headers: body !== undefined ? { "Content-Type": "application/json" } : { "X-Radar-Toast": "1" },
    body: JSON.stringify(body),
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const retry = response.headers.get("Retry-After")
    throw Object.assign(Error(data?.error || "请检查本机服务版本与网页弹窗开关"), {
      status: response.status,
      delay: Number(retry) * 1000 || Date.parse(retry) - Date.now() || 0,
    })
  }
  return response.json()
}

function pull(position, signal) {
  return request("/alerts/pull", position, signal)
}

// Chrome omits Origin on extension GET. After that first rejection use the
// authenticated read-only POST, never an event pull to probe disabled sites.
let readBody
export async function preferences(settings, signal = new AbortController().signal) {
  const result = await request("/alerts/preferences", settings ?? readBody, signal).catch((error) => {
    if (settings || readBody === null || error.status !== 403) throw error
    readBody = null
    return request("/alerts/preferences", null, signal)
  })
  return preferenceReply(result)
}

export function preferenceReply(result) {
  const settings = { version: result.version, prefs: result.prefs }
  return result.dockingV1 === true ? { ...settings, dockingV1: true } : settings
}

export function frameBatch(batch, site, context) {
  if (!batch.prefs.docking) return batch
  return {
    ...batch,
    context: {
      site,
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
        else if (event.revision === 1 || waiting.has(event.eventId)) waiting.set(event.eventId, event)
      }
      prune(now)
      while (waiting.size > 500) waiting.delete(waiting.keys().next().value)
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

export function subscription(allowed) {
  const seen = new Map()
  const controller = new AbortController()
  const signal = controller.signal
  let position = { session: null, cursor: null }
  let pending = false
  let next = 0
  let failures = 0
  return {
    stop: () => controller.abort(),
    async tick(render, remove) {
      if (pending || signal.aborted || Date.now() < next) return
      pending = true
      const start = Date.now()
      const baseline = position.session === null
      try {
        if (baseline) {
          const settings = await preferences(undefined, signal)
          if (!settings.prefs.enabled || !allowed(settings.prefs)) {
            next = start + 5000
            return remove()
          }
        }
        const batch = await pull(position, signal)
        if (signal.aborted) return
        failures = 0
        const last = Date.now()
        if (!batch.prefs.enabled || !allowed(batch.prefs)) {
          position = { session: null, cursor: null }
          next = start + 5000
          return remove()
        }
        const reset = baseline || batch.reset || batch.session !== position.session
        position = { session: batch.session, cursor: batch.cursor }
        next = start + (batch.hasMore ? 0 : 950)
        render({ ...batch, reset, events: freshEvents(seen, { ...batch, reset }, last, recoveryMs) })
      } catch (error) {
        if (signal.aborted) return
        next = Date.now() + Math.max(error.delay || 0, [1000, 2000, 5000, 10000][Math.min(failures++, 3)])
        if ([400, 401, 403, 404].includes(error.status)) {
          position = { session: null, cursor: null }
          seen.clear()
          remove()
        }
      } finally {
        pending = false
      }
    },
  }
}
