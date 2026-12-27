import { expect, test } from "bun:test"
import { fetchLaunch, fetchTokenMetrics, resetLaunchCache } from "./launch"
import type { Transport } from "./rpc"
import { fetchMarket } from "./market"

const now = 1800000000000
const ca = "0x" + "Ab".repeat(20)
const eth = { chain: "ethereum", ca } as const
const row = {
  chainId: "1",
  contractAddress: ca.toLowerCase(),
  symbol: "X",
  liquidity: "1",
  createTime: now - 100,
}
const response = (data: unknown) => Response.json({ success: true, code: "000000", data })

function fixture(data: unknown, rows = [row]) {
  const urls: URL[] = []
  const send: Transport = async (url) => {
    urls.push(new URL(url))
    return response(url.includes("/search/") ? rows : data)
  }
  return { send, urls }
}

test("R3 platform time is labelled", async () => {
  const value = await fetchTokenMetrics(eth, fixture({ launchTime: String(now - 1), progress: 30 }).send, now)
  expect(value.launch).toMatchObject({
    data: { atMs: now - 1, evidence: "reference" },
    sourceAtMs: null,
    fetchedAtMs: now,
  })
  expect(value.sale.state).toBe("unsupported")
  for (const launchTime of [undefined, 0, -1, now / 1000, now + 1, 1e17, "bad"]) {
    expect((await fetchTokenMetrics(eth, fixture({ launchTime }).send, now)).launch.data).toBeNull()
  }
})

test("R4 absent versus zero", async () => {
  for (const holders of ["1286", "0", 0, "", null, "1.5", -1, "9007199254740992", "1e2", " 1"]) {
    const value = await fetchTokenMetrics(eth, fixture({ holders, count5mBuy: holders }).send, now)
    const expected = holders === "1286" ? 1286 : holders === "0" || holders === 0 ? 0 : null
    expect(value.holders.data).toBe(expected)
    expect(value.trades.m5.data?.buys ?? null).toBe(expected)
  }
})

test("windows retain partial directions, explicit zero and decimal precision", async () => {
  const api = fixture({
    holders: 10,
    count5mSell: "0",
    volume5mBuy: "0.000000000000001234",
    volume5mSellBinance: "7",
    count1hBuy: "2",
    count1hSell: "0",
    volume1hBuy: "7",
    volume1hSell: 0,
    volume1h: "7",
  })
  const value = await fetchTokenMetrics(eth, api.send, now)
  expect(value.trades.m5).toMatchObject({
    state: "partial",
    data: {
      scope: "token",
      pair: null,
      buys: null,
      sells: 0,
      buyUsd: "0.000000000000001234",
      sellUsd: null,
      totalUsd: null,
    },
  })
  expect(value.trades.h1).toMatchObject({
    state: "ready",
    data: { buys: 2, sells: 0, buyUsd: "7", sellUsd: "0", totalUsd: "7" },
  })
  expect(value.holders.data).toBe(10)
})

test("exact chain and CA required for search and dynamic echoes", async () => {
  for (const rows of [[], [{ ...row, contractAddress: "other" }], [{ ...row, chainId: "56" }]]) {
    expect((await fetchTokenMetrics(eth, fixture({ holders: 9 }, rows).send, now)).holders.data).toBeNull()
  }
  for (const echo of [{ chainId: "56" }, { contractAddress: "other" }]) {
    expect((await fetchTokenMetrics(eth, fixture({ ...echo, holders: 9 }).send, now)).holders.data).toBeNull()
  }
  const solo = fixture({ ...row, holders: 2 }, [])
  expect((await fetchTokenMetrics(eth, solo.send, now)).holders.data).toBe(2)
})

test("three chain mappings and shared in-flight and recent results", async () => {
  for (const chain of ["bsc", "solana", "ethereum"] as const) {
    const chainId = { bsc: "56", solana: "CT_501", ethereum: "1" }[chain]
    const api = fixture({ holders: 4, progress: "0", count5mBuy: "1" }, [
      { ...row, chainId, contractAddress: ca },
    ])
    const [quote, detail] = await Promise.all([
      fetchLaunch(chain, ca, api.send, now),
      fetchTokenMetrics({ chain, ca }, api.send, now),
    ])
    expect(quote?.activity?.buys5m).toBe(1)
    expect(detail.holders.data).toBe(4)
    if (chain !== "ethereum") expect(detail.sale.data?.progressPct).toBe(0)
    expect((await fetchTokenMetrics({ chain, ca }, api.send, now + 1)).holders.fetchedAtMs).toBe(now)
    expect(
      api.urls.map((url) => url.searchParams.get("chainIds") ?? url.searchParams.get("chainId")),
    ).toEqual([chainId, chainId])
    if (chain === "solana")
      expect(
        (await fetchTokenMetrics({ chain, ca: ca.toLowerCase() }, api.send, now)).holders.data,
      ).toBeNull()
  }
})

