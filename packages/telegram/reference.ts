import { z } from "zod"
import type { Transport } from "./rpc"

const numeric = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?([eE][+-]?\d+)?$/)])
  .transform(Number)
  .pipe(z.number().nonnegative())
const pool = z.object({
  attributes: z.object({
    address: z.string().min(1),
    reserve_in_usd: numeric,
    base_token_price_usd: numeric,
    market_cap_usd: numeric.nullish().catch(null),
  }),
  relationships: z.object({ base_token: z.object({ data: z.object({ id: z.string() }) }) }),
})
const response = z.object({ data: z.array(z.unknown()) })
const network = (chain: string) => (chain === "ethereum" ? "eth" : chain)
const address = (chain: string, value: string) => (chain === "solana" ? value : value.toLowerCase())

export function referencePools(body: unknown, chain: string, ca: string) {
  const result = response.safeParse(body)
  if (!result.success) return []
  const base = address(chain, ca)
  return result.data.data.flatMap((raw) => {
    const item = pool.safeParse(raw)
    if (
      !item.success ||
      address(chain, item.data.relationships.base_token.data.id) !== network(chain) + "_" + base
    )
      return []
    const a = item.data.attributes
    if (!a.base_token_price_usd) return []
    return [
      {
        chain,
        ca: base,
        pair: address(chain, a.address),
        price: a.base_token_price_usd,
        liquidity: a.reserve_in_usd,
        cap: a.market_cap_usd,
      },
    ]
  })
}

const cache = new Map<string, { at: number; pools: ReturnType<typeof referencePools> }>()
const starts: number[] = []
let blockedUntil = 0

export async function reference(chain: string, ca: string, send: Transport = fetch) {
  const now = Date.now()
  for (const [key, value] of cache) if (now - value.at >= 30000) cache.delete(key)
  const key = chain + ":" + address(chain, ca)
  const saved = cache.get(key)
  if (saved) return saved.pools
  while (starts.length && starts[0] <= now - 60000) starts.shift()
  if (now < blockedUntil || starts.length >= 24) return []
  starts.push(now)
  const res = await send(
    "https://api.geckoterminal.com/api/v2/networks/" + network(chain) + "/tokens/" + ca + "/pools",
    {
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    },
  )
  if (res.status === 429)
    blockedUntil = now + Math.max(60, Number(res.headers.get("retry-after")) || 0) * 1000
  if (!res.ok) return []
  const pools = referencePools(await res.json(), chain, ca)
  cache.set(key, { at: now, pools })
  return pools
}
