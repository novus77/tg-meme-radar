import type { EthereumLaunch, Moment } from "./token-data"

type Point = {
  blockNumber: number
  blockHash: string
  asset: string
  instance: string
}

type Quantity = Point & { token: string; decimals: number; raw: bigint }
type State = Point & { phase: "active" | "ended" | "unmet" | "refunding" | "migrated" }

// Only for verified dynamic auctions. State proofs describe the current block, not historical transitions.
export type DopplerSnapshot = Point & {
  verified: true
  chainId: 1
  atMs: number
  startMs: number | null
  endMs: number | null
  finality: Moment["finality"]
  token: string | null // "native" or the verified ERC-20 address, never the symbol
  currency: string | null
  decimals: number | null
  amount: Quantity | null
  minimum: Quantity | null
  upper: Quantity | null
  states: readonly State[]
}

export function dopplerLaunch(input: DopplerSnapshot): EthereumLaunch {
  const matches = (point: Point) =>
    point.blockNumber === input.blockNumber &&
    point.blockHash === input.blockHash &&
    point.asset === input.asset &&
    point.instance === input.instance
  const raw = (value: Quantity | null) =>
    value &&
    value.raw >= 0n &&
    input.token &&
    input.decimals !== null &&
    matches(value) &&
    value.token === input.token &&
    value.decimals === input.decimals
      ? value.raw
      : null
  const amount = raw(input.amount)
  const target = raw(input.minimum)
  const phase = auctionPhase(input, input.states.filter(matches))
  const primary: Moment | null =
    input.startMs === null
      ? null
      : {
          kind: "scheduled",
          atMs: input.startMs,
          source: "doppler",
          proof: "contract",
          finality: input.finality,
          blockNumber: input.blockNumber,
          blockHash: input.blockHash,
        }

  return {
    phase,
    ...(phase === "ended" && input.endMs !== null && input.atMs < input.endMs ? { earlyExit: true } : {}),
    basis: "minimumRaise",
    amountRaw: amount?.toString() ?? null,
    targetRaw: target?.toString() ?? null,
    upperRaw: raw(input.upper)?.toString() ?? null,
    decimals: input.decimals,
    currency: input.currency,
    ratioPct:
      phase === "active" && input.currency && amount !== null && target !== null && target > 0n
        ? percentage(amount, target)
        : null,
    protocol: "doppler",
    instance: input.instance,
    snapshotBlock: input.blockNumber,
    snapshotHash: input.blockHash,
    primary,
    timeline: primary ? [primary] : [],
  }
}

function auctionPhase(input: DopplerSnapshot, states: State[]): EthereumLaunch["phase"] {
  const phase = states[0]?.phase
  if (states.some((state) => state.phase !== phase)) return "unknown"
  if (input.startMs !== null && input.endMs !== null && input.startMs >= input.endMs) return "unknown"
  if (input.startMs !== null && input.atMs < input.startMs) return phase ? "unknown" : "scheduled"
  if (input.endMs !== null && input.atMs >= input.endMs)
    return phase === "active" ? "unknown" : (phase ?? "ended")
  return phase ?? "unknown"
}

function percentage(amount: bigint, target: bigint) {
  const hundredths = (amount * 10000n) / target
  if (amount > 0n && hundredths === 0n) return "<0.01"
  return String(hundredths / 100n) + "." + String(hundredths % 100n).padStart(2, "0")
}