test("10 detail groups inside 30 total per rolling minute", async () => {
  const api = fixture({})
  for (let i = 0; i < 11; i++) await fetchTokenMetrics({ ...eth, ca: ca + i }, api.send, now)
  expect(api.urls.length).toBe(20)
  resetLaunchCache(api.send)
  expect((await fetchTokenMetrics(eth, api.send, now)).holders.state).toBe("limited")
  for (let i = 0; i < 21; i++) await fetchLaunch("bsc", ca + i, api.send, now)
  expect(api.urls.length).toBe(60)
  expect((await fetchTokenMetrics(eth, api.send, now + 59999)).holders.state).toBe("limited")
  await fetchTokenMetrics(eth, api.send, now + 60000)
  expect(api.urls.length).toBe(62)
})

test("timeout and shared 429 cooldown", async () => {
  const timeout: Transport = async () => {
    throw new DOMException("timeout", "TimeoutError")
  }
  expect((await fetchTokenMetrics(eth, timeout, now)).holders).toMatchObject({
    state: "error",
    fetchedAtMs: null,
  })
  const calls: string[] = []
  const send: Transport = async (url) => {
    calls.push(url)
    return new Response(null, { status: 429, headers: { "Retry-After": "90" } })
  }
  expect((await fetchTokenMetrics(eth, send, now)).holders.state).toBe("limited")
  resetLaunchCache(send)
  await fetchLaunch("bsc", ca, send, now + 89999)
  expect(calls.length).toBe(2)
  await fetchLaunch("bsc", ca, send, now + 90000)
  expect(calls.length).toBe(4)
})

test("ordinary ETH pool remains independent of on-demand low-liquidity metrics", async () => {
  const api = fixture({ holders: "1286", liquidity: "1" })
  const send: Transport = async (url, init) => {
    if (url.includes("geckoterminal")) return Response.json({ data: [] })
    if (url.includes("dexscreener"))
      return Response.json([
        {
          chainId: "ethereum",
          pairAddress: "0x" + "cd".repeat(20),
          dexId: "uniswap",
          baseToken: { address: ca, symbol: "X" },
          quoteToken: { address: "0x" + "01".repeat(20), symbol: "WETH" },
          liquidity: { usd: 2000 },
          priceUsd: "2",
          marketCap: 20000,
        },
      ])
    return api.send(url, init)
  }
  const quote = await fetchMarket(
    ca.toLowerCase(),
    undefined,
    { chain: "ethereum", ok: true, status: "ETH" },
    send,
  )
  expect(quote).toMatchObject({ reason: null, fields: { price: "2" } })
  expect(api.urls).toHaveLength(0)
  expect((await fetchTokenMetrics(eth, send, now)).holders.data).toBe(1286)
  expect(api.urls).toHaveLength(2)
})

test("a failed dynamic request retains the quote and a failed search cannot authenticate anonymous data", async () => {
  const quoteOnly: Transport = async (url) =>
    url.includes("/search/") ? response([row]) : new Response(null, { status: 503 })
  const [quote, detail] = await Promise.all([
    fetchLaunch("ethereum", ca, quoteOnly, now),
    fetchTokenMetrics(eth, quoteOnly, now),
  ])
  expect(quote?.symbol).toBe("X")
  expect(detail.holders.state).toBe("error")
  const anonymous: Transport = async (url) =>
    url.includes("/search/") ? new Response(null, { status: 503 }) : response({ holders: 3 })
  expect((await fetchTokenMetrics(eth, anonymous, now)).holders.data).toBeNull()
})

test("detail cache expires at 20 seconds and reuses EVM case variants", async () => {
  const api = fixture({ holders: 0 })
  await fetchTokenMetrics(eth, api.send, now)
  await fetchLaunch(eth.chain, ca.toLowerCase(), api.send, now + 19999)
  expect(api.urls).toHaveLength(2)
  expect((await fetchTokenMetrics(eth, api.send, now + 20000)).holders.fetchedAtMs).toBe(now + 20000)
  expect(api.urls).toHaveLength(4)
})

test("reset discards recent results and isolates late responses from new pending and completed requests", async () => {
  const requests: ReturnType<typeof Promise.withResolvers<Response>>[] = []
  const send: Transport = async (url) => {
    if (url.includes("/search/")) return response([row])
    const request = Promise.withResolvers<Response>()
    requests.push(request)
    return request.promise
  }
  const first = fetchTokenMetrics(eth, send, now)
  resetLaunchCache(send)
  const second = fetchTokenMetrics(eth, send, now + 1)
  resetLaunchCache(send)
  const current = fetchTokenMetrics(eth, send, now + 2)
  expect(requests).toHaveLength(3)
  requests[0].resolve(response({ holders: 1 }))
  await first
  const joined = fetchTokenMetrics(eth, send, now + 3)
  requests[2].resolve(response({ holders: 3 }))
  expect((await current).holders.data).toBe(3)
  expect((await joined).holders.data).toBe(3)
  requests[1].resolve(response({ holders: 2 }))
  await second
  expect((await fetchTokenMetrics(eth, send, now + 4)).holders.data).toBe(3)
  resetLaunchCache(send)
  const fresh = fetchTokenMetrics(eth, send, now + 5)
  expect(requests).toHaveLength(4)
  requests[3].resolve(response({ holders: 4 }))
  expect((await fresh).holders.data).toBe(4)
})
