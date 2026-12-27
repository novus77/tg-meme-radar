import { expect, test } from "bun:test"
import { selectPool } from "./market"
import { chooseTrades, poolTrades } from "./trade-stats"
import type { Reading, TradeInput } from "./token-data"

const pair = {
  chainId: "solana",
  dexId: "raydium",
  pairAddress: "A",
  baseToken: { address: "mint", symbol: "M" },
  quoteToken: { address: "usd", symbol: "USD" },
  liquidity: { usd: 1000 },
  priceUsd: "1",
  txns: { m5: { buys: 9, sells: 1 }, h1: { buys: 20, sells: 0 } },
  volume: { m5: 100, h1: 200 },
}

function quote(raw: unknown = pair) {
  const result = selectPool([raw], "mint")
  if (result.reason !== null) throw Error(result.reason)
  return { ...result.fields, ok: true, chain: "solana", status: "", market: "", updated: 100, quoteAtMs: 98 }
}

function token(fields: Partial<TradeInput>): Reading<TradeInput> {
  return {
    source: "binance",
    state: "ready",
    reason: null,
    fetchedAtMs: 120,
    sourceAtMs: 110,
    data: {
      scope: "token",
      pair: null,
      buys: null,
      sells: null,
      buyUsd: null,
      sellUsd: null,
      totalUsd: null,
      ...fields,
    },
  }
}

test("R4 never mix scopes", () => {
  const pool = poolTrades(quote(), "m5")
  const result = chooseTrades(token({ buys: 84, sells: 36, buyUsd: "12600", sellUsd: "7200" }), pool)
  expect(result).toMatchObject({
    source: "binance",
    fetchedAtMs: 120,
    sourceAtMs: 110,
    data: { scope: "token", pair: null, totalUsd: "19800", netBuyUsd: "5400", buySharePct: 70 },
  })
  expect(result.data!.buys! + result.data!.sells!).toBe(120)
  expect(chooseTrades(token({}), pool)).toMatchObject({
    source: "dex",
    fetchedAtMs: 98,
    sourceAtMs: null,
    state: "partial",
    data: {
      scope: "pool",
      pair: "A",
      buys: 9,
      sells: 1,
      totalUsd: "100",
      buyUsd: null,
      sellUsd: null,
      netBuyUsd: null,
      buySharePct: 90,
    },
  })
})

test("zero, one-sided and total-only aggregates keep their scope", () => {
  const pool = poolTrades(quote(), "m5")
  expect(chooseTrades(token({ buys: 0, sells: 0, buyUsd: "0", sellUsd: "0" }), pool).data).toMatchObject({
    totalUsd: "0",
    netBuyUsd: "0",
    buySharePct: null,
  })
  expect(chooseTrades(token({ sells: 0, buyUsd: "0" }), pool)).toMatchObject({
    state: "partial",
    data: { sells: 0, buys: null, buySharePct: null, sellUsd: null, totalUsd: null, netBuyUsd: null },
  })
  expect(chooseTrades(token({ totalUsd: "0" }), pool).data).toMatchObject({
    buys: null,
    sells: null,
    totalUsd: "0",
    pair: null,
  })
})

test("exact decimal differences and strict conflict limits preserve reported values", () => {
  const pool = poolTrades(quote(), "m5")
  const amounts = (buyUsd: string, sellUsd: string, totalUsd: string | null = null) =>
    chooseTrades(token({ buyUsd, sellUsd, totalUsd, buys: 1, sells: 1 }), pool)
  expect(amounts("9007199254740993.1", "9007199254740993.100000001").data).toMatchObject({
    netBuyUsd: "-0.000000001",
    totalUsd: "18014398509481986.200000001",
  })
  expect(amounts("0.1", "0.2", "1.30").data).toMatchObject({ netBuyUsd: "-0.1", totalUsd: "1.30" })
  expect(amounts("100", "102", "200").data?.netBuyUsd).toBe("-2")
  expect(amounts("100", "102.00001", "200")).toMatchObject({
    state: "conflict",
    reason: "amount_conflict",
    data: { buyUsd: "100", sellUsd: "102.00001", totalUsd: "200", netBuyUsd: null, buySharePct: 50 },
  })
})

test("timeout falls back independently by window and pool changes replace the group", () => {
  const q = quote()
  const timeout: Reading<TradeInput> = {
    ...token({}),
    data: null,
    state: "error",
    reason: "timeout",
    fetchedAtMs: null,
  }
  expect(chooseTrades(token({ buys: 1 }), poolTrades(q, "m5")).source).toBe("binance")
  expect(chooseTrades(timeout, poolTrades(q, "h1"))).toMatchObject({
    source: "dex",
    data: { pair: "A", buys: 20, sells: 0, totalUsd: "200", buySharePct: 100 },
  })
  const next = quote({
    ...pair,
    pairAddress: "B",
    txns: { m5: false, h1: { sells: 2, buys: -1 } },
    volume: { h1: 1.2e-8 },
  })
  expect(poolTrades(next, "m5").data).toBeNull()
  expect(poolTrades(next, "h1").data).toMatchObject({
    pair: "B",
    buys: null,
    sells: 2,
    totalUsd: "0.000000012",
  })
  expect(chooseTrades(timeout, poolTrades(next, "m5")).state).toBe("error")
  expect(poolTrades({ ...q, stale: true, checked: 300 }, "m5")).toMatchObject({
    state: "stale",
    fetchedAtMs: 98,
  })
})

test("only eligible base pools supply counts and volume", () => {
  expect(selectPool([pair], "usd").reason).toBe("no_pool")
  expect(selectPool([pair], "mint", undefined, [], "ethereum").reason).toBe("no_pool")
  expect(selectPool([{ ...pair, liquidity: { usd: 999 } }], "mint").reason).toBe("low_liquidity")
  const q = quote()
  for (const change of [
    { aggregate: true },
    { pair: undefined },
    { reason: "price_conflict" },
    { reason: "low_liquidity" },
  ])
    expect(poolTrades({ ...q, ...change }, "m5").data).toBeNull()
})

test("a stale amount conflict preserves both warnings", () => {
  const stale = token({ buyUsd: "10", sellUsd: "5", totalUsd: "100" })
  stale.state = "stale"
  const result = chooseTrades(stale, poolTrades(quote(), "m5"))
  expect(result).toMatchObject({ state: "stale", reason: "amount_conflict", data: { netBuyUsd: null } })
})
