import { expect, test } from "bun:test"
import { readBscProgress } from "./launch-bsc"
import { bsc, type Transport } from "./rpc"

const asset = { chain: "bsc", ca: "0x" + "a".repeat(40) } as const
const now = 1800000000000
const arg = asset.ca.slice(2).padStart(64, "0")
const head = { number: "0x42", hash: "0x" + "b".repeat(64), timestamp: "0x6b49d200" }
const encode = (...values: bigint[]) => "0x" + values.map((n) => n.toString(16).padStart(64, "0")).join("")
const v2 = 0x5c952063c7fc8610ffdb798152d69f0b9550762bn
const v1 = 0xec4549cadce5da21df6e6422d448034b5233bfbcn
const four = (remaining = 400n, quote = 0n, launch = 0n, done = 0n, manager = v2, initial = 1000n) =>
  encode(
    manager === v1 ? 1n : 2n,
    manager,
    quote,
    0n,
    0n,
    0n,
    launch,
    remaining,
    initial,
    8000000n,
    20000000n,
    done,
  )
const curve = (ratio: bigint, status = 1n, listed = 0n, version = 6n) =>
  encode(status, 1n, 0n, 0n, version, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, listed, ratio, 0n, 0n)
const pool = encode(32n, 0n, 0n, 0n, 0n, 0n, 0n, 4n, 1n, 0n, 33n, 0n, 416n, 100n, 0n)

async function run(input: {
  four?: string
  curve?: string
  pool?: string
  known?: string
  enabled?: string[]
  numbered?: boolean
  reorg?: boolean
  chain?: string
  decimals?: string
  wrong?: boolean
}) {
  const calls: string[] = []
  const pins: unknown[] = []
  const send: Transport = async (url, init) => {
    expect(url).toBe(bsc)
    const req = JSON.parse(String(init.body))
    const method = req.method
    const query = req.params[0]
    calls.push(method)
    if (method === "eth_chainId") return Response.json({ result: input.chain ?? "0x38" })
    if (method === "eth_getBlockByNumber")
      return Response.json({
        result: input.reorg && query !== "latest" ? { ...head, hash: "0x" + "c".repeat(64) } : head,
      })
    expect(method).toBe("eth_call")
    const pin = req.params[1]
    if (input.numbered && typeof pin !== "string") return Response.json({ error: { code: -32602 } })
    pins.push(pin)
    if (query.data === "0x313ce567")
      return Response.json({ result: query.to === asset.ca ? encode(9n) : (input.decimals ?? encode(6n)) })
    expect(query.data.slice(10)).toBe(arg)
    if (query.data.startsWith("0x1f69565f"))
      return Response.json({ result: input.four ?? "0x" + "0".repeat(768) })
    const portal = query.data.startsWith("0x62fafcca")
    const result = portal ? input.curve : input.pool
    if (result) return Response.json({ result })
    return Response.json({
      error: { code: 3, data: (portal ? "0xde6137d1" : "0x9bb6bf4a") + (input.wrong ? "0".repeat(64) : arg) },
    })
  }
  const evidence = await readBscProgress(
    asset,
    send,
    now,
    new Set(input.enabled ?? ["four", "flap"]),
    input.known,
  )
  expect(calls.length).toBeLessThanOrEqual(input.known ? 4 : 8)
  for (const pin of pins)
    expect(pin).toEqual(input.numbered ? head.number : { blockHash: head.hash, requireCanonical: true })
  return { ...evidence, calls }
}

test("Four uses distinct token and quote units without inventing a migration ratio", async () => {
  for (const known of [undefined, "four"]) {
    const result = await run({ four: four(400n, 12n), known })
    expect(result.progress.data).toMatchObject({
      protocol: "Four.meme",
      phase: "active",
      basis: "sold",
      ratioPct: "60.00",
      verification: "verified",
      numeratorRaw: "600",
      denominatorRaw: "1000",
      unit: { decimals: 9, id: asset.ca },
      snapshot: { height: 66, hash: head.hash, observedAtMs: now },
      expiresAtMs: now + 45000,
      secondary: {
        basis: null,
        ratioPct: null,
        numeratorRaw: "8000000",
        denominatorRaw: "20000000",
        unit: { decimals: 6, id: "0x" + "c".padStart(40, "0") },
      },
    })
    expect(result.sale.data).toMatchObject({ reserve: "8", target: "20", progressPct: 60 })
  }
  expect((await run({ four: four(500n, 12n), decimals: "0x" })).progress.data).toMatchObject({
    ratioPct: "50.00",
  })
  expect((await run({ four: four(500n, 12n), decimals: "0x" })).progress.data?.secondary).toBeUndefined()
  expect((await run({ four: four(1000n) })).progress.data?.ratioPct).toBe("0.00")
  expect((await run({ four: four(400n, 0n, 0n, 0n, v1) })).progress.data?.verification).toBe("estimated")
})

