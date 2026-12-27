import type { Asset } from "./token-data"
import { chainFor, identify, identifyAsset, fetchMarket, type applyCurve } from "./market"
import type { Transport } from "./rpc"
import { retainQuote, type Quote } from "./ranking"
import type { Stats } from "./stats"
import type { baselines } from "./baseline"

type Events = Stats["rows"][number]["firsts"]
type Identity = Awaited<ReturnType<typeof identify>>
type Result =
  Awaited<ReturnType<typeof fetchMarket>> | ReturnType<typeof applyCurve> | { reason: "timeout" | "upstream" }
const errors = {
  low_liquidity: "流动性不足或未知 · 暂停报价",
  price_conflict: "双源价格分歧 · 暂停报价",
  awaiting_price: "已识别代币 · 等待有效价格",
  no_pool: "暂无匹配池",
  invalid: "报价无效",
  timeout: "行情超时",
  rate_limited: "限流中",
  upstream: "行情异常",
}
const backoff = [5000, 15000, 30000, 60000]
const intervals = { hot: 20000, normal: 90000, recent: 300000 }

// Preserve provenance across shared references without adding fields to the public Quote.
const evaluated = new WeakSet<Quote>()

export class Ticker {
  get evaluatedQuote() {
    return this.quote && evaluated.has(this.quote) ? this.quote : undefined
  }

  identity?: Identity
  quote?: Quote
  generation = 0
  checking = false
  fetching = false
  checkAt = 0
  retry = 0
  failures = 0
  tier: keyof typeof intervals = "recent"
  events: Events = []
  samples: {
    chain: string
    start: number
    capturedAtMs: number
    price: string
    pair: string
    cap: number | null
  }[] = []
  requested = new Set<string>()

  limited = false
  until = 0
  checkFailures = 0

  constructor(
    readonly ca: string,
    readonly asset?: Asset,
  ) {}

  collecting(now: number) {
    return this.events.some((e) => now >= e.sent_at * 1000 && now - e.sent_at * 1000 < 60000)
  }

  due(now: number) {
    if (this.identity?.chain && this.identity.ok && this.quote && this.quote.chain !== this.identity.chain)
      return 0
    if (this.retry) return this.retry
    if (!this.quote?.quoteAtMs) return 0
    if (this.asset) return this.quote.quoteAtMs + 10000
    if (!this.identity?.ok) return this.quote.quoteAtMs + intervals[this.tier]
    if ((!this.quote.pair || this.quote.curve) && this.collecting(now)) return this.quote.quoteAtMs + 15000
    if (
      this.quote.pair &&
      !this.quote.curve &&
      this.events.some(
        (e) =>
          e.sent_at * 1000 <= now &&
          e.sent_at * 1000 + 60000 >= now &&
          !this.requested.has([e.group_id, e.message_id, e.sent_at].join("/")),
      )
    )
      return 0
    return this.quote.quoteAtMs + intervals[this.tier]
  }

  // Share the observation, never another subscriber's retry deadline or failure count.
  adopt(quote: Quote) {
    this.quote = quote
    if (!quote.reason && quote.marketState === "fresh") {
      this.retry = 0
      this.failures = 0
      this.limited = false
      return
    }
    const at = quote.checked ?? quote.updated
    if (this.asset && this.retry <= at) this.retry = at + backoff[Math.min(this.failures++, 3)]
  }

  clearMarket() {
    this.generation++
    this.quote = undefined
    this.samples = []
    this.requested.clear()
    this.failures = 0
    this.retry = 0
  }

