import { applyCurve, selectPool, supplement } from "./market"
import { launchToken } from "./launch"
import { expect, test } from "bun:test"
import { createMarketDemand } from "./market-demand"
import { ethereum, type Transport } from "./rpc"
import { baselines } from "./baseline"
import { Budget, dispatch, Ticker } from "./ticker"
import { createTokenDetails } from "./token-detail"

const asset = { chain: "ethereum", ca: "0x" + "a7".repeat(20) } as const
const now = 1800000000000
function setup(gate?: Promise<void>, empty = false, liquidity = 2000) {
  const calls: string[] = []
  const send: Transport = async (url, init) => {
    calls.push(url)
    if (url.includes("geckoterminal")) return new Response(null, { status: 503 })
    if (url === ethereum) {
      const method = (await new Request(url, init).json()).method
      return Response.json({
        jsonrpc: "2.0",
        id: 1,
        result:
          method === "eth_chainId"
            ? "0x1"
            : method === "eth_getCode"
              ? "0x6080"
              : "0x" + "12".padStart(64, "0"),
      })
    }
    if (url.includes("dexscreener")) {
      await gate
      return Response.json(
        empty
          ? []
          : [
              {
                chainId: asset.chain,
                pairAddress: "0x" + "cd".repeat(20),
                dexId: "uniswap",
                baseToken: { address: asset.ca, symbol: "ABC" },
                quoteToken: { address: "0x" + "01".repeat(20), symbol: "WETH" },
                liquidity: { usd: liquidity },
                priceUsd: "2",
                marketCap: 20000,
              },
            ],
      )
    }
    return Response.json({
      success: true,
      code: "000000",
      data: { chainId: "1", contractAddress: asset.ca, holders: "12" },
    })
  }
  const demand = createMarketDemand({ send, details: createTokenDetails(send), clock: () => now })
  return { demand, calls, send }
}

test("two clients share verification, quote and detail, idle leases stop and expire", async () => {
  const run = async (clients: number) => {
    const api = setup()
    const read = () => api.demand.lookup(asset, now)
    expect(read()?.state).toBe("checking")
    expect(api.calls).toHaveLength(0)
    await Promise.all(
      Array.from({ length: clients }, () => {
        read()
        return api.demand.poll([], now)
      }),
    )
    expect(read()?.state).toBe("loading")
    await Promise.all(
      Array.from({ length: clients }, () => {
        read()
        return api.demand.poll([], now)
      }),
    )
    expect(read()?.quote?.price).toBe("2")
    const count = api.calls.length
    await api.demand.poll([], now + 20000)
    expect(api.calls).toHaveLength(count)
    expect(api.demand.lookup(asset, now + 60000)?.state).toBe("stale")
    expect(api.demand.lookup(asset, now + 366000)?.state).toBe("checking")
    return api.calls
  }
  expect(await run(2)).toEqual(await run(1))
})

test("temporary admission is bounded and idle keys are recycled first", () => {
  const demand = createMarketDemand()
  for (let i = 0; i < 100; i++) {
    const result = demand.lookup({ ...asset, ca: "0x" + i.toString(16).padStart(40, "0") }, now)
    expect(result === null).toBe(i >= 64)
  }
  expect(demand.lookup(asset, now + 6000)).not.toBeNull()
})

test("a group joining an in-flight lookup shares price but never inherits baseline samples", async () => {
  const gate = Promise.withResolvers<void>()
  const api = setup(gate.promise)
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  const work = api.demand.poll([], now)
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: asset.chain, ok: true, status: "ok" }
  signal.checkAt = Infinity
  await api.demand.poll([signal], now)
  gate.resolve()
  await work
  await api.demand.poll([signal], now)
  expect(signal.current(now).price).toBe("2")
  expect(signal.samples).toHaveLength(0)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(1)
  await api.demand.poll([], now)
  expect(api.demand.lookup(asset, now)?.quote?.price).toBe("2")
})

test("verified tokens without pools still request details and respect backoff", async () => {
  const api = setup(undefined, true)
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  expect(api.demand.lookup(asset, now)?.detail?.holders.state).toBe("loading")
  await api.demand.poll([], now)
  expect(api.demand.lookup(asset, now)?.reason).toBe("no_pool")
  await api.demand.poll([], now + 4999)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(1)
  await api.demand.poll([], now + 5000)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(2)
})

test("signal baseline starts with its own fetch and survives view expiry", async () => {
  const api = setup()
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  await api.demand.poll([], now)
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: asset.chain, ok: true, status: "verified" }
  signal.checkAt = Infinity
  signal.events = [{ group_id: -1, message_id: 1, sent_at: now / 1000 }]
  const history = baselines(1, ":memory:")
  const job = api.demand.poll([signal], now)
  signal.persist(history, now)
  expect(history.compare(asset.ca, signal.events[0], signal.current(now), now).state).toBe("collecting")
  await job
  signal.persist(history, now)
  expect(history.compare(asset.ca, signal.events[0], signal.current(now), now).state).toBe("ready")
  expect(api.demand.counts(now + 6000)).toEqual({ signals: 1, active: 0, cached: 1 })
  expect(api.demand.counts(now + 306000)).toEqual({ signals: 1, active: 0, cached: 0 })
  history.close()
})

