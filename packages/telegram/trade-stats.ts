import type { Quote } from "./ranking"
import type { Reading, TradeInput, Trades } from "./token-data"

export function poolTrades(quote: Quote, window: "m5" | "h1"): Reading<TradeInput> {
  const missing: Reading<TradeInput> = {
    state: "missing",
    source: "dex",
    data: null,
    fetchedAtMs: null,
    sourceAtMs: null,
    reason: "no_trade_breakdown",
  }
  if (
    !quote.ok ||
    quote.aggregate ||
    !quote.pair ||
    quote.chain === "evm" ||
    quote.marketState === "unavailable" ||
    quote.reason === "low_liquidity" ||
    quote.reason === "price_conflict"
  )
    return missing

  const short = window === "m5"
  const buys = (short ? quote.buys5m : quote.buys1h) ?? null
  const sells = (short ? quote.sells5m : quote.sells1h) ?? null
  const volume = short ? quote.volume : quote.hour
  if (buys === null && sells === null && volume == null) return missing
  const stale = quote.stale || quote.marketState === "stale"
  return {
    ...missing,
    state: stale ? "stale" : "partial",
    reason: stale ? (quote.reason ?? "expired") : missing.reason,
    fetchedAtMs: quote.quoteAtMs ?? quote.updated,
    data: {
      scope: "pool",
      pair: quote.pair,
      buys,
      sells,
      buyUsd: null,
      sellUsd: null,
      totalUsd: volume == null ? null : decimal(volume),
    },
  }
}

// DEX volumes arrive as JSON numbers. Expand exponent notation before sending USD strings.
function decimal(value: number) {
  const parts = String(value).split("e")
  if (!parts[1]) return parts[0]
  const digits = parts[0].replace(".", "")
  const point = 1 + Number(parts[1])
  if (point <= 0) return "0." + "0".repeat(-point) + digits
  return digits.padEnd(point, "0")
}

export function chooseTrades(aggregate: Reading<TradeInput>, pool: Reading<TradeInput>): Reading<Trades> {
  const selected = usable(aggregate.data) ? aggregate : pool
  const data = selected.data
  if (!usable(data)) {
    if (!aggregate.data && aggregate.state !== "missing") return { ...aggregate, data: null }
    if (!pool.data) return { ...pool, data: null }
    return { ...selected, state: "missing", data: null, reason: "no_trade_breakdown" }
  }
  const count = data.buys !== null && data.sells !== null ? data.buys + data.sells : 0
  const amounts = breakdown(data)
  const partial = data.buys === null || data.sells === null || data.buyUsd === null || data.sellUsd === null
  const result = {
    ...selected,
    data: {
      ...data,
      totalUsd: amounts.totalUsd,
      netBuyUsd: amounts.netBuyUsd,
      buySharePct: count && data.buys !== null ? (data.buys * 100) / count : null,
    },
  }
  if (amounts.conflict)
    return { ...result, state: selected.state === "stale" ? "stale" : "conflict", reason: "amount_conflict" }
  if (partial && selected.state === "ready")
    return { ...result, state: "partial", reason: "no_trade_breakdown" }
  return result
}

function usable(data: TradeInput | null): data is TradeInput {
  return (
    data !== null && [data.buys, data.sells, data.buyUsd, data.sellUsd, data.totalUsd].some((v) => v !== null)
  )
}

function breakdown(data: TradeInput) {
  if (data.buyUsd === null || data.sellUsd === null)
    return { totalUsd: data.totalUsd, netBuyUsd: null, conflict: false }

  // Align all three decimals so the one-dollar and one-percent limits are exact.
  const places = (value: string) => value.split(".")[1]?.length ?? 0
  const scale = Math.max(places(data.buyUsd), places(data.sellUsd), places(data.totalUsd ?? ""))
  const units = (value: string) => BigInt(value.replace(".", "") + "0".repeat(scale - places(value)))
  const format = (value: bigint) => {
    if (!scale) return String(value)
    const digits = String(value < 0n ? -value : value).padStart(scale + 1, "0")
    const fraction = digits.slice(-scale).replace(/0+$/, "")
    return (value < 0n ? "-" : "") + digits.slice(0, -scale) + (fraction ? "." + fraction : "")
  }
  const buy = units(data.buyUsd)
  const sell = units(data.sellUsd)
  const total = data.totalUsd === null ? buy + sell : units(data.totalUsd)
  const delta = total - buy - sell
  const gap = delta < 0n ? -delta : delta
  const conflict = gap > 10n ** BigInt(scale) && gap * 100n > total
  return {
    totalUsd: data.totalUsd ?? format(total),
    netBuyUsd: conflict ? null : format(buy - sell),
    conflict,
  }
}