  receive(result: Result, start: number, now: number) {
    const chain = ("chain" in result ? result.chain : undefined) ?? chainFor(this.ca, this.identity)
    const prior = this.quote?.chain === chain ? this.quote : undefined
    if (this.quote && !prior) this.clearMarket()
    const base = { chain, ok: false, status: "验证中", checked: now, updated: now }
    if (result.reason !== null) {
      const delays =
        this.collecting(now) &&
        ["no_pool", "invalid", "low_liquidity", "awaiting_price"].includes(result.reason)
          ? [8000, 12000, 15000]
          : [15000, 60000, 300000]
      this.retry =
        now + (this.asset ? backoff[Math.min(this.failures++, 3)] : delays[Math.min(this.failures++, 2)])
      if ("identity" in result && result.identity && "curve" in result.identity && this.tier !== "recent")
        this.retry = Math.min(this.retry, now + intervals[this.tier])
      if (
        result.reason === "low_liquidity" ||
        result.reason === "price_conflict" ||
        result.reason === "awaiting_price"
      ) {
        this.samples = []
        this.quote = {
          ...base,
          ...result.identity,
          market: errors[result.reason],
          reason: result.reason,
          marketState: "unavailable",
          quoteAtMs: null,
          stale: false,
        }
        evaluated.add(this.quote)
        return
      }
      this.quote = retainQuote(prior, {
        ...base,
        matched: prior?.matched,
        symbol: prior?.symbol,
        name: prior?.name,
        market: errors[result.reason],
        reason: result.reason,
        marketState: "unavailable",
        quoteAtMs: null,
        stale: false,
      })
      if (!this.quote.price || (prior && evaluated.has(prior))) evaluated.add(this.quote)
      return
    }
    this.retry = 0
    this.failures = 0
    const fields = result.fields
    this.quote = {
      ...base,
      ...fields,
      market: fields.quality,
      marketState: "fresh",
      quoteAtMs: now,
      stale: false,
      reason: null,
      poolChangedAtMs:
        fields.pair && prior?.pair && prior.pair !== fields.pair ? now : (prior?.poolChangedAtMs ?? null),
    }
    evaluated.add(this.quote)
    if (this.asset || !fields.pair || "curve" in fields) return
    this.samples = this.samples.filter((s) => s.capturedAtMs >= now - 60000)
    this.samples.push({
      chain,
      start,
      capturedAtMs: now,
      price: fields.price,
      pair: fields.pair,
      cap: fields.cap,
    })
  }

  current(now: number): Quote {
    const chain = chainFor(this.ca)
    const id = this.identity
    const compatible =
      chain === "solana"
        ? this.quote?.chain === chain
        : id?.ok && (!id.chain || id.chain === this.quote?.chain)
    const q: Quote = (compatible && this.quote) || {
      chain,
      status: "验证中",
      ok: false,
      updated: 0,
      market: "待取价",
      marketState: "pending",
      quoteAtMs: null,
    }
    const ok =
      !!id?.ok && (chain === "solana" || ((q.chain === "bsc" || q.chain === "ethereum") && !!q.matched))
    const platform = q.curve && !q.stale ? q.curve.platform + " · " : ""
    const progress =
      q.progress == null || q.stale || (!q.curve && !q.progress)
        ? ""
        : (q.curve ? "发行进度 " : "平台参考进度 ") +
          (q.progress > 0 && q.progress < 0.01 ? "<0.01" : Math.floor(q.progress * 100) / 100) +
          "% · "
    const expired =
      q.quoteAtMs != null &&
      now - q.quoteAtMs > (this.asset ? 45000 : Math.max(45000, intervals[this.tier] * 2))
    const signalChain = !this.asset && id?.ok ? chainFor(this.ca, id) : "evm"
    return {
      ...q,
      ...(signalChain !== "evm" ? { signalChain } : {}),
      chain: ok ? q.chain : chain,
      market: platform + progress + q.market,
      ok,
      name: id?.name || q.name,
      symbol: id?.symbol || q.symbol,
      status: id?.ok && !ok ? "合约已响应，等待基础代币匹配" : (id?.status ?? "验证中"),
      ...(expired && !q.stale
        ? ({ stale: true, marketState: "stale", market: "行情已过期", reason: "expired" } as const)
        : {}),
    }
  }

  persist(history: ReturnType<typeof baselines>, now: number) {
    const quote = this.current(now)
    if (!quote.ok) return
    for (const sample of this.samples) {
      if (sample.chain !== quote.chain) continue
      const eligible = this.events.filter(
        (e) =>
          e.sent_at * 1000 <= sample.start &&
          sample.capturedAtMs <= e.sent_at * 1000 + 60000 &&
          !this.requested.has([e.group_id, e.message_id, e.sent_at].join("/")),
      )
      if (!eligible.length) continue
      history.save(this.ca, eligible, sample.start, sample)
      for (const e of eligible) this.requested.add([e.group_id, e.message_id, e.sent_at].join("/"))
    }
    this.samples = this.samples.filter((s) => s.capturedAtMs >= now - 60000)
  }
}

