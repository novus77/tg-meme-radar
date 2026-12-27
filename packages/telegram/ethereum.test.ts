import { expect, test } from "bun:test"
import { z } from "zod"
import { baselines } from "./baseline"
import { chainFor, identify, identifyAsset, selectPool } from "./market"
import { rank, retainQuote, type Quote } from "./ranking"
import { referencePools } from "./reference"
import { bsc, ethereum, sol, type Transport } from "./rpc"
import { parsePanel, parsePool, projectPanel } from "./sidepanel"
import { options } from "./stats"
import { openStore } from "./store"
import { dispatch, Ticker } from "./ticker"

const ca = "0x" + "ab".repeat(20)
const mixed = "0x" + "Ab".repeat(20)
const pair = "0x" + "cd".repeat(20)
const eth = {
  chainId: "ethereum",
  pairAddress: pair,
  dexId: "uniswap",
  baseToken: { address: mixed, symbol: "ETHEREUM" },
  quoteToken: { address: "0x" + "01".repeat(20), symbol: "WETH" },
  liquidity: { usd: 2000 },
  priceUsd: "2",
  marketCap: 20000,
}
const bnb = {
  ...eth,
  chainId: "bsc",
  baseToken: { address: ca, symbol: "BSC" },
  priceUsd: "8",
  liquidity: { usd: 8000 },
}
const ref = (network: string, price: string) => ({
  attributes: { address: "0x" + "cD".repeat(20), reserve_in_usd: "3000", base_token_price_usd: price },
  relationships: { base_token: { data: { id: network + "_" + mixed } } },
})
const time = 1800000000000

test("EVM pool selection requires an unambiguous base token and same-network reference", () => {
  expect(chainFor(ca)).toBe("evm")
  expect(selectPool([eth], ca).fields).toMatchObject({ price: "2", pair })
  expect(selectPool([bnb], ca).fields?.price).toBe("8")
  expect(selectPool([eth, bnb], ca).fields).toBeUndefined()
  expect(selectPool([{ ...eth, baseToken: eth.quoteToken, quoteToken: eth.baseToken }], ca).reason).toBe(
    "no_pool",
  )
  const refs = referencePools({ data: [ref("bsc", "8"), ref("eth", "2")] }, "ethereum", ca)
  expect(refs).toHaveLength(1)
  expect(selectPool([eth], ca, undefined, refs).fields?.quality).toBe("双源价格一致")
  expect(selectPool([bnb], ca, undefined, refs).fields?.quality).toBe("单源参考")
  expect(
    selectPool([eth], ca, undefined, referencePools({ data: [ref("eth", "3")] }, "ethereum", ca)).reason,
  ).toBe("price_conflict")
})

test("Ethereum is a workbench filter only, ambiguous or repeated parameters are rejected", () => {
  const parse = (q: string) => options(new URL("http://localhost/?" + q))
  expect(parse("chain=ethereum&window=15&group=-1")).toEqual({
    chain: "ethereum",
    window: 15,
    selected: [-1],
  })
  for (const q of ["chain=eth", "chain=evm", "chain=ethereum&chain=bsc", "chain=ethereum&window=30"])
    expect(parse(q)).toBeUndefined()
  expect(parsePanel(new URLSearchParams("view=boards&window=5&chain=ethereum"))).toBeUndefined()
  expect(parsePool(new URLSearchParams({ chain: "ethereum", pair }))).toBeUndefined()
})

type Probe = "timeout" | "token" | "empty" | "offline" | "wrong" | "malformed"

