import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import type { ToastBatch, ToastEvent, ToastProfile, ToastSettings } from "./web-toast-types"

const profile: ToastProfile = { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" }
const legacy: ToastProfile = { ...profile, mode: "fixed", background: "native" }
const profileSchema = z.strictObject({
  mode: z.enum(["follow", "fixed"]),
  side: z.enum(["left", "right", "auto"]),
  width: z.enum(["compact", "match"]),
  gap: z.literal([4, 8, 12]),
  background: z.enum(["panel", "token", "native"]),
})

const initial: ToastSettings = {
  version: 0,
  prefs: {
    enabled: false,
    sites: ["debot"],
    types: ["normal", "person", "joint"],
    size: "standard",
    position: "tr",
    safe: true,
    newest: "top",
    max: 2,
    docking: { gmgn: profile, debot: profile },
    seconds: 8,
    merge: true,
    sound: false,
  },
}

const unique = (items: string[]) => new Set(items).size === items.length
const settingsSchema = z.strictObject({
  version: z.int().nonnegative(),
  prefs: z.strictObject({
    docking: z.strictObject({ gmgn: profileSchema, debot: profileSchema }).optional(),
    enabled: z.boolean(),
    sites: z.array(z.enum(["debot", "gmgn", "dex", "desk"])).min(1).max(4).refine(unique),
    types: z.array(z.enum(["normal", "person", "joint"])).min(1).max(3).refine(unique),
    size: z.enum(["compact", "standard", "large"]),
    position: z.enum(["tl", "tc", "tr", "bl", "bc", "br"]),
    safe: z.boolean(),
    newest: z.enum(["top", "bottom"]),
    max: z.int().min(1).max(4),
    seconds: z.literal([0, 5, 8, 15]),
    merge: z.boolean(),
    sound: z.boolean(),
  }),
})
const subscription = z.strictObject({
  session: z.string().min(1).max(128).nullable(),
  cursor: z.int().nonnegative().nullable(),
})

function load(path: string): ToastSettings | null {
  if (!existsSync(path)) return initial
  try {
    const saved = settingsSchema.parse(JSON.parse(readFileSync(path, "utf8")))
    saved.prefs.docking ??= { gmgn: legacy, debot: legacy }
    return saved
  } catch {
    return null
  }
}

const preferenceRequest = settingsSchema.extend({ dockingV1: z.literal(true).optional() })

export function createToastApi(folder: string, origin: string, extensionId: string) {
  const monitorUntil = Number(process.env.RADAR_TOAST_MONITOR_UNTIL)
  const path = join(folder, "web-toast-preferences.json")
  const host = new URL(origin).host
  const extension = /^[a-p]{32}$/.test(extensionId) ? "chrome-extension://" + extensionId : undefined
  let settings = load(path)
  let session = crypto.randomUUID()
  let cursor = 0
  const queue: { time: number; event: ToastEvent }[] = []
  const rates = new Map<string, { until: number; count: number }>()
  const enabled = () => settings?.prefs.enabled === true
  const deskEnabled = () => enabled() && !!settings?.prefs.sites.includes("desk")

  function reset() {
    session = crypto.randomUUID()
    cursor = 0
    queue.length = 0
  }

  function prune(now: number) {
    while (queue.length && queue[0].time <= now - 120_000) queue.shift()
  }

  function publish(events: ToastEvent[]) {
    if (!enabled()) return
    const now = Date.now()
    prune(now)
    cursor += events.length
    queue.splice(0, Math.max(0, queue.length + events.length - 500))
    for (const event of events.slice(-500)) queue.push({ time: now, event })
  }

  function pull(input: z.infer<typeof subscription>, lifetime: number): ToastBatch {
    const now = Date.now()
    prune(now)
    const base = cursor - queue.length
    if (input.session !== session || input.cursor === null || input.cursor < base || input.cursor > cursor)
      return { session, cursor, reset: true, hasMore: false, events: [] }

    const events: ToastEvent[] = []
    let next = input.cursor
    while (next < cursor && events.length < 50) {
      const item = queue[next++ - base]
      // Revisions retain the original receipt time even on a card kept open manually.
      const time = item.event.revision > 1 ? item.time : Math.min(item.time, item.event.receivedAtMs)
      if (item.event.operation === "retract" || time >= now - lifetime) events.push(item.event)
    }
    return { session, cursor: next, reset: false, hasMore: next < cursor, events }
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" })
    const send = (body: unknown, status = 200) => Response.json(body, { status, headers })
    const reject = (status: number, error: string) => send({ error }, status)
    if (req.headers.get("host") !== host || url.origin !== origin) return reject(403, "非本机地址")
    const preferences = url.pathname === "/alerts/preferences"
    if (!preferences && url.pathname !== "/alerts/pull") return reject(404, "未知接口")
    if (url.search) return reject(400, "不接受查询参数")
    const from = req.headers.get("origin")
    const desk = preferences && req.method === "GET" && from === null &&
      req.headers.get("sec-fetch-site") === "same-origin" && req.headers.get("x-radar-client") === "desk"
    if (from !== origin && from !== extension && !desk) return reject(403, "未授权来源")
    if (extension && from === extension) headers.set("Access-Control-Allow-Origin", extension)
    const methods = preferences ? ["GET", "POST"] : ["POST"]
    if (req.method === "OPTIONS") {
      const method = req.headers.get("access-control-request-method")
      const requested = req.headers.get("access-control-request-headers")
      if (!method || !methods.includes(method) ||
          (requested && requested.split(",").some(h => !["content-type", "x-radar-toast"].includes(h.trim().toLowerCase()))))
        return reject(403, "预检未通过")
      headers.set("Access-Control-Allow-Methods", methods.join(", "))
      headers.set("Access-Control-Allow-Headers", "Content-Type, X-Radar-Toast")
      return new Response(null, { status: 204, headers })
    }
    if (!methods.includes(req.method)) return reject(405, "请求方法无效")
    const now = Date.now()
    const client = from ?? origin
    const rate = rates.get(client)
    if (!rate || rate.until <= now) rates.set(client, { until: now + 1000, count: 1 })
    if (rate && rate.until > now && ++rate.count > 120) {
      headers.set("Retry-After", "1")
      headers.set("Access-Control-Expose-Headers", "Retry-After")
      return reject(429, "请求过于频繁")
    }
    if (!settings) return reject(503, "无法读取弹窗偏好")
    if (req.method === "GET") return send({ ...settings, dockingV1: true })
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return reject(415, "需要 JSON")
    const body: unknown = await req.json().catch(() => undefined)
    if (!preferences) {
      const input = subscription.safeParse(body)
      if (!input.success) return reject(400, "订阅参数无效")
      const batch = pull(input.data, from === extension ? 30_000 : 8000)
      if (from === extension && Date.now() < monitorUntil * 1000) {
        const fresh = batch.events.filter(e => e.operation === "upsert" && e.revision === 1)
        const sample = [Date.now(), Number(batch.reset), fresh.length, batch.events.length]
        // Temporary local acceptance trace. Never write identifiers or message data.
        try {
          appendFileSync(join(folder, "toast-monitor-" + monitorUntil + ".jsonl"), JSON.stringify(sample) + "\n", { mode: 0o600 })
        } catch {
          // A full disk must not block delivery.
        }
      }
      return send({ ...settings, ...batch })
    }
    // Extension GET may omit Origin. JSON null is an authenticated, read-only POST.
    if (body === null && extension && from === extension) return send({ ...settings, dockingV1: true })
    const input = preferenceRequest.safeParse(body)
    if (!input.success) return reject(400, "弹窗偏好无效")
    if (input.data.version !== settings.version) return reject(409, "偏好已更新，请重新载入")
    // A 1.5 client may serialize only the fields it knows.
    input.data.prefs.docking ??= settings.prefs.docking
    const next = { version: settings.version + 1, prefs: input.data.prefs }
    // Keep version check, atomic replacement and in-memory commit in one synchronous section.
    try {
      mkdirSync(folder, { recursive: true })
      writeFileSync(path + ".tmp", JSON.stringify(next), { mode: 0o600 })
      renameSync(path + ".tmp", path)
    } catch {
      return reject(503, "无法保存弹窗偏好")
    }
    if (next.prefs.enabled !== enabled()) reset()
    settings = next
    return send({ ...settings, dockingV1: true })
  }

  return { enabled, deskEnabled, publish, reset, route }
}