test("temporary starts count against the shared minute and respect cooldown", () => {
  const budget = new Budget()
  expect(Array.from({ length: 20 }, () => budget.take(now, true)).filter(Boolean)).toHaveLength(18)
  expect(Array.from({ length: 90 }, () => budget.take(now)).filter(Boolean)).toHaveLength(72)
  budget.blockedUntil = now + 61000
  expect(budget.take(now + 60000, true)).toBeFalse()
  expect(budget.take(now + 61000, true)).toBeTrue()
})

test("matching CA alone never borrows another network's signal", async () => {
  const api = setup()
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: "bsc", ok: true, status: "verified" }
  signal.checkAt = Infinity
  signal.receive(
    selectPool(
      [
        {
          chainId: "bsc",
          pairAddress: "0x" + "cd".repeat(20),
          dexId: "pancakeswap",
          baseToken: { address: asset.ca, symbol: "ABC" },
          quoteToken: { address: "0x" + "01".repeat(20), symbol: "WBNB" },
          liquidity: { usd: 2000 },
          priceUsd: "12",
        },
      ],
      asset.ca,
    ),
    now,
    now,
  )
  await api.demand.poll([signal], now)
  expect(api.demand.lookup({ ...asset, chain: "bsc" }, now)?.quote?.price).toBe("12")
  expect(api.demand.lookup(asset, now)?.quote).toBeNull()
  await api.demand.poll([signal], now)
  await api.demand.poll([signal], now)
  expect(api.demand.lookup(asset, now)?.quote?.price).toBe("2")
  expect(signal.current(now).price).toBe("12")
})

test("disconnect during a signal fetch leaves the public view alive across a bot change", async () => {
  const gate = Promise.withResolvers<void>()
  const api = setup(gate.promise)
  const first = new Ticker(asset.ca)
  first.identity = { chain: asset.chain, ok: true, status: "verified" }
  first.checkAt = Infinity
  first.events = [{ group_id: -1, message_id: 1, sent_at: now / 1000 }]
  const work = api.demand.poll([first], now)
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  gate.resolve()
  await work
  await api.demand.poll([], now)
  const next = new Ticker(asset.ca)
  next.identity = first.identity
  next.checkAt = Infinity
  await api.demand.poll([next], now)
  expect(next.current(now).price).toBe("2")
  expect(next.samples).toHaveLength(0)
  expect(next.events).toHaveLength(0)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(1)
})

test("verification errors back off and never request prices", async () => {
  let calls = 0
  const demand = createMarketDemand({
    clock: () => now,
    send: async () => {
      calls++
      throw Error("offline")
    },
  })
  demand.lookup(asset, now)
  await demand.poll([], now)
  expect(demand.lookup(asset, now)?.reason).toBe("rpc_pending")
  await demand.poll([], now + 4999)
  expect(calls).toBe(1)
  await demand.poll([], now + 5000)
  expect(calls).toBe(2)
})

test("signal starts first and at most two temporary quotes run together", async () => {
  const gate = Promise.withResolvers<void>()
  const api = setup(gate.promise)
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: asset.chain, ok: true, status: "verified" }
  signal.checkAt = Infinity
  const views = ["1", "2", "3"].map((digit) => {
    const ca = "0x" + digit.repeat(40)
    const t = new Ticker(ca, { ...asset, ca })
    t.identity = signal.identity
    t.checkAt = Infinity
    t.until = now + 6000
    return t
  })
  const pending = Array.from({ length: 5 }, () =>
    dispatch(
      [signal],
      now,
      async (url) => {
        api.calls.push(url)
        await gate.promise
        return new Response(null, { status: 503 })
      },
      { views },
    ),
  )
  expect(api.calls.filter((url) => url.includes("dexscreener")).map((url) => url.split("/").at(-1))).toEqual([
    asset.ca,
    views[0].ca,
    views[1].ca,
  ])
  gate.resolve()
  await Promise.all(pending)
})

test("partial metrics preserve the pool rejection and never expose its price or cap", async () => {
  const api = setup(undefined, false, 50)
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  api.demand.lookup(asset, now)
  await api.demand.poll([], now)
  const result = api.demand.lookup(asset, now)
  expect(result).toMatchObject({
    state: "partial",
    reason: "low_liquidity",
    detail: { holders: { data: 12 } },
  })
  expect(result?.quote?.price).toBeUndefined()
  expect(result?.quote?.cap).toBeUndefined()
})

test("signal cache cannot seed a price before pool pricing succeeds", async () => {
  for (const reason of ["price_conflict", "awaiting_price", "low_liquidity", null]) {
    const api = setup()
    const signal = new Ticker(asset.ca)
    signal.identity = { chain: asset.chain, ok: true, status: "verified" }
    signal.checkAt = Infinity
    signal.retry = now + 15000
    signal.quote = {
      chain: asset.chain,
      matched: true,
      ok: true,
      status: "verified",
      updated: now,
      market: "reference",
      reason,
      marketState: reason ? "unavailable" : "fresh",
      price: "99",
      cap: 99000,
      quoteAtMs: reason ? null : now,
      aggregate: true,
    }
    await api.demand.poll([signal], now)
    const result = api.demand.lookup(asset, now)
    expect(result?.reason).toBe(reason)
    expect(result?.quote?.price).toBeUndefined()
    expect(result?.quote?.cap).toBeUndefined()
    expect(result?.state).not.toBe("ready")
  }
})

