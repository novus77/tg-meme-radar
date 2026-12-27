// Synthetic inputs shared by the isolated workbench and extension fixtures only.
import type { Asset, Launch, Reading, Sale, Source, TokenDetail, Trades } from "../../token-data"

type Row = [number | null, number | null, number | null, number | null, number?]
type Example = {
  source: Source
  stage: Sale["stage"]
  age: number | null
  holders: number | null
  chainTime?: boolean
  progress?: number
  estimate?: boolean
  reserve?: string
  target?: string
  pool?: boolean
  m5: Row
  h1: Row
}
export const examples: Record<number, Example> = {
  0: {
    source: "pump",
    stage: "active",
    age: 9846,
    holders: 934,
    chainTime: true,
    progress: 68.4,
    estimate: true,
    reserve: "43.18",
    m5: [126, 54, 18732, 9754],
    h1: [824, 659, 129340, 132605],
  },
  1: {
    source: "flap",
    stage: "active",
    age: 2322,
    holders: 1286,
    progress: 72.48,
    reserve: "11.60",
    m5: [84, 36, 12600, 7200],
    h1: [402, 268, 58740, 43260],
  },
  2: {
    source: "dex",
    stage: "unknown",
    age: 24916,
    holders: 6241,
    m5: [41, 36, 8420, 6480],
    h1: [416, 312, 94850, 81300],
  },
  3: {
    source: "pump",
    stage: "migrated",
    age: 15804,
    holders: 5834,
    chainTime: true,
    m5: [98, 74, 25420, 18635],
    h1: [918, 900, 182315, 183428],
  },
  4: {
    source: "four",
    stage: "active",
    age: 505,
    holders: 508,
    progress: 86.35,
    reserve: "14.24",
    target: "18",
    m5: [53, 71, 7253, 9647],
    h1: [94, 92, 12704, 13052],
  },
  5: {
    source: "dex",
    stage: "unknown",
    age: null,
    holders: 7650,
    pool: true,
    m5: [9, 1, null, null, 100],
    h1: [176, 148, null, null, 57656],
  },
  6: {
    source: "pump",
    stage: "active",
    age: null,
    holders: null,
    estimate: true,
    progress: 21.06,
    reserve: "6.04",
    m5: [12, 3, 820, null, 1043],
    h1: [22, 7, 1200, 458],
  },
  7: {
    source: "flap",
    stage: "direct",
    age: 9243,
    holders: 2586,
    chainTime: true,
    m5: [61, 42, 12160, 7632],
    h1: [512, 394, 98210, 62500],
  },
  9: {
    source: "pump",
    stage: "active",
    age: 280,
    holders: 37,
    chainTime: true,
    progress: 4.53,
    reserve: "0.92",
    m5: [18, 0, 244, 0],
    h1: [18, 0, 244, 0],
  },
  10: {
    source: "four",
    stage: "complete",
    age: 10845,
    holders: 1456,
    m5: [25, 10, 1640, 763],
    h1: [275, 140, 21600, 11200],
  },
  12: {
    source: "pump",
    stage: "active",
    age: 83,
    holders: 19,
    estimate: true,
    progress: 9.43,
    reserve: "2.02",
    m5: [null, null, null, null],
    h1: [null, null, null, null],
  },
}
export function exampleDetail(asset: Asset, index: number, now: number): TokenDetail | null {
  const row = examples[index]
  if (!row) return null
  function reading<T>(data: T | null, source: Source): Reading<T> {
    return {
      data,
      source,
      state: data === null ? "missing" : "ready",
      fetchedAtMs: now,
      sourceAtMs: null,
      reason: null,
    }
  }
  function trades([buys, sells, buy, sell, total]: Row): Reading<Trades> {
    const complete = buy !== null && sell !== null
    const r = reading<Trades>(
      buys === null
        ? null
        : {
            scope: row.pool ? "pool" : "token",
            pair: row.pool ? "0x" + "a".repeat(40) : null,
            buys,
            sells,
            buyUsd: buy?.toString() ?? null,
            sellUsd: sell?.toString() ?? null,
            totalUsd: total?.toString() ?? (complete ? String(buy + sell) : null),
            netBuyUsd: complete ? String(buy - sell) : null,
            buySharePct: sells !== null && buys + sells ? (100 * buys) / (buys + sells) : null,
          },
      row.pool ? "dex" : "binance",
    )
    return !complete && r.data ? { ...r, state: "partial", reason: "no_trade_breakdown" } : r
  }
  const sale = reading<Sale>(
    row.source === "dex"
      ? null
      : {
          platform: row.source === "pump" ? "Pump.fun" : row.source === "four" ? "Four.meme" : "Flap",
          stage: row.stage,
          progressBasis: row.progress == null ? null : row.source === "flap" ? "migration" : "sold",
          progressPct: row.progress ?? null,
          estimate: !!row.estimate,
          currency: row.reserve ? (asset.chain === "solana" ? "SOL" : "BNB") : null,
          reserve: row.reserve ?? null,
          target: row.target ?? null,
        },
    row.source,
  )
  return {
    ...asset,
    sale: row.source === "dex" ? { ...sale, state: "unsupported" } : sale,
    holders: reading(row.holders, "binance"),
    launch: reading<Launch>(
      row.age === null
        ? null
        : { atMs: now - row.age * 1000, evidence: row.chainTime ? "chain" : "reference" },
      row.chainTime ? row.source : "binance",
    ),
    trades: { m5: trades(row.m5), h1: trades(row.h1) },
  }
}
