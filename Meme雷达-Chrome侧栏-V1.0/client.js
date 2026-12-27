import { canonical } from "./target.js"
export const local = "http://127.0.0.1:3766"
export const percent = (n) => (n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(2) + "%")
export const growth = (n) =>
  n == null ? "—" : n > 0 && n < 0.01 ? "<1%" : (n > 0 ? "+" : "") + Math.round(n * 100) + "%"
export function money(value) {
  if (value == null) return "—"
  const n = Number(value)
  if (n > 0 && n < 1e-8) return "$" + n.toExponential(3)
  return (
    "$" +
    n.toLocaleString("en-US", { maximumSignificantDigits: 4, notation: n >= 10000 ? "compact" : "standard" })
  )
}
export function fullPage(t, width) {
  const ca = canonical(t.chain, t.ca)
  if (ca) return local + "/radar?" + new URLSearchParams({ chain: t.chain, window: width, token: ca })
}
const routes = { ethereum: "eth", solana: "sol", bsc: "bsc" }
export function gmgn(t) {
  const ca = canonical(t.chain, t.ca)
  if (ca) return "https://gmgn.ai/" + routes[t.chain] + "/token/" + ca
}
export function debot(t) {
  const ca = canonical(t.chain, t.ca)
  if (ca) return "https://debot.ai/token/" + routes[t.chain] + "/" + ca
}
export function queryFor(view, t, chain, width, caps) {
  const panel = caps?.panelV2 === true ? "&panel=2" : ""
  if (view === "activity") return "view=activity" + panel
  if (view === "boards") {
    if (!panel && chain === "ethereum") return
    return new URLSearchParams({ view, chain, window: width }) + panel
  }
  if (!t || (!panel && t.chain === "ethereum")) return
  const ca = canonical(t.chain, t.ca)
  if (ca)
    return (
      new URLSearchParams({ view: "token", chain: t.chain, ca, window: width }) +
      panel +
      (panel && caps.tokenDetail === true ? "&detail=1" : "")
    )
}
export function poolQuery(target, caps) {
  if (target.chain === "ethereum" && !caps?.panelV2) return
  return (
    "resolve?" +
    new URLSearchParams({ chain: target.chain, pair: target.id }) +
    (target.chain === "ethereum" ? "&panel=2" : "")
  )
}
export async function request(path, signal) {
  const r = await fetch(local + "/sidepanel/" + path, {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  })
  if (r.status === 404 && !path.startsWith("resolve?")) return { version: 0 }
  if (r.status === 400) return { rejected: true, error: "服务不支持当前参数" }
  const data = await r.json()
  if (!r.ok && !path.startsWith("resolve?")) return { session: data.session, error: data.error ?? "同步中断" }
  if (r.status === 404) return { error: data.error, permanent: true }
  if (!r.ok) throw Error(data.error || "本机服务异常")
  return data
}

export function snapshotState(last, result) {
  const previous = result.session && result.session !== last?.session ? null : last
  if (result.error) return { state: "offline", snapshot: previous ?? null }
  if (result.version !== 1) return { state: "upgrade", snapshot: null }
  if (!result.connected) return { state: "disconnected", snapshot: null }
  if (result.phase !== "接收中") return { state: "interrupted", snapshot: previous ?? null }
  return { state: "online", snapshot: result }
}

const errors = {
  400: "链或地址无效",
  403: "本机服务未授权此扩展",
  415: "请升级本机行情服务",
  429: "本机查询限流",
  503: "行情服务不可用",
}

export async function lookup(target, signal, send = fetch) {
  const chain = target.chain
  const ca = canonical(chain, target.ca)
  if (!ca) return { error: errors[400], terminal: true }
  const options = {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  }
  const probe = await send(local + "/market/status", options)
  if (!probe.ok) return failure(probe)
  const caps = await probe.json()
  if (caps.version !== 1 || caps.enabled !== true) return { legacy: true }
  signal?.throwIfAborted()
  const response = await send(local + "/market/lookup", {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chain, ca }),
  })
  if (!response.ok) return failure(response)
  const data = await response.json()
  const matches = (value) => value?.chain === chain && canonical(chain, value.ca) === ca
  if (
    data.version !== 1 ||
    !matches(data) ||
    (data.quote && (data.quote.chain !== chain || (data.quote.ca != null && !matches(data.quote))))
  )
    return { error: "行情身份不符" }
  return {
    ...data,
    detail: caps.tokenDetail ? (matches(data.detail) ? data.detail : null) : undefined,
  }
}

function failure(response) {
  if (response.status === 404) return { legacy: true }
  return {
    error: errors[response.status] || "行情请求失败",
    limited: response.status === 429,
    terminal: [400, 403, 415].includes(response.status),
    retryAfterMs: Number(response.headers.get("Retry-After")) * 1000 || 5000,
  }
}
