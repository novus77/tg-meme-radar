import { mountCards } from "./web-cards.js"
import { mountSettings } from "./web-settings.js"

async function request(path, body, signal) {
  const response = await fetch("/alerts/" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : { "X-Radar-Client": "desk" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: signal ?? AbortSignal.timeout(5000),
  })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error || "读取提醒失败")
    error.retry = Number(response.headers.get("retry-after")) * 1000
    throw error
  }
  return data
}

export function configure(root) {
  return mountSettings(root, {
    load: () => request("preferences"),
    save: (settings) => request("preferences", settings),
  })
}

// The side panel and background tabs never own the workbench subscription.
let subscription
let active = false
const focused = () => active && document.hasFocus() && !document.hidden

export function observe(value) {
  active = value
  if (!focused()) {
    subscription?.abort()
    subscription = undefined
    return
  }
  if (subscription) return
  subscription = new AbortController()
  const signal = subscription.signal
  const root = document.createElement("div")
  root.id = "discussionAlerts"
  document.body.append(root)
  const cards = mountCards(root, (chain, ca) => {
    const code = { solana: "sol", bsc: "bsc", ethereum: "eth" }[chain]
    if (code)
      window.open(
        "https://debot.ai/token/" + code + "/" + encodeURIComponent(ca),
        "_blank",
        "noopener,noreferrer",
      )
  })
  let timer
  let cursor = null
  let session = null
  const observed = new Set()
  let failures = 0
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer)
      cards.destroy()
      root.remove()
    },
    { once: true },
  )
  async function pull() {
    const result = await request(
      "pull",
      { session, cursor },
      AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    ).catch((error) => ({ error }))
    if (signal.aborted || !focused()) return
    if (result.error) {
      observed.clear()
      cards.update({ reset: true, session, events: [], prefs: { enabled: false } })
      const delay = Math.max(result.error.retry || 0, [1000, 2000, 5000, 10000][Math.min(failures++, 3)])
      timer = setTimeout(pull, delay)
      return
    }
    failures = 0
    session = result.session
    cursor = result.cursor
    if (result.reset || !result.prefs.enabled || !result.prefs.sites.includes("desk")) {
      observed.clear()
      cards.update({ ...result, reset: true, events: [] })
    } else {
      // A revision of a pre-focus signal must not open a new card.
      const events = result.events.filter((event) => {
        if (event.revision !== 1 || event.operation !== "upsert") return observed.has(event.eventId)
        observed.add(event.eventId)
        if (observed.size > 2048) observed.delete(observed.values().next().value)
        return true
      })
      cards.update({ ...result, events })
    }
    timer = setTimeout(pull, result.hasMore ? 0 : 1000)
  }
  void pull()
}
window.addEventListener("blur", () => observe(false))
window.addEventListener("pagehide", () => observe(false))
document.addEventListener("visibilitychange", () => {
  if (document.hidden) observe(false)
})
