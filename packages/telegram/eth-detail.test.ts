import { expect, test } from "bun:test"
import { createTokenDetails } from "./token-detail"
import type { Transport } from "./rpc"
import type { Quote } from "./ranking"

const now = 1800000000000
const asset = { chain: "ethereum", ca: "0x" + "a".repeat(40) } as const
const quote: Quote = {
  chain: "ethereum",
  ok: true,
  updated: now,
  market: "",
  status: "",
  pair: "0x" + "b".repeat(40),
  created: now - 100000,
}
const tx = "0x" + "c".repeat(64)
const hash = "0x" + "d".repeat(64)
function fixture() {
  const calls: string[] = []
  const send: Transport = async (url, init) => {
    if (url.includes("binance")) return Response.json({})
    if (url.includes("blockscout")) {
      calls.push("index")
      return Response.json({ hash: asset.ca, creation_transaction_hash: tx })
    }
    const request = JSON.parse(String(init.body))
    calls.push(request.method)
    if (request.method === "eth_chainId") return Response.json({ result: "0x1" })
    if (request.method === "eth_getTransactionReceipt")
      return Response.json({
        result: {
          transactionHash: tx,
          status: "0x1",
          contractAddress: asset.ca,
          blockNumber: "0x10",
          blockHash: hash,
        },
      })
    return Response.json({ result: { number: "0x10", hash, timestamp: "0x6553f100" } })
  }
  return { calls, send }
}

test("ETH both clients share verified deployment and changing the pool never replaces deployment", async () => {
  const f = fixture()
  const details = createTokenDetails(f.send, { time: true, sale: false })
  const read = (q = quote) => details.read(asset, q, now)?.ethereumLaunch
  expect(read()?.data?.primary?.kind).toBe("poolCreated")
  await Promise.all([details.poll(now), details.poll(now)])
  expect(read()?.data?.primary?.kind).toBe("deployed")
  expect(read()?.data?.primary?.atMs).toBe(1700000000000)
  expect(read()?.data?.phase).toBe("unknown")
  expect(details.read(asset, quote, now)?.launch.data).toBeNull()
  expect(read({ ...quote, pair: undefined })?.data?.timeline.map((m) => m.kind)).toEqual(["deployed"])
  expect(f.calls.filter((c) => c === "index")).toHaveLength(1)
  details.read(asset, quote, now + 60001)
  await details.poll(now + 60001)
  expect(f.calls).toHaveLength(5)
})
test("ETH switches off retain legacy response, unverified clocks never enter timeline", async () => {
  const f = fixture()
  expect(
    createTokenDetails(f.send, { time: false, sale: false }).read(asset, quote, now)?.ethereumLaunch,
  ).toBeUndefined()
  const details = createTokenDetails(f.send, { time: true, sale: false })
  expect(details.read(asset, { ...quote, created: now + 1 }, now)?.ethereumLaunch?.data?.primary).toBeNull()
  await details.poll(now + 6001)
  expect(f.calls).toHaveLength(0)
})

test("429 pauses Ethereum evidence without losing the current pool or starting duplicate calls", async () => {
  let calls = 0
  const details = createTokenDetails(
    async (url) => {
      if (url.includes("binance")) return Response.json({})
      calls++
      return new Response(null, { status: 429, headers: { "retry-after": "120" } })
    },
    { time: true, sale: false },
  )
  details.read(asset, quote, now)
  await details.poll(now)
  const limited = details.read(asset, quote, now + 40000)?.ethereumLaunch
  expect(limited?.state).toBe("limited")
  expect(limited?.data?.primary?.kind).toBe("poolCreated")
  await details.poll(now + 40000)
  expect(calls).toBe(1)
  details.read(asset, quote, now + 121000)
  await details.poll(now + 121000)
  expect(calls).toBe(2)
})

test("Ethereum RPC budget shared by all visible assets, resets after a minute", async () => {
  const f = fixture()
  const details = createTokenDetails(f.send, { time: true, sale: false })
  for (let i = 1; i <= 6; i++) {
    details.read({ ...asset, ca: "0x" + String(i).repeat(40) }, quote, now)
    await details.poll(now)
  }
  expect(f.calls.filter((c) => c !== "index").length).toBeLessThanOrEqual(10)
  expect(f.calls.filter((c) => c === "index")).toHaveLength(4)
  details.read(asset, quote, now + 61000)
  await details.poll(now + 61000)
  expect(details.read(asset, quote, now + 61001)?.ethereumLaunch?.data?.primary?.kind).toBe("deployed")
})

test("pending receipt reorg retracts evidence and the next read starts from the index", async () => {
  const f = fixture()
  let changed = false
  const details = createTokenDetails(
    async (url, init) => {
      if (String(init.body).includes("finalized")) return Response.json({ result: { number: "0x9" } })
      if (changed && String(init.body).includes("eth_getBlockByNumber"))
        return Response.json({ result: { number: "0x10", hash: tx, timestamp: "0x6553f100" } })
      return f.send(url, init)
    },
    { time: true, sale: false },
  )
  const read = (offset: number) => details.read(asset, quote, now + offset)?.ethereumLaunch
  read(0)
  await details.poll(now)
  expect(read(1)?.data?.primary?.finality).toBe("pending")
  changed = true
  read(31000)
  await details.poll(now + 31000)
  expect(read(31001)?.reason).toBe("reorg")
  expect(read(31001)?.data?.timeline.some((m) => m.kind === "deployed")).toBe(false)
  expect(f.calls.filter((c) => c === "index")).toHaveLength(1)
  changed = false
  read(62000)
  await details.poll(now + 62000)
  expect(f.calls.filter((c) => c === "index")).toHaveLength(2)
})

test("retry resumes from a cached creation tx after transient receipt failure", async () => {
  const f = fixture()
  let fail = true
  const details = createTokenDetails(
    async (url, init) => {
      if (fail && String(init.body).includes("eth_getTransactionReceipt")) {
        fail = false
        return new Response(null, { status: 503 })
      }
      return f.send(url, init)
    },
    { time: true, sale: false },
  )
  details.read(asset, quote, now)
  await details.poll(now)
  details.read(asset, quote, now + 31000)
  await details.poll(now + 31000)
  expect(details.read(asset, quote, now + 31001)?.ethereumLaunch?.data?.primary?.kind).toBe("deployed")
  expect(f.calls.filter((c) => c === "index")).toHaveLength(1)
})