function upstream(bscState: Probe, ethState: Probe, pools = [bnb, eth]) {
  const urls: string[] = []
  const calls: string[] = []
  const send: Transport = async (url, init) => {
    urls.push(url)
    if (url.startsWith("https://api.dexscreener.com/")) return Response.json(pools)
    if (url.startsWith("https://api.geckoterminal.com/"))
      return Response.json({ data: [ref("eth", "2"), ref("bsc", "8")] })
    if (url !== bsc && url !== ethereum) throw Error("unexpected network")
    const state = url === bsc ? bscState : ethState
    const request = z
      .object({ method: z.string(), params: z.array(z.unknown()) })
      .parse(await new Request(url, init).json())
    calls.push(request.method + "/" + JSON.stringify(request.params))
    if (state === "timeout") throw new DOMException("timeout", "TimeoutError")
    if (state === "offline") throw Error("offline")
    const result = (value: string) => Response.json({ jsonrpc: "2.0", id: 1, result: value })
    if (request.method === "eth_chainId")
      return result(state === "wrong" ? "0x5" : url === bsc ? "0x38" : "0x1")
    if (request.method === "eth_getCode") return result(state === "empty" ? "0x" : "0x6080")
    if (request.method !== "eth_call") throw Error("unexpected RPC method")
    return result(state === "malformed" ? "0x1" : "0x" + "12".padStart(64, "0"))
  }
  return { send, urls, calls }
}

test("explicit assets verify only the requested deployment while bare addresses stay ambiguous", async () => {
  for (const chain of ["ethereum", "bsc"] as const) {
    const api = upstream("token", "token")
    expect(await identifyAsset({ chain, ca: mixed }, api.send)).toMatchObject({ chain, ok: true })
    expect(new Set(api.urls)).toEqual(new Set([chain === "ethereum" ? ethereum : bsc]))
    expect(api.calls).toEqual([
      "eth_chainId/[]",
      'eth_getCode/["' + ca + '","latest"]',
      'eth_call/[{"to":"' + ca + '","data":"0x18160ddd"},"latest"]',
      'eth_call/[{"to":"' + ca + '","data":"0x313ce567"},"latest"]',
    ])
  }
  expect(await identify(ca, upstream("token", "token").send)).toMatchObject({ chain: "evm", ok: false })
})

test("missing code, wrong network, timeout and invalid token responses never trigger fallback", async () => {
  for (const state of ["empty", "wrong", "timeout", "malformed"] as const) {
    const api = upstream("token", state)
    expect(await identifyAsset({ chain: "ethereum", ca }, api.send)).toMatchObject({
      chain: "ethereum",
      ok: false,
    })
    expect(new Set(api.urls)).toEqual(new Set([ethereum]))
  }
})

test("explicit Solana requires an initialized mint and preserves address case", async () => {
  const mint = "So11111111111111111111111111111111111111112"
  const api = upstream("token", "token")
  expect((await identifyAsset({ chain: "solana", ca }, api.send)).ok).toBeFalse()
  expect((await identifyAsset({ chain: "bsc", ca: mint }, api.send)).ok).toBeFalse()
  expect(api.urls).toHaveLength(0)
  for (const type of ["account", "mint"]) {
    const result = await identifyAsset({ chain: "solana", ca: mint }, async (url, init) => {
      expect(url).toBe(sol)
      expect(await new Request(url, init).json()).toMatchObject({
        method: "getAccountInfo",
        params: [mint, { encoding: "jsonParsed", commitment: "confirmed" }],
      })
      return Response.json({
        result: {
          value: {
            owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            data: { parsed: { type, info: { isInitialized: true } } },
          },
        },
      })
    })
    expect(result).toMatchObject({ chain: "solana", ok: type === "mint" })
  }
})

