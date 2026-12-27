import { validSol } from "./market"

export type Chain = "solana" | "bsc" | "ethereum"
export type Asset = { chain: Chain; ca: string }
export type Source =
  "pump" | "four" | "flap" | "binance" | "dex" | "rpc" | "blockscout" | "doppler" | "launchlab" | "meteora"
export type State =
  "loading" | "ready" | "partial" | "missing" | "unsupported" | "stale" | "conflict" | "limited" | "error"
export type Reading<T> = {
  state: State
  data: T | null
  source: Source | null
  fetchedAtMs: number | null
  sourceAtMs: number | null
  reason: string | null
}
export type Sale = {
  platform: string | null
  stage: "staged" | "scheduled" | "active" | "complete" | "migrated" | "direct" | "unknown"
  progressBasis: "sold" | "migration" | "reference" | null
  progressPct: number | null
  estimate: boolean
  currency: string | null
  reserve: string | null
  target: string | null
}
export type Launch = { atMs: number; evidence: "chain" | "reference" | "scheduled" }
export type Trades = {
  scope: "token" | "pool"
  pair: string | null
  buys: number | null
  sells: number | null
  buyUsd: string | null
  sellUsd: string | null
  totalUsd: string | null
  netBuyUsd: string | null
  buySharePct: number | null
}
export type Moment = {
  kind: "deployed" | "created" | "scheduled" | "opened" | "poolCreated" | "observedTrade" | "reference"
  atMs: number
  source: string
  proof: "event" | "contract" | "receipt" | "index" | "reference"
  finality: "pending" | "finalized" | "unknown"
  blockNumber?: number
  blockHash?: string
  txHash?: string
  logIndex?: number
  poolId?: string
}
export type EthereumLaunch = {
  phase: "scheduled" | "active" | "ended" | "unmet" | "refunding" | "migrated" | "direct" | "unknown"
  earlyExit?: boolean
  basis: "minimumRaise" | "migration" | "sold" | null
  amountRaw: string | null
  targetRaw: string | null
  upperRaw: string | null
  decimals: number | null
  currency: string | null
  ratioPct: string | null
  protocol: string | null
  instance: string | null
  snapshotBlock?: number
  snapshotHash?: string
  primary: Moment | null
  timeline: Moment[]
}
export type LaunchMetric = {
  basis: "sold" | "migration" | "protocolRatio" | "minimumRaise" | null
  numeratorRaw: string | null
  denominatorRaw: string | null
  upperRaw: string | null
  unit: { id: string; symbol: string; decimals: number } | null
  ratioPct: string | null
  verification: "verified" | "estimated" | "reference" | "none"
}
export type LaunchProgress = LaunchMetric & {
  assetKey: string
  protocol: string | null
  version: string | null
  instance: string | null
  phase:
    | "unknown"
    | "scheduled"
    | "active"
    | "goalReached"
    | "ended"
    | "unmet"
    | "refunding"
    | "migrated"
    | "direct"
  secondary?: LaunchMetric
  referencePct?: string
  snapshot: {
    height: number
    hash?: string
    observedAtMs: number
    finality: "pending" | "finalized" | "unknown"
    tx?: string
  } | null
  expiresAtMs: number | null
  revision: number
}
export type ProgressEvidence = {
  progress: Reading<LaunchProgress>
  sale: Reading<Sale>
  launch: Reading<Launch>
  initial?: bigint
}
export type TokenDetail = Asset & {
  launchProgress?: Reading<LaunchProgress>
  ethereumLaunch?: Reading<EthereumLaunch>
  sale: Reading<Sale>
  launch: Reading<Launch>
  holders: Reading<number>
  trades: { m5: Reading<Trades>; h1: Reading<Trades> }
}
export type TradeInput = Omit<Trades, "netBuyUsd" | "buySharePct">

export function assetKey(asset: Asset) {
  return asset.chain + ":" + (asset.chain === "solana" ? asset.ca : asset.ca.toLowerCase())
}

export function parseDetail(params: URLSearchParams): Asset | null {
  const chains = params.getAll("detailChain")
  const addresses = params.getAll("detailCa")
  if (!chains.length && !addresses.length) return null
  if (chains.length !== 1 || addresses.length !== 1) throw Error("详情参数不完整或重复")
  const chain = chains[0]
  const ca = addresses[0]
  if (chain === "solana" && validSol(ca)) return { chain, ca }
  if ((chain === "bsc" || chain === "ethereum") && /^0x[0-9a-fA-F]{40}$/.test(ca))
    return { chain, ca: ca.toLowerCase() }
  throw Error("无效代币")
}
