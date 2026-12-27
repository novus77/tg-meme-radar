import { z } from "zod"
import { validSol } from "./market"
import type { Quote } from "./ranking"
import type { Asset, TokenDetail } from "./token-data"

const input = z.strictObject({
  chain: z.enum(["ethereum", "bsc", "solana"]),
  ca: z.string().max(44),
}).refine(a => a.chain === "solana" ? validSol(a.ca) : /^0x[0-9a-fA-F]{40}$/.test(a.ca))
  .transform(a => a.chain === "solana" ? a : { ...a, ca: a.ca.toLowerCase() })

export type Lookup = (asset: Asset, now: number) => {
  state: string
  quote: Quote | null
  detail: TokenDetail | null
  reason?: string | null
} | null

const fields = [
  "chain", "status", "ok", "market", "marketState", "reason", "stale", "checked", "updated",
  "quoteAtMs", "poolChangedAtMs", "aggregate", "name", "symbol", "icon", "price", "cap",
  "quality", "matched", "fdv", "liquidity", "change", "volume", "hour", "buys5m", "sells5m",
  "buys1h", "sells1h", "created", "dex", "quote", "pair", "progress", "curve", "launchProgress",
] satisfies (keyof Quote)[]

export function marketRoute(origin: string, id: string, tokenDetail: boolean, lookup?: Lookup, capabilities: { ethereumLaunchV1?: boolean; launchProgressV1?: boolean } = {}) {
  const extension = /^[a-p]{32}$/.test(id) ? "chrome-extension://" + id : undefined
  return async (req: Request) => {
    const url = new URL(req.url)
    const from = req.headers.get("origin")
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" })
    const send = (body: unknown, status = 200) => Response.json(body, { status, headers })
    if (url.origin !== origin || url.search) return send({ error: "请求地址无效" }, 400)
    if (extension && from === extension) headers.set("Access-Control-Allow-Origin", extension)
    if (url.pathname === "/market/status" && req.method === "GET")
      return send({ version: 1, enabled: !!lookup, tokenDetail, ...(capabilities.ethereumLaunchV1 || capabilities.launchProgressV1 ? { capabilities } : {}) })
    if (url.pathname !== "/market/lookup") return send({ error: "未知接口" }, 404)
    if (req.method !== "POST" && req.method !== "OPTIONS") return send({ error: "需要 POST" }, 405)
    if (from !== origin && from !== extension) return send({ error: "未授权的行情查询来源" }, 403)
    if (req.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "POST")
      headers.set("Access-Control-Allow-Headers", "Content-Type")
      return new Response(null, { status: 204, headers })
    }
    if (!lookup) return send({ error: "独立行情未开启" }, 503)
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return send({ error: "需要 JSON" }, 415)
    const asset = input.safeParse(await req.json().catch(() => null))
    if (!asset.success) return send({ error: "请提供公链和单个有效 CA" }, 400)
    const now = Date.now()
    const result = lookup(asset.data, now)
    if (!result) {
      headers.set("Retry-After", "6")
      return send({ error: "行情查询繁忙", retryAfterMs: 6000 }, 429)
    }
    const q = result.quote
    return send({
      version: 1, ...asset.data,
      state: result.state,
      quote: q ? Object.fromEntries(fields.map(key => [key, q[key]])) : null,
      detail: tokenDetail ? result.detail : null,
      reason: result.reason ?? null,
      asOfMs: now,
      retryAfterMs: 2000,
    })
  }
}