test("dispatch checks both RPCs before querying the verified network and isolates reference caches", async () => {
  for (const chain of ["ethereum", "bsc"]) {
    const t = new Ticker(ca)
    expect(t.current(time)).toMatchObject({ chain: "evm", ok: false })
    const api = chain === "ethereum" ? upstream("empty", "token") : upstream("token", "empty")
    await dispatch([t], time, api.send)
    expect(t.current(time)).toMatchObject({ chain: "evm", ok: false })
    expect(api.calls.filter((s) => s.startsWith("eth_chainId"))).toHaveLength(2)
    expect(api.calls.filter((s) => s.startsWith("eth_getCode"))).toHaveLength(2)
    expect(api.calls).toContain('eth_call/[{"to":"' + ca + '","data":"0x18160ddd"},"latest"]')
    expect(api.calls).toContain('eth_call/[{"to":"' + ca + '","data":"0x313ce567"},"latest"]')
    await dispatch([t], time + 200, api.send)
    expect(api.urls).toContain("https://api.dexscreener.com/token-pairs/v1/" + chain + "/" + ca)
    const network = chain === "ethereum" ? "eth" : "bsc"
    expect(api.urls).toContain(
      "https://api.geckoterminal.com/api/v2/networks/" + network + "/tokens/" + ca + "/pools",
    )
    expect(t.current(Date.now())).toMatchObject({
      chain,
      ok: true,
      pair,
      quality: "双源价格一致",
      price: chain === "ethereum" ? "2" : "8",
    })
  }
})

test("two contracts, an inconclusive RPC or no contract never authorize a market request", async () => {
  for (const states of [
    ["token", "token"],
    ["empty", "empty"],
    ["token", "offline"],
    ["offline", "token"],
    ["wrong", "token"],
    ["token", "malformed"],
    ["malformed", "empty"],
    ["empty", "malformed"],
  ] as const) {
    const t = new Ticker(ca)
    expect(t.current(time).chain).toBe("evm")
    const api = upstream(states[0], states[1])
    await dispatch([t], time, api.send)
    await dispatch([t], time + 200, api.send)
    expect(t.current(time)).toMatchObject({ chain: "evm", ok: false })
    expect(t.current(time).price).toBeUndefined()
    expect(api.urls.every((url) => url === bsc || url === ethereum)).toBeTrue()
    if (states[0] === "token" && states[1] === "malformed") {
      expect(t.current(time).status).toContain("两链均有合约")
      expect(api.calls.some((call) => call.startsWith("eth_call"))).toBeFalse()
    }
    expect(t.samples).toHaveLength(0)
  }
})

test("ETH without a matching base stays pending, shallow liquidity keeps identity and drops price", async () => {
  const address = "0x" + "77".repeat(20)
  for (const thin of [false, true]) {
    const t = new Ticker(address)
    expect(t.current(time).chain).toBe("evm")
    const source = thin ? { ...eth, liquidity: { usd: 999 } } : bnb
    const api = upstream("empty", "token", [{ ...source, baseToken: { ...source.baseToken, address } }])
    await dispatch([t], time, api.send)
    await dispatch([t], time + 200, api.send)
    expect(t.current(time)).toMatchObject({
      ok: thin,
      chain: thin ? "ethereum" : "evm",
      reason: thin ? "low_liquidity" : "no_pool",
    })
    expect(t.current(time).price).toBeUndefined()
    expect(t.samples).toHaveLength(0)
  }
})

test("an initially unavailable RPC can recover and seed a first quote within the first minute", async () => {
  const address = "0x" + "21".repeat(20)
  const t = new Ticker(address)
  const now = Date.now()
  t.events = [{ group_id: -1, message_id: 1, sent_at: Math.floor(now / 1000) }]
  await dispatch([t], now, upstream("offline", "token").send)
  expect(t.current(now)).toMatchObject({ chain: "evm", ok: false })
  expect(t.checkAt).toBeLessThan(now + 60000)
  const api = upstream("empty", "token", [{ ...eth, baseToken: { ...eth.baseToken, address } }])
  await dispatch([t], t.checkAt, api.send)
  expect(t.identity).toMatchObject({ chain: "ethereum", ok: true })
  await dispatch([t], Date.now(), api.send)
  const db = baselines(1, ":memory:")
  t.persist(db, Date.now())
  expect(db.compare(address, t.events[0], t.current(Date.now()), Date.now()).state).toBe("ready")
  db.close()
})

