import { chainFor } from "./market"
import type { Transport } from "./rpc"
import type { Quote } from "./ranking"
import { dispatch, Ticker } from "./ticker"
import { assetKey, type Asset, type TokenDetail } from "./token-data"
import type { createTokenDetails } from "./token-detail"

type Options = {
  details?: ReturnType<typeof createTokenDetails>
  fixture?: (asset: Asset) => TokenDetail | null
  tick?: (items: Ticker[], time: number) => void
  send?: Transport
  clock?: () => number
}

class View extends Ticker {
  constructor(readonly asset: Asset) {
    super(asset.ca, asset)
  }
}
type State = "checking" | "loading" | "ready" | "partial" | "stale" | "unavailable"

export function createMarketDemand(options: Options = {}) {
  const views = new Map<string, View>()
  const signals = new Map<string, Ticker>()
  const draining = new Set<Ticker>()

  function expire(now: number) {
    for (const [key, view] of views) {
      if (view.until + 300000 <= now && !view.checking && !view.fetching) views.delete(key)
    }
  }

  function lookup(asset: Asset, now: number) {
    expire(now)
    const key = assetKey(asset)
    const existing = views.get(key)
    if (!existing && views.size >= 64) {
      const idle = [...views].find(([, t]) => t.until <= now && !t.checking && !t.fetching)
      if (!idle) return null
      views.delete(idle[0])
    }
    const view = existing ?? new View(asset)
    view.until = now + 6000
    views.delete(key)
    views.set(key, view)
    share(view, signals.get(key), false)
    const id = view.identity
    const quote = id?.ok ? visible(view, now) : null
    const detail = quote
      ? options.fixture
        ? options.fixture(asset)
        : (options.details?.read(asset, quote, now) ?? null)
      : null
    const partial =
      detail &&
      (detail.launchProgress?.data?.protocol != null || detail.ethereumLaunch?.data?.primary != null || [detail.sale, detail.launch, detail.holders, detail.trades.m5, detail.trades.h1].some(
        (field) => field.data !== null,
      ))
    const reason = !id
      ? null
      : !id.ok
        ? id.status.includes("重试")
          ? "rpc_pending"
          : "invalid_contract"
        : view.limited || quote?.reason === "rate_limited"
          ? "limited"
          : (quote?.reason ?? null)
    const state: State = !id
      ? "checking"
      : !id.ok
        ? "unavailable"
        : quote?.stale
          ? "stale"
          : quote?.price
            ? "ready"
            : partial
              ? "partial"
              : quote?.marketState === "pending"
                ? "loading"
                : "unavailable"
    return {
      version: 1,
      chain: asset.chain,
      ca: asset.ca,
      state,
      quote,
      detail,
      reason,
      asOfMs: now,
      retryAfterMs: 2000,
    } as const
  }

  function visible(view: View, now: number): Quote {
    // Explicit verification permits independent metrics even before a pool matches.
    const q = { ...view.current(now), chain: view.asset.chain, ok: true }
    return options.details?.visibleQuote(view.ca, q, now) ?? q
  }

  async function poll(items: Ticker[], now: number) {
    expire(now)
    for (const signal of signals.values()) {
      if (signal.fetching && !items.includes(signal)) draining.add(signal)
    }
    signals.clear()
    for (const signal of draining) {
      const chain = chainFor(signal.ca, signal.identity)
      const view = chain === "evm" ? undefined : views.get(assetKey({ chain, ca: signal.ca }))
      if (view) share(view, signal, false)
      if (!signal.fetching) draining.delete(signal)
    }
    const keep = new Map<string, Quote>()
    for (const item of items) {
      const chain = chainFor(item.ca, item.identity)
      if (chain === "evm" || !item.identity?.ok) continue
      const key = assetKey({ chain, ca: item.ca })
      signals.set(key, item)
      keep.set(key, item.current(now))
    }
    for (const [key, view] of views) {
      share(view, signals.get(key))
      if (view.identity?.ok) keep.set(key, visible(view, now))
    }
    options.details?.prune(keep)
    const tick = options.tick
    const pending =
      tick && tick !== dispatch
        ? tick(
            items.concat(
              [...views.values()].filter((view) => view.until > now && !signals.has(assetKey(view.asset))),
            ),
            now,
          )
        : dispatch(items, now, options.send, {
            views: [...views.values()],
            clock: options.clock,
            draining: [...draining],
          })
    await Promise.all([pending, options.details?.poll(now)])
  }

  function counts(now: number) {
    expire(now)
    return {
      signals: signals.size,
      cached: views.size,
      active: [...views.values()].filter((v) => v.until > now).length,
    }
  }
  return { lookup, poll, counts }
}

// Bare CA ownership always comes from the signal verifier. Never transfer samples or events.
function share(view: View, signal: Ticker | undefined, publish = true) {
  if (!signal?.identity?.ok || chainFor(signal.ca, signal.identity) !== view.asset.chain) return
  view.identity = signal.identity
  view.checkAt = signal.checkAt
  const time = (q?: Quote) => q?.checked ?? q?.updated ?? -1
  if (signal.quote?.chain === view.asset.chain && time(signal.quote) > time(view.quote)) {
    const q = signal.quote
    // Only the market adapters decide which pool, aggregate and curve prices pass.
    const evaluated = signal.evaluatedQuote
    if (!evaluated && !q.reason) return
    view.adopt(
      evaluated ?? {
        chain: q.chain,
        matched: q.matched,
        name: q.name,
        symbol: q.symbol,
        ok: false,
        status: q.status,
        updated: q.updated,
        checked: q.checked,
        market: q.market,
        marketState: "unavailable",
        reason: q.reason,
        quoteAtMs: null,
      },
    )
  }
  if (publish && view.quote?.chain === view.asset.chain && time(view.quote) > time(signal.quote)) {
    signal.adopt(view.quote)
  }
}