test("two readers reuse validated curve and aggregate prices without a second upstream request", async () => {
  const mint = { chain: "solana", ca: "So" + "1".repeat(39) + "12" } as const
  const empty = selectPool([], mint.ca)
  const curve = {
    platform: "Pump.fun",
    currency: "SOL",
    reserve: 25,
    target: null,
    nativePrice: 0.000001,
    priceUsd: 0.00005,
    rate: 50,
    reserveUsd: 1250,
    progress: 60,
  }
  const token = launchToken(
    {
      code: "000000",
      success: true,
      data: [
        {
          chainId: "CT_501",
          contractAddress: mint.ca,
          symbol: "NEW",
          price: "0.00002",
          liquidity: "1100",
          marketCap: "20000",
        },
      ],
    },
    mint.chain,
    mint.ca,
  )
  for (const result of [applyCurve(empty, curve, []), supplement(empty, [], token)]) {
    const signal = new Ticker(mint.ca)
    signal.identity = { chain: mint.chain, ok: true, status: "verified" }
    signal.checkAt = now + 60000
    signal.receive(result, now, now)
    const calls: string[] = []
    const demand = createMarketDemand({
      send: async (url) => {
        calls.push(url)
        return new Response(null, { status: 503 })
      },
    })
    await demand.poll([signal], now)
    expect(signal.quote?.price).toBeDefined()
    for (const time of [now, now + 2000]) {
      expect(demand.lookup(mint, time)).toMatchObject({
        state: "ready",
        quote: { price: signal.quote?.price, quoteAtMs: now },
      })
      await demand.poll([signal], time)
    }
    expect(calls).toHaveLength(0)
    signal.receive(applyCurve(empty, { ...curve, reserveUsd: 20 }, []), now + 3000, now + 3000)
    const blocked = demand.lookup(mint, now + 3000)
    expect(blocked?.reason).toBe("low_liquidity")
    expect(blocked?.quote?.price).toBeUndefined()
    expect(blocked?.quote?.curve?.priceUsd).toBeNull()
  }
})

test("a first mention samples immediately one second into a 60s browsing backoff", async () => {
  const api = setup()
  let time = now
  let prices = 0
  const demand = createMarketDemand({
    clock: () => time,
    send: async (url, init) => {
      if (url.includes("dexscreener") && ++prices <= 4) return Response.json([])
      return api.send(url, init)
    },
  })
  demand.lookup(asset, time)
  await demand.poll([], time)
  for (const offset of [0, 5000, 20000, 50000, 51000]) {
    time = now + offset
    demand.lookup(asset, time)
    await demand.poll([], time)
  }
  expect(prices).toBe(4)
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: asset.chain, ok: true, status: "verified" }
  signal.checkAt = Infinity
  signal.events = [{ group_id: -1, message_id: 1, sent_at: time / 1000 }]
  await demand.poll([signal], time)
  expect(prices).toBe(5)
  expect(signal.samples).toHaveLength(1)
  expect(signal.samples[0].start).toBe(time)
  expect(demand.lookup(asset, time)?.quote?.price).toBe("2")
})

test("only independently resolved signal tickers expose a chain before pricing", () => {
  const signal = new Ticker(asset.ca)
  signal.identity = { ok: true, chain: asset.chain, status: "verified" }
  expect(signal.current(now)).toMatchObject({ signalChain: "ethereum", ok: false, chain: "evm" })
  const view = new Ticker(asset.ca, asset)
  view.identity = signal.identity
  expect(view.current(now)).not.toHaveProperty("signalChain")
  signal.identity = { ok: false, chain: "evm", status: "ambiguous" }
  expect(signal.current(now)).not.toHaveProperty("signalChain")
  const sol = new Ticker("So" + "1".repeat(39) + "12")
  sol.identity = { ok: true, chain: "solana", status: "verified" }
  expect(sol.current(now)).toMatchObject({ signalChain: "solana" })
})

test("a failed signal cannot impose its retry deadline on an active view", async () => {
  const api = setup()
  const signal = new Ticker(asset.ca)
  signal.identity = { chain: asset.chain, ok: true, status: "verified" }
  signal.checkAt = Infinity
  signal.receive(selectPool([], asset.ca), now, now)
  expect(signal.retry).toBe(now + 15000)
  await api.demand.poll([signal], now)
  api.demand.lookup(asset, now)
  await api.demand.poll([signal], now + 4999)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(0)
  await api.demand.poll([signal], now + 5000)
  expect(api.calls.filter((url) => url.includes("dexscreener"))).toHaveLength(1)
  expect(signal.retry).toBe(now + 15000)
})