test("ticker, stale quote and SQLite first samples cannot follow a CA to another network", () => {
  const t = new Ticker(ca)
  const db = baselines(1, ":memory:")
  t.events = [{ group_id: -1, message_id: 1, sent_at: time / 1000 }]
  t.identity = { ok: true, status: "BSC", chain: "bsc" }
  t.receive(selectPool([bnb], ca), time, time + 1)
  t.persist(db, time + 2)
  const prior = t.current(time + 3)
  expect(db.compare(ca, t.events[0], prior, time + 3).state).toBe("ready")
  const next = { ...prior, chain: "ethereum", reason: "timeout", price: undefined }
  expect(retainQuote(prior, next).price).toBeUndefined()
  t.identity = { ok: true, status: "ETH", chain: "ethereum" }
  expect(t.current(time + 4)).toMatchObject({ chain: "evm", ok: false })
  expect(t.current(time + 4).price).toBeUndefined()
  t.receive(selectPool([eth], ca), time + 5, time + 6)
  const current = t.current(time + 7)
  expect(current).toMatchObject({ chain: "ethereum", ok: true, price: "2", poolChangedAtMs: null })
  expect(db.compare(ca, t.events[0], current, time + 7).state).toBe("collecting")
  t.persist(db, time + 8)
  expect(db.compare(ca, t.events[0], current, time + 8)).toMatchObject({
    state: "ready",
    changePct: 0,
    price: "2",
  })
  expect(db.compare(ca, t.events[0], prior, time + 8)).toMatchObject({ state: "ready", price: "8" })
  db.close()
})

test("rank uses verified networks for all boards, pending counts, recent signals and legacy panel details", () => {
  const db = openStore(":memory:")
  const other = "0x" + "e".repeat(40)
  const pending = "0x" + "f".repeat(40)
  const sol = "A".repeat(44)
  const message = (id: number, text: string, date: number) => ({
    update_id: id,
    message: {
      message_id: id,
      date,
      text,
      from: { id, is_bot: false },
      chat: { id: -1, type: "group", title: "群" },
    },
  })
  db.ingest([message(1, "", 1)], 1)
  db.toggle(-1, true, 1)
  for (let at = 2; at <= 602; at += 30) db.ingest([], at)
  db.ingest(
    [
      message(2, ca, 300),
      message(3, mixed, 400),
      message(4, ca, 450),
      message(5, [other, pending, sol].join(" "), 500),
    ],
    602,
  )
  const quotes = new Map<string, Quote>(
    [
      [ca, "ethereum"],
      [other, "bsc"],
      [pending, "evm"],
      [sol, "solana"],
    ].map(([address, chain]) => [
      address,
      {
        chain,
        ok: chain !== "evm",
        symbol: chain,
        status: "checked",
        market: "",
        price: "2",
        updated: 1,
      },
    ]),
  )
  const data = db.stats({ window: 5, chain: "all", selected: null })
  const all = rank(data, "all", quotes)
  expect(all.summary).toMatchObject({ pending: 1, active: 3, mentions: 4 })
  const ethereum = rank(data, "ethereum", quotes)
  expect(ethereum.boards).toEqual({ hot: ["ethereum:" + ca], rising: ["ethereum:" + ca], first: [] })
  expect(ethereum.recent.every((e) => e.ca === ca)).toBeTrue()
  expect(ethereum.recent[0]).toMatchObject({ chain: "ethereum", confirmed: true })
  expect(rank(data, "bsc", quotes).boards.first).toEqual(["bsc:" + other])
  expect(rank(data, "bsc", quotes).summary.pending).toBe(0)
  const boards = projectPanel(data, all, quotes, { view: "boards", chain: "all", window: 5 }).boards
  expect(boards?.hot.map((t) => t.chain)).toEqual(["bsc", "solana"])
  expect(boards?.hot.map((t) => t.rank)).toEqual([1, 2])
  for (const address of [ca, pending]) {
    const panel = projectPanel(data, all, quotes, { view: "token", ca: address, chain: "bsc", window: 5 })
    expect(panel.token).toMatchObject({ symbol: null, quote: null, mentions: 0, origins: [] })
  }
  db.ingest(
    Array.from({ length: 13 }, (_, i) => message(10 + i, other, 550 + i)),
    602,
  )
  const busy = db.stats({ window: 5, chain: "all", selected: null })
  expect(rank(busy, "all", quotes).recent).toHaveLength(12)
  expect(rank(busy, "bsc", quotes).recent).toHaveLength(12)
  expect(rank(busy, "ethereum", quotes).recent.map((e) => e.at)).toEqual([450, 400, 300])
  db.close()
})

