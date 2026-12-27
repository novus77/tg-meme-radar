import { test, expect } from "bun:test"
import { createTokenDetails } from "./token-detail"
import type { Transport } from "./rpc"
import type { Quote } from "./ranking"

const now = 1800000000000
const asset = { chain: "ethereum", ca: "0x" + "b".repeat(40) } as const
const quote: Quote = {
  chain: asset.chain,
  ok: true,
  status: "已确认",
  updated: now,
  market: "主池",
  pair: "A",
  volume: 45,
}
const result = (holders: string) =>
  Response.json({
    success: true,
    code: "000000",
    data: {
      chainId: "1",
      contractAddress: asset.ca,
      holders,
      launchTime: now - 100000,
      count5mBuy: "0",
      count5mSell: "2",
    },
  })

test("R5 single flight and fair budget, no lease no polling", async () => {
  const urls: string[] = []
  const send: Transport = async (url) => {
    urls.push(url)
    return result("12")
  }
  const details = createTokenDetails(send)
  await details.poll(now)
  expect(urls.length).toBe(0)
  const tasks = Array.from({ length: 15 }, (_, i) => {
    details.read(asset, quote, now + i)
    return details.poll(now + i)
  })
  await Promise.all(tasks)
  expect(urls.length).toBe(2)
  const d = details.read(asset, quote, now + 100)
  expect(d?.holders.data).toBe(12)
  expect(d?.trades.m5.data?.buys).toBe(0)
  expect(d?.trades.h1.data).toBeNull()
  expect(details.read(asset, { ...quote, ok: false }, now + 101)).toBeNull()
  expect(details.read({ ...asset, chain: "bsc" }, quote, now + 101)).toBeNull()
  await details.poll(now + 20100)
  expect(urls.length).toBe(2)
  details.read(asset, quote, now + 21000)
  await details.poll(now + 21000)
  expect(urls.length).toBe(4)
})
test("R5 old session completing after reset is discarded", async () => {
  const gate = Promise.withResolvers<void>()
  const details = createTokenDetails(async () => {
    await gate.promise
    return result("99")
  })
  details.read(asset, quote, now)
  const pending = details.poll(now)
  details.reset()
  gate.resolve()
  await pending
  expect(details.read(asset, quote, now + 1)?.holders.data).toBeNull()
})
test("R5 independent expiry, stale results retain original clock, pool changes atomically", async () => {
  const details = createTokenDetails(async () => result("12"))
  const original = { ...quote, hour: 23 }
  details.read(asset, original, now)
  await details.poll(now)
  const later = details.read(
    asset,
    { ...original, pair: "B", volume: undefined, hour: 0, quoteAtMs: now + 61000 },
    now + 61000,
  )!
  expect(later.trades.m5.state).toBe("stale")
  expect(later.trades.h1.data).toMatchObject({ pair: "B", totalUsd: "0" })
  expect(later.holders.state).toBe("ready")
  const expired = details.read(asset, quote, now + 181000)!
  expect(expired.holders.state).toBe("stale")
  expect(expired.holders.fetchedAtMs).toBe(now)
  details.prune(new Map())
  expect(details.read(asset, quote, now + 181000)?.holders.data).toBeNull()
})

