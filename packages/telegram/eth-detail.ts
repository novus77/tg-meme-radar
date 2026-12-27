import { dopplerLive } from "./eth-registry"
import { selectMoment } from "./eth-time"
import type { EthereumLaunch, Launch, Moment, Reading } from "./token-data"
import type { Quote } from "./ranking"

export function ethereumOptions() {
  const enabled = process.env.RADAR_TOKEN_DETAILS !== "0"
  return {
    time: enabled && process.env.RADAR_ETH_TIME === "1",
    sale: enabled && process.env.RADAR_ETH_SALE === "1" && dopplerLive,
  }
}

export function ethereumDetail(
  deployment: Reading<Moment>,
  reference: Reading<Launch> | undefined,
  quote: Quote,
  now: number,
  time: boolean,
): Reading<EthereumLaunch> {
  const timeline: Moment[] = []
  if (deployment.data) timeline.push(deployment.data)
  const ref = reference?.data
  if (time && ref?.evidence === "reference" && ref.atMs >= 1438269973000 && ref.atMs <= now)
    timeline.push({
      kind: "reference",
      atMs: ref.atMs,
      proof: "reference",
      source: "binance",
      finality: "unknown",
    })
  const created = quote.created
  if (
    time &&
    quote.pair &&
    /^0x(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(quote.pair) &&
    created &&
    Number.isSafeInteger(created) &&
    created >= 1438269973000 &&
    created <= now
  )
    timeline.push({
      kind: "poolCreated",
      atMs: created,
      proof: "reference",
      source: "dex",
      finality: "unknown",
      poolId: quote.pair,
    })
  const { primary, conflict } = selectMoment(timeline, now)
  const pool = primary?.kind === "poolCreated"
  const platform = primary?.kind === "reference"
  const stale = pool ? quote.stale : platform ? reference?.state === "stale" : deployment.state === "stale"
  const state = conflict
    ? "conflict"
    : stale
      ? "stale"
      : primary && deployment.state !== "limited"
        ? "partial"
        : deployment.state
  return {
    data: {
      phase: "unknown",
      basis: null,
      amountRaw: null,
      targetRaw: null,
      upperRaw: null,
      decimals: null,
      currency: null,
      ratioPct: null,
      protocol: null,
      instance: null,
      primary,
      timeline,
    },
    state,
    reason: conflict
      ? "time_conflict"
      : stale
        ? "expired"
        : (deployment.reason ??
          (primary || !time ? "unknown_protocol" : !quote.pair ? "no_pool" : "time_unverified")),
    source: pool ? "dex" : platform ? "binance" : deployment.source,
    sourceAtMs: primary?.atMs ?? null,
    fetchedAtMs: pool ? quote.updated : platform ? (reference?.fetchedAtMs ?? null) : deployment.fetchedAtMs,
  }
}