test("EVM recheck revokes a conflicting quote and rejects a late response even after recovery", async () => {
  const t = new Ticker(ca)
  const api = upstream("empty", "token")
  const now = Date.now()
  await dispatch([t], now, api.send)
  expect(t.checkAt).toBeGreaterThanOrEqual(now + 300000)
  expect(t.checkAt).toBeLessThanOrEqual(Date.now() + 300000)
  await dispatch([t], t.checkAt - 1, api.send)
  expect(api.calls.filter((s) => s.startsWith("eth_chainId"))).toHaveLength(2)
  expect(t.current(Date.now()).price).toBe("2")
  expect(t.samples).toHaveLength(1)
  t.tier = "hot"
  t.requested.add("old")
  const gate = Promise.withResolvers<void>()
  const late = dispatch([t], t.checkAt - 1, async (url, init) => {
    await gate.promise
    return api.send(url, init)
  })
  expect(t.fetching).toBeTrue()
  await dispatch([t], t.checkAt, upstream("token", "token").send)
  expect(t.current(Date.now()).status).toContain("两链均有合约")
  expect(t.quote).toBeUndefined()
  expect(t.samples).toHaveLength(0)
  expect(t.requested.size).toBe(0)
  await dispatch([t], t.checkAt, api.send)
  expect(t.identity?.ok).toBeTrue()
  gate.resolve()
  await late
  expect(t.fetching).toBeFalse()
  expect(t.quote).toBeUndefined()
  expect(t.samples).toHaveLength(0)
  await dispatch([t], Date.now(), api.send)
  expect(t.current(Date.now()).price).toBe("2")
})

test("identity slots prioritize pending addresses and same-chain rechecks allow concurrent pricing", async () => {
  const t = new Ticker(ca)
  t.identity = { ok: true, chain: "ethereum", status: "ETH" }
  t.tier = "hot"
  const pending = new Ticker("0x" + "33".repeat(20))
  const active = Array.from({ length: 4 }, () => new Ticker(ca))
  active.forEach((item) => (item.checking = true))
  const api = upstream("empty", "token")
  const now = Date.now()
  await dispatch([...active, t, pending], now, api.send)
  expect(api.calls).toHaveLength(0)
  expect(t.current(Date.now()).price).toBe("2")
  await dispatch([t, pending], now, api.send)
  expect(pending.identity?.ok).toBeTrue()
  expect(t.checkAt).toBe(0)
  await dispatch([t], now + 300000, api.send)
  expect(t.checkAt).toBeGreaterThan(now)
  expect(t.samples).toHaveLength(2)
})

test("a direct EVM chain change clears the old quote and retry delay before repricing", async () => {
  const t = new Ticker(ca)
  const now = Date.now()
  t.identity = { ok: true, chain: "bsc", status: "BSC" }
  t.receive(selectPool([bnb], ca), now, now)
  t.retry = now + 60000
  t.failures = 2
  const api = upstream("empty", "token")
  await dispatch([t], now, api.send)
  expect(t.identity).toMatchObject({ ok: true, chain: "ethereum" })
  expect(t.quote).toBeUndefined()
  expect(t.samples).toHaveLength(0)
  expect(t.failures).toBe(0)
  await dispatch([t], now, api.send)
  expect(t.current(Date.now())).toMatchObject({ chain: "ethereum", price: "2", ok: true })
})
