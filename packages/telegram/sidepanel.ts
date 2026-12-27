import { z } from "zod"
import { validSol } from "./market"
import type { Asset, Chain } from "./token-data"
import type { Stats } from "./stats"
import { discussionChain, type rank, type Quote } from "./ranking"
import type { focusApi } from "./focus-api"
import { budget } from "./ticker"

function canonical(chain: string, value: string) {
  if ((chain === "bsc" || chain === "ethereum") && /^0x[0-9a-fA-F]{40}$/.test(value)) return value.toLowerCase()
  if (chain === "solana" && validSol(value)) return value
}
function supported(chain: string, panel?: 2): chain is Chain {
  return chain === "solana" || chain === "bsc" || (panel === 2 && chain === "ethereum")
}

type Query = { panel?: 2; detail?: true } & (
  | { view: "activity" }
  | { view: "boards"; window: number; chain: Chain | "all" }
  | ({ view: "token"; window: number } & Asset)
)

export function parsePanel(p: URLSearchParams): Query | undefined {
  const view = p.get("view")
  const version = p.get("panel") === "2" ? { panel: 2 as const } : {}
  const size = p.size - (version.panel ? 1 : 0)
  if (view === "activity" && size === 1) return { view, ...version }
  const chain = p.get("chain") ?? ""
  const width = p.get("window") ?? ""
  if (!["5", "15", "60"].includes(width)) return
  const window = Number(width)
  if (view === "boards" && size === 3 && (chain === "all" || supported(chain, version.panel)))
    return { view, window, chain, ...version }
  if (view !== "token" || !supported(chain, version.panel)) return
  const ca = canonical(chain, p.get("ca") ?? "")
  if (!ca) return
  if (size === 4) return { view, window, chain, ca, ...version }
  if (size === 5 && version.panel && p.get("detail") === "1")
    return { view, window, chain, ca, ...version, detail: true }
}

export function parsePool(p: URLSearchParams) {
  const chain = p.get("chain") ?? ""
  const panel = p.get("panel") === "2" ? 2 : undefined
  if (p.size !== (panel ? 3 : 2) || !supported(chain, panel)) return
  const pair = canonical(chain, p.get("pair") ?? "")
  if (pair) return { chain, pair }
}
const poolRow = z.object({
  chainId: z.string(),
  pairAddress: z.string(),
  baseToken: z.object({ address: z.string() }),
})
export function pairToken(body: unknown, chain: string, pair: string) {
  const parsed = z.object({ pairs: z.array(z.unknown()).nullable() }).safeParse(body)
  if (!parsed.success) throw Error("交易池响应无效")
  const values = new Set<string>()
  for (const raw of parsed.data.pairs ?? []) {
    const row = poolRow.safeParse(raw)
    if (!row.success || row.data.chainId !== chain) continue
    const address = row.data.pairAddress
    if (chain === "solana" ? pair !== address : pair.toLowerCase() !== address.toLowerCase()) continue
    const ca = canonical(chain, row.data.baseToken.address)
    if (ca) values.add(ca)
  }
  if (values.size === 1) return [...values][0]
}
const pending = new Map<string, Promise<string | undefined>>()
export function resolvePair(chain: string, pair: string) {
  const key = chain + "/" + pair
  const prior = pending.get(key)
  if (prior) return prior
  if (!budget.take(Date.now())) return Promise.reject(Error("请求频繁"))
  const task = fetch("https://api.dexscreener.com/latest/dex/pairs/" + key, {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  })
    .then(async (r) => {
      if (!r.ok) throw Error("交易池查询失败")
      return pairToken(await r.json(), chain, pair)
    })
    .finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}
type Focus = ReturnType<typeof focusApi>
export function projectPanel(
  data: Stats,
  board: ReturnType<typeof rank>,
  cache: Map<string, Quote>,
  query: Exclude<Query, { view: "activity" }>,
  focus?: Focus,
) {
  if (query.view === "boards") {
    const rows = (keys: string[]) =>
      keys
        .filter((key) => {
          const chain = board.tokens[key].chain
          return supported(chain, query.panel) && (query.chain === "all" || query.chain === chain)
        })
        .slice(0, 20)
        .map((key, i) => {
          const t = board.tokens[key]
          return {
            rank: i + 1,
            ca: t.ca,
            chain: t.chain,
            symbol: t.symbol,
            heat: t.heat,
            mentions: t.mentions,
            growth: t.growth,
            firstAt: t.firstAt,
            ...(t.quote?.chain === t.chain && t.quote.launchProgress
              ? { quote: { launchProgress: t.quote.launchProgress } }
              : {}),
          }
        })
    return {
      boards: {
        hot: rows(board.boards.hot),
        rising: rows(board.boards.rising),
        first: rows(board.boards.first),
      },
    }
  }
  const key = query.chain + ":" + query.ca
  const quote = cache.get(query.ca)
  const matches = discussionChain(query.ca, quote) === query.chain
  const t = matches ? board.tokens[key] : undefined
  const raw = matches ? data.rows.find((r) => r.ca === query.ca) : undefined
  const q = matches && quote?.chain === query.chain ? quote : undefined
  const row = t ?? raw
  const noGroups = !data.groupIds.length
  const status = noGroups ? "no_groups" : t ? "ranked" : raw?.mentions ? "pending" : "no_mentions"
  const number = (v: number | undefined) => (noGroups ? null : (v ?? 0))
  const people = matches ? focus?.radar(data, query.chain, [key]).people[key] : undefined
  const tracking = matches ? focus?.panel(data.asOf, query.ca, query.panel) : undefined
  // Growth covers two windows, but a zero count only needs the selected one.
  const start = data.asOf - query.window * 60
  return {
    windowComplete: !noGroups && data.asOf > 0 && data.coverage.since != null &&
      data.coverage.since <= start && !data.coverage.gaps.some(gap => gap.to > start),
    token: {
      ca: query.ca,
      chain: query.chain,
      symbol: q?.symbol ?? null,
      status,
      verification: q?.status,
      rank: t ? board.boards.hot.indexOf(key) + 1 : null,
      heat: t?.heat ?? null,
      growth: t?.growth ?? null,
      previous: t?.previous ?? null,
      fresh: t?.fresh ?? false,
      mentions: number(row?.mentions),
      accounts: number(row?.accounts),
      groups: number(row?.groups),
      origins:
        row?.origins
          .map((g) => ({ name: data.groupNames[g.groupId], mentions: g.mentions }))
          .sort((a, b) => b.mentions - a.mentions) ?? [],
      members: people?.members.map((e) => ({ name: e.name, group: e.group, at: e.at })) ?? null,
      joint: tracking?.joint[0] ?? null,
      rule: tracking?.rule,
      incomplete: tracking?.incomplete,
      market: q?.market,
      curve: q?.curve
        ? {
            platform: q.curve.platform,
            progress: q.curve.progress,
            currency: q.curve.currency,
            reserve: q.curve.reserve,
            reserveUsd: q.curve.reserveUsd,
          }
        : undefined,
      quote: q?.price
        ? {
            price: q.price,
            cap: q.cap ?? null,
            change: q.change ?? null,
            stale: !!q.stale,
            quoteAtMs: q.quoteAtMs,
            pair: q.pair,
          }
        : null,
    },
  }
}