export class Budget {
  starts: number[] = []
  temporary: number[] = []
  blockedUntil = 0
  take(now: number, temporary = false) {
    this.starts = this.starts.filter((t) => t > now - 60000)
    if (now < this.blockedUntil || this.starts.length >= 90) return false
    if (temporary) {
      this.temporary = this.temporary.filter((t) => t > now - 60000)
      if (this.temporary.length >= 18) return false
      this.temporary.push(now)
    }
    this.starts.push(now)
    return true
  }
}

export const budget = new Budget()
export function dispatch(
  items: Ticker[],
  now: number,
  send: Transport = fetch,
  options: { views?: Ticker[]; clock?: () => number; draining?: Ticker[] } = {},
): void | Promise<void[]> {
  const jobs: Promise<void>[] = []
  const views = options.views ?? []
  const clock = options.clock ?? Date.now
  const all = items.concat(views, options.draining ?? [])
  const active = views.filter((t) => t.until > now)
  const checking = all.filter((t) => t.checking).length
  const busy = all.filter((t) => t.fetching)
  if (checking < 4) {
    const due = items.filter((t) => !t.checking && t.checkAt <= now)
    const t =
      due.find((t) => !t.identity?.ok) ??
      due.find((t) => chainFor(t.ca) === "evm") ??
      (views.filter((t) => t.checking).length < 2
        ? active.find(
            (v) =>
              !v.checking &&
              v.checkAt <= now &&
              !items.some(
                (s) =>
                  s.ca === v.ca &&
                  ((s.identity?.ok && chainFor(s.ca, s.identity) === v.asset?.chain) ||
                    (s.checking && v.asset?.chain === "solana")),
              ),
          )
        : undefined)
    if (t) {
      t.checking = true
      jobs.push(
        (t.asset ? identifyAsset(t.asset, send) : identify(t.ca, send))
          .catch(() => ({ ok: false, status: "链上查询失败，待重试" }))
          .then((id: Identity) => {
            const evm = chainFor(t.ca) === "evm"
            if (evm && t.identity?.ok && (!id.ok || id.chain !== t.identity.chain)) t.clearMarket()
            t.identity = id
            const end = clock()
            t.checkAt = end + (evm && id.ok ? 300000 : evm && t.collecting(end) ? 15000 : 60000)
            if (t.asset) {
              t.checkAt = end + (id.ok ? 300000 : backoff[Math.min(t.checkFailures++, 3)])
              if (id.ok) t.checkFailures = 0
            }
            t.checking = false
          }),
      )
    }
  }
  const due = (t: Ticker) => {
    const chain = chainFor(t.ca, t.identity)
    return (
      !t.fetching &&
      chain !== "evm" &&
      t.due(now) <= now &&
      !busy.some((other) => other.ca === t.ca && chainFor(other.ca, other.identity) === chain)
    )
  }
  const next =
    busy.length >= 4
      ? undefined
      : (items.filter(due).sort((a, b) => a.due(now) - b.due(now))[0] ??
        (views.filter((t) => t.fetching).length < 2
          ? active.filter((t) => t.identity?.ok && due(t)).sort((a, b) => a.due(now) - b.due(now))[0]
          : undefined))
  if (next) next.limited = !budget.take(now, !!next.asset)
  if (next && !next.limited) {
    next.fetching = true
    // A revoked chain can be verified again before its old request completes.
    const generation = next.generation
    const previous = next.quote?.chain === chainFor(next.ca, next.identity) ? next.quote.pair : undefined
    jobs.push(
      fetchMarket(next.ca, previous, next.identity, send)
        .catch((e) => ({ reason: e?.name === "TimeoutError" ? "timeout" : "upstream" }) as const)
        .then((result) => {
          const end = clock()
          if ("cooldown" in result) budget.blockedUntil = Math.max(budget.blockedUntil, end + result.cooldown)
          if (generation === next.generation) next.receive(result, now, end)
          next.fetching = false
        }),
    )
  }
  if (jobs.length) return Promise.all(jobs)
}
