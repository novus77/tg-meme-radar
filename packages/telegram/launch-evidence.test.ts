import { expect, test } from "bun:test"
import { base58 } from "@scure/base"
import { program, pumpAddress } from "./curve"
import { readLaunchEvidence } from "./launch-evidence"
import { bsc, sol, type Transport } from "./rpc"

const now = 1800000000000
const asset = { chain: "bsc", ca: "0x" + "a".repeat(40) } as const
const encode = (values: bigint[]) => "0x" + values.map((n) => n.toString(16).padStart(64, "0")).join("")
const v2 = 0x5c952063c7fc8610ffdb798152d69f0b9550762bn
const v1 = 0xec4549cadce5da21df6e6422d448034b5233bfbcn
const four = (time = 0n, done = 0n, manager = v2) =>
  encode([manager === v1 ? 1n : 2n, manager, 0n, 0n, 0n, 0n, time, 250n, 1000n, 0n, 0n, done])
const read = (helper: string, flap = "0x", direct = "0x") => {
  const send: Transport = async (url, init) => {
    expect(url).toBe(bsc)
    const call = JSON.parse(String(init.body)).params[0]
    expect(call.data.slice(10)).toBe(asset.ca.slice(2).padStart(64, "0"))
    const result =
      call.to === "0xf251f83e40a78868fcfa3fa4599dad6494e46034"
        ? helper
        : call.to === "0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0" && call.data.startsWith("0x62fafcca")
          ? flap
          : call.to === "0x000042108465206185a077edc3f3fd2b49060000" && call.data.startsWith("0xbdaa780a")
            ? direct
            : null
    return Response.json({ result })
  }
  return readLaunchEvidence(asset, send, now)
}

test("R3 unknown launch time and verified Four managers", async () => {
  expect((await read(four())).launch.data).toBeNull()
  expect((await read(four(1700000000000n))).launch.data).toBeNull()
  expect((await read(four(1700000000n, 1n))).sale.data?.stage).toBe("migrated")
  expect((await read(four(1700000000n, 1n))).launch.data).toEqual({ atMs: 1700000000000, evidence: "chain" })
  expect((await read(four(1800000001n))).sale.data?.stage).toBe("scheduled")
  expect((await read(four(0n, 0n, v1))).sale.data).toMatchObject({ estimate: true, progressPct: 75 })
  expect((await read(four(0n, 0n, 3n))).sale.data).toBeNull()
})

test("Flap conflict hides platform and direct has no progress", async () => {
  const flap = encode([1n, 10n ** 18n, ...Array(16).fill(0n)])
  expect((await read(four(), flap)).sale).toMatchObject({ state: "conflict", data: null })
  expect((await read("0x", flap)).sale.data).toMatchObject({
    currency: "BNB",
    reserve: "1",
    progressBasis: "migration",
  })
  const direct = encode([32n, 0n, 0n, 0n, 0n, 0n, 0n, 4n, 1n, 0n, 33n, 0n, 416n, 100n, 0n])
  expect((await read("0x", "0x", direct)).sale.data).toMatchObject({ stage: "direct", progressPct: null })
})

test("Ethereum never invokes RPC", async () => {
  const calls: string[] = []
  const result = await readLaunchEvidence(
    { ...asset, chain: "ethereum" },
    async (url) => {
      calls.push(url)
      return Response.json({})
    },
    now,
  )
  expect(result.sale.state).toBe("unsupported")
  expect(calls).toEqual([])
})

const mint = base58.encode(Buffer.alloc(32, 7))
const pda = pumpAddress("bonding-curve", mint)
function event(address = pda, token = mint, seconds = 1700000000n) {
  const data = Buffer.alloc(20 + 128 + 40)
  data.write("1b72a94ddeeb6376", "hex")
  data.set(base58.decode(token), 20)
  data.set(base58.decode(address), 52)
  data.writeBigInt64LE(seconds, 148)
  data.writeBigUInt64LE(500n, 172)
  return "Program data: " + data.toString("base64")
}