const four = { ...asset, chain: "bsc" } as const
const bscQuote: Quote = {
  ...quote,
  chain: "bsc",
  pair: undefined,
  price: "1",
  curve: {
    platform: "Four.meme",
    progress: 12,
    reserve: 1,
    target: 2,
    currency: "BNB",
    nativePrice: 1,
    priceUsd: 1,
    rate: 1,
    reserveUsd: 1,
  },
}
function state(done = 0n) {
  const fields = [
    2n,
    0x5c952063c7fc8610ffdb798152d69f0b9550762bn,
    0n,
    0n,
    0n,
    0n,
    1799900000n,
    250n,
    1000n,
    0n,
    0n,
    done,
  ]
  return "0x" + fields.map((n) => n.toString(16).padStart(64, "0")).join("")
}
test("chain evidence overrides a conflicting reference, stops curve quotes after migration", async () => {
  let done = 0n
  const details = createTokenDetails(async (url, init) => {
    if (init.method === "POST")
      return Response.json({ result: String(init.body).includes("1f69565f") ? state(done) : "0x" })
    return Response.json({
      code: "000000",
      data: { chainId: "56", contractAddress: four.ca, progress: 13, launchTime: now - 5000 },
    })
  })
  details.read(four, bscQuote, now)
  await details.poll(now)
  const first = details.read(four, bscQuote, now + 100)!
  expect(first.sale.data?.progressPct).toBe(75)
  expect(first.sale.reason).toBe("progress_conflict")
  expect(first.launch.reason).toBe("time_conflict")
  done = 1n
  details.read(four, bscQuote, now + 15000)
  await details.poll(now + 15000)
  expect(details.read(four, bscQuote, now + 15001)?.sale.data?.stage).toBe("migrated")
  const visible = details.visibleQuote(four.ca, bscQuote)
  expect(visible.price).toBeUndefined()
  expect(visible.curve).toBeUndefined()
  expect(visible.ok).toBe(true)
  const aggregate = details.visibleQuote(four.ca, {
    ...bscQuote,
    curve: undefined,
    progress: 25,
    market: "发行进度 25% · 聚合报价",
  })
  expect(aggregate.market).toBe("聚合报价")
  expect(aggregate.progress).toBeNull()
  expect(details.visibleQuote(four.ca, quote)).toEqual(quote)
})
test("fresh platform reference replaces expired on-chain values without copying reserves", async () => {
  let offline = false
  const details = createTokenDetails(async (url, init) => {
    if (init.method === "POST")
      return offline
        ? new Response(null, { status: 503 })
        : Response.json({ result: String(init.body).includes("1f69565f") ? state() : "0x" })
    return Response.json({ code: "000000", data: { chainId: "56", contractAddress: four.ca, progress: 13 } })
  })
  details.read(four, bscQuote, now)
  await details.poll(now)
  offline = true
  details.read(four, bscQuote, now + 46000)
  await details.poll(now + 46000)
  const sale = details.read(four, bscQuote, now + 46001)?.sale
  expect(sale?.source).toBe("binance")
  expect(sale?.data).toMatchObject({ progressBasis: "reference", progressPct: 13, reserve: null })
})
test("429 RPC pauses calls without blocking metrics", async () => {
  let calls = 0
  const details = createTokenDetails(async (url, init) => {
    if (init.method !== "POST")
      return Response.json({
        code: "000000",
        data: { chainId: "56", contractAddress: four.ca, holders: "0" },
      })
    calls++
    return new Response(null, { status: 429, headers: { "retry-after": "120" } })
  })
  details.read(four, bscQuote, now)
  await details.poll(now)
  expect(calls).toBe(1)
  const d = details.read(four, bscQuote, now + 70000)!
  expect(d.holders.data).toBe(0)
  expect(d.sale.state).toBe("limited")
  await details.poll(now + 70000)
  expect(calls).toBe(1)
})

test("an unverified platform progress zero does not infer an active sale", async () => {
  const details = createTokenDetails(async (url, init) =>
    init.method === "POST"
      ? new Response(null, { status: 503 })
      : Response.json({
          code: "000000",
          data: { chainId: "56", contractAddress: four.ca, progress: "0", holders: 123 },
        }),
  )
  const pooled = { ...quote, chain: "bsc" }
  details.read(four, pooled, now)
  await details.poll(now)
  const d = details.read(four, pooled, now + 1)!
  expect(d.sale.data).toBeNull()
  expect(d.holders.data).toBe(123)
})

test("prune keeps only the verified full asset key", async () => {
  const details = createTokenDetails(async () => result("12"))
  details.read(asset, quote, now)
  await details.poll(now)
  details.prune(new Map([["ethereum:" + asset.ca, quote]]))
  expect(details.read(asset, quote, now)?.holders.data).toBe(12)
  details.prune(new Map([["bsc:" + asset.ca, bscQuote]]))
  expect(details.read(asset, quote, now)?.holders.data).toBeNull()
})