test("Four version, launch schedule, inventory and completion remain separate", async () => {
  expect((await run({ four: four(1n, 0n, 0n, 0n, 9n) })).progress.reason).toBe("unsupported_version")
  expect((await run({ four: four(1n, 0n, 1900000000n) })).progress.data).toMatchObject({
    phase: "scheduled",
    ratioPct: null,
  })
  expect((await run({ four: four(0n, 0n, 0n, 1n) })).progress.data?.phase).toBe("goalReached")
  expect((await run({ four: four(0n, 0n, 0n, 0n, v2, 0n) })).progress.reason).toBe("no_target")
  expect((await run({ four: four(1001n) })).progress.reason).toBe("progress_conflict")
})

test("Flap fixed point endpoints, sellback, unsupported versions and pool proof", async () => {
  const scale = 10n ** 18n
  for (const [value, pct] of [
    [0n, "0.00"],
    [1n, "<0.01"],
    [scale - 1n, "99.99"],
    [scale, "100.00"],
    [scale / 2n, "50.00"],
  ] as const) {
    const result = await run({ known: "flap", curve: curve(value) })
    expect(result.progress.data).toMatchObject({
      protocol: "Flap",
      basis: "protocolRatio",
      ratioPct: pct,
      phase: value === scale ? "goalReached" : "active",
    })
    expect(result.sale.data?.progressPct).toBeNull()
  }
  expect((await run({ curve: curve(scale + 1n) })).progress.reason).toBe("progress_conflict")
  for (const invalid of [curve(1n, 2n), curve(1n, 1n, 0n, 255n), curve(1n).slice(0, -64)])
    expect((await run({ curve: invalid })).progress.reason).toBe("unsupported_version")
  expect((await run({ curve: curve(scale, 4n) })).progress.data?.phase).toBe("unknown")
  expect((await run({ curve: curve(scale, 4n, 7n) })).progress.data?.phase).toBe("migrated")
  expect((await run({ pool })).progress.data).toMatchObject({ phase: "direct", basis: null, ratioPct: null })
})

test("conflicting registrations, disabled adapters, unknowns and reorgs withdraw values", async () => {
  for (const input of [
    { four: four(), pool },
    { curve: curve(1n), pool },
    { four: four(), curve: curve(1n) },
  ]) {
    const result = await run(input)
    expect(result.progress).toMatchObject({ state: "conflict", data: null })
    expect(result.sale.data).toBeNull()
  }
  expect((await run({ enabled: [] })).calls).toHaveLength(0)
  expect((await run({ enabled: ["four"], four: four(), pool })).progress.source).toBe("four")
  expect((await run({ chain: "0x1" })).progress.reason).toBe("ambiguous_chain")
  expect((await run({})).progress.reason).toBe("unknown_protocol")
  expect((await run({ wrong: true })).progress.state).toBe("error")
  expect((await run({ numbered: true, four: four(3n, 12n) })).progress.data?.ratioPct).toBe("99.70")
  expect((await run({ numbered: true, known: "four", four: four() })).progress.data?.ratioPct).toBe("60.00")
  expect((await run({ numbered: true, known: "flap", curve: curve(0n) })).progress.data?.ratioPct).toBe(
    "0.00",
  )
  expect((await run({ numbered: true, reorg: true, four: four() })).progress.reason).toBe("reorg")
})

test("provider failures never become negative registration evidence", async () => {
  const keys = new Set(["four"])
  expect(
    (await readBscProgress(asset, async () => new Response(null, { status: 429 }), now, keys)).progress.state,
  ).toBe("limited")
  expect(
    (
      await readBscProgress(
        asset,
        async () => {
          throw Error("Timeout")
        },
        now,
        keys,
      )
    ).progress.reason,
  ).toBe("timeout")
})