function pump(
  remaining: bigint,
  complete = false,
  initial = 1000n,
  logs: string[] = [],
  history = true,
  prior?: bigint,
) {
  const curve = Buffer.alloc(49)
  curve.write("17b7f83760d8ac60", "hex")
  curve.writeBigUInt64LE(remaining, 24)
  curve[48] = Number(complete)
  const global = Buffer.alloc(105)
  global.write("a7e8e8b1c86c727f", "hex")
  global.writeBigUInt64LE(initial, 89)
  const calls: string[] = []
  const send: Transport = async (url, init) => {
    const body = JSON.parse(String(init.body))
    calls.push(body.method)
    expect(url).toBe(sol)
    if (body.method === "getMultipleAccounts") {
      expect(body.params[0]).toEqual([pda, pumpAddress("global")])
      return Response.json({
        result: {
          value: [curve, global].map((b) => ({ owner: program, data: [b.toString("base64"), "base64"] })),
        },
      })
    }
    if (body.method === "getSignaturesForAddress") {
      expect(body.params[0]).toBe(pda)
      expect(body.params[1].limit).toBe(50)
      return Response.json({
        result: logs.length
          ? Array.from({ length: 50 }, (_, i) => ({ signature: String(i), err: null }))
          : [],
      })
    }
    expect(body.params[1].maxSupportedTransactionVersion).toBe(1)
    return Response.json({ result: { meta: { err: null, logMessages: logs } } })
  }
  return readLaunchEvidence({ chain: "solana", ca: mint }, send, now, history, prior).then((result) => ({
    ...result,
    calls,
  }))
}

test("R2 active versus complete", async () => {
  expect((await pump(250n)).sale.data).toMatchObject({ stage: "active", progressPct: 75, estimate: true })
  expect((await pump(1000n)).sale.data?.progressPct).toBe(0)
  expect((await pump(1n, false, 100000n)).sale.data?.progressPct).toBe(99.99)
  expect((await pump(1n, false, 0n)).sale.data?.progressPct).toBeNull()
  expect((await pump(1001n)).sale.data?.progressPct).toBeNull()
  expect((await pump(0n, true)).sale.data?.stage).toBe("complete")
  expect((await pump(1n, true)).sale.data?.stage).toBe("unknown")
  expect((await pump(1n, false, 1000n, [], false)).calls).toEqual(["getMultipleAccounts"])
})

test("Pump requires matching program, Mint, PDA and timestamp within bounded history", async () => {
  const start = "Program " + program + " invoke [1]"
  const end = "Program " + program + " success"
  const logs = [
    start,
    event(mint),
    event(pda, pda),
    event(pda, mint, 0n),
    "Program " + mint + " invoke [2]",
    event(),
    "Program " + mint + " success",
  ]
  const missing = await pump(250n, false, 1000n, [...logs, end])
  expect(missing.initial).toBeUndefined()
  expect(missing.launch.data).toBeNull()
  expect(missing.calls).toEqual([
    "getMultipleAccounts",
    "getSignaturesForAddress",
    "getSignaturesForAddress",
    "getTransaction",
    "getTransaction",
  ])
  const found = await pump(250n, false, 1000n, [...logs, event(), end])
  expect(found.launch.data).toEqual({ atMs: 1700000000000, evidence: "chain" })
  expect(found.sale.data).toMatchObject({ estimate: false, progressPct: 50 })
  expect(found.initial).toBe(500n)
  expect(found.sale.data).not.toHaveProperty("initial")
  const refresh = await pump(200n, false, 2000n, [], false, found.initial)
  expect(refresh.calls).toEqual(["getMultipleAccounts"])
  expect(refresh.sale.data).toMatchObject({ estimate: false, progressPct: 60 })
  expect(refresh.initial).toBe(500n)
  expect((await pump(100n, false, 0n, [], true, refresh.initial)).calls).toEqual(["getMultipleAccounts"])
})

test("Flap custom quote needs verified decimals and preserves exact units", async () => {
  const flap = encode([1n, 123000001n, ...Array(7).fill(0n), 12n, ...Array(8).fill(0n)])
  const run = (decimals: string) =>
    readLaunchEvidence(
      asset,
      async (_, init) => {
        const call = JSON.parse(String(init.body)).params[0]
        return Response.json({
          result: call.data.startsWith("0x62fafcca") ? flap : call.data === "0x313ce567" ? decimals : "0x",
        })
      },
      now,
    )
  expect((await run("0x")).sale.data?.reserve).toBeNull()
  expect((await run(encode([6n]))).sale.data?.reserve).toBe("123.000001")
})

test("Pump creation from a failed inner invocation is not launch evidence", async () => {
  const logs = [
    "Program " + mint + " invoke [1]",
    "Program " + program + " invoke [2]",
    event(),
    "Program " + program + " failed: error",
    "Program " + mint + " success",
  ]
  expect((await pump(250n, false, 1000n, logs)).launch.data).toBeNull()
})
