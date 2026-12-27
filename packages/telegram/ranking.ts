import type { TokenDetail } from "./token-data"
import type { Curve } from "./curve"
import type { Stats } from "./stats"
import { chainFor, type selectPool } from "./market"
import type { baselines } from "./baseline"

type Fields = Extract<ReturnType<typeof selectPool>, { reason: null }>["fields"]
export type Quote = Partial<Omit<Fields, "aggregate">> & {
  signalChain?: "solana" | "bsc" | "ethereum"
  aggregate?: boolean
  launchProgress?: TokenDetail["launchProgress"]
  curve?: Curve
  progress?: number | null
  ok: boolean
  status: string
  chain: string
  updated: number
  market: string
  stale?: boolean
  checked?: number
  quoteAtMs?: number | null
  poolChangedAtMs?: number | null
  marketState?: "pending" | "fresh" | "stale" | "unavailable"
  reason?: string | null
}

// Only bare Telegram signal verification supplies signalChain. A browser selection is never evidence.
export function discussionChain(ca: string, quote?: Quote) {
  return quote?.signalChain ?? chainFor(ca, quote)
}

export function retainQuote(prior: Quote | undefined, next: Quote): Quote {
  if (prior?.curve || prior?.chain !== next.chain || next.chain === "evm") return next
  if (!prior?.price || !(next.reason || next.market === "行情查询失败")) return next
  return {
    ...prior,
    reason: next.reason,
    stale: true,
    marketState: "stale",
    checked: next.checked ?? next.updated,
    market: "行情已过期 · " + next.market,
  }
}

export function score(
  window: number,
  accounts: number,
  groups: number,
  mentions: number,
  previous: number,
  complete: boolean,
) {
  const limit = window === 5 ? [20, 4, 50, 5] : window === 15 ? [40, 5, 100, 10] : [60, 6, 250, 25]
  const scores = {
    accounts: 40 * Math.min(1, accounts / limit[0]),
    groups: 30 * Math.min(1, groups / limit[1]),
    mentions: 15 * Math.min(1, mentions / limit[2]),
    growth: complete
      ? 15 * Math.min(1, Math.max(0, (mentions - previous) / Math.max(previous, limit[3]) / 2))
      : 0,
  }
  return {
    scores,
    heat: Math.round(Object.values(scores).reduce((sum, v) => sum + v, 0)),
    growth: complete && previous ? (mentions - previous) / previous : null,
  }
}

export function rank(
  data: Stats,
  chain: string,
  quotes: Map<string, Quote>,
  history?: ReturnType<typeof baselines>,
  now = Date.now(),
) {
  const left = data.asOf - data.window * 60
  const complete = data.coverage.state === "complete"
  const network = (ca: string) => discussionChain(ca, quotes.get(ca))
  const matches = (ca: string) => chain === "all" || chain === network(ca)
  const confirmed = (ca: string) => {
    const q = quotes.get(ca)
    return !!q?.ok && q.chain !== "evm" && q.chain === network(ca)
  }
  const candidates = data.rows.filter((row) => matches(row.ca))
  const tokens = candidates.flatMap((row) => {
    const q = quotes.get(row.ca)
    if (!row.mentions || !q || !confirmed(row.ca)) return []
    const { firsts, ...summary } = row
    const discovery = history?.compare(row.ca, firsts?.[0], q, now) ?? {
      state: "storage_error",
      changePct: null,
    }
    return [
      {
        ...summary,
        discovery,
        ...score(data.window, row.accounts, row.groups, row.mentions, row.previous, complete),
        key: q.chain + ":" + row.ca,
        chain: q.chain,
        symbol: q.symbol || row.ca.slice(0, 6),
        identity: "confirmed",
        fresh: row.firstAt !== null && row.firstAt > left,
        quote: q,
      },
    ]
  })
  type Token = (typeof tokens)[number]
  const stable = (a: Token, b: Token) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  const hot = tokens.sort(
    (a, b) =>
      b.heat - a.heat ||
      b.mentions - a.mentions ||
      b.accounts - a.accounts ||
      Number(b.lastAt) - Number(a.lastAt) ||
      stable(a, b),
  )
  const rising = tokens
    .filter((t) => Number(t.growth) > 0)
    .sort(
      (a, b) =>
        Number(b.growth) - Number(a.growth) ||
        Number(b.newGroups) - Number(a.newGroups) ||
        Number(b.newAccounts) - Number(a.newAccounts) ||
        b.heat - a.heat ||
        stable(a, b),
    )
  const first = tokens
    .filter((t) => t.fresh)
    .sort((a, b) => Number(b.firstAt) - Number(a.firstAt) || b.heat - a.heat || stable(a, b))
  const keys = (items: Token[]) => items.map((t) => t.key)
  return {
    asOf: data.asOf,
    window: data.window,
    chain,
    groupIds: data.groupIds,
    groupNames: data.groupNames,
    coverage: data.coverage,
    summary: {
      groups: data.groupIds.length,
      active: hot.length,
      mentions: hot.reduce((sum, t) => sum + t.mentions, 0),
      first: first.length,
      pending: candidates.filter((r) => !confirmed(r.ca)).length,
    },
    boards: { hot: keys(hot), rising: keys(rising), first: keys(first) },
    discussions: Object.fromEntries(candidates.flatMap(row => {
      const chain = quotes.get(row.ca)?.signalChain
      if (!chain || confirmed(row.ca) || !row.mentions) return []
      return [[chain + ":" + row.ca, { mentions: row.mentions, accounts: row.accounts, groups: row.groups }]]
    })),
    tokens: Object.fromEntries(tokens.map((t) => [t.key, t])),
    recent: data.recent
      .filter((e) => matches(e.ca))
      .slice(0, 12)
      .map((e) => ({
        ...e,
        chain: network(e.ca),
        symbol: quotes.get(e.ca)?.symbol,
        status: quotes.get(e.ca)?.status ?? "验证中",
        confirmed: confirmed(e.ca),
      })),
  }
}
