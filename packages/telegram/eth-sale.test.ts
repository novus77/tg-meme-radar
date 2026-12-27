import { expect, test } from "bun:test"
import { airlock } from "./eth-registry"
import { passesEthSaleAudit, ethSaleEligible, readDopplerState, readEthSale, replayEthSale } from "./eth-sale"
import samples from "./fixtures/token-data/ethereum/doppler.json"

const first = samples[0]
const asset = { chain: "ethereum", ca: first.asset } as const
const now = 1797393863000
const version = "afc1226/5aa31e1"
const word = (n: string | number) => BigInt(n).toString(16).padStart(64, "0")
const hex = (n: number) => "0x" + n.toString(16)
const pool = "0x" + "34".repeat(20)
const tx = "0x" + "56".repeat(32)
const quotes: Record<string, string> = {
  ETH: "native",
  WETH: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  USDC: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
}

// Decoded archive fields from eth-registry.md. The ABI padding, unrelated words and event are synthetic.
async function replay(
  row: typeof first,
  options: {
    refund?: boolean
    migration?: boolean
    reorg?: boolean
    byNumber?: boolean
    token?: string
  } = {},
) {
  const number = hex(row.blockNumber)
  const ref = options.byNumber ? number : { blockHash: row.blockHash, requireCanonical: true }
  const fields: Record<string, string> = {
    "0x392e53cd": word(1),
    "0x39518b5e": word(row.startMs / 1000),
    "0x6c47a6c3": word(row.endMs / 1000),
    "0x897479cb": word(row.minimum),
    "0xd65b4cb9": word(row.upper),
    "0xa4dee155": word(Number(row.earlyExit)),
    "0xd0c52e21": word(options.refund ? 1 : 0),
    "0xc19d93fb": word(1).repeat(3) + word(row.amount) + word(2).repeat(2),
  }
  const calls: string[] = []
  const result = await readDopplerState(
    {
      identity: {
        chainId: 1,
        protocol: "doppler",
        version,
        token: options.token ?? quotes[row.currency],
        blockNumber: row.blockNumber,
        blockHash: row.blockHash,
        asset: row.asset,
        instance: row.instance,
      },
      ref,
      timestamp: hex(row.atMs / 1000),
      migrationPool: pool,
    },
    async (method, params) => {
      if (method === "eth_getBlockByNumber") {
        expect(params).toEqual([number, false])
        return { number, hash: options.reorg ? tx : row.blockHash }
      }
      if (method === "eth_getLogs") {
        const topics = [
          "0x2a05bb717043f3a794e94382bf63f2e275ecafc41be9b63c34f16d58da9822ca",
          "0x" + word(row.asset),
          "0x" + word(pool),
        ]
        expect(params).toEqual([{ address: airlock, topics, blockHash: row.blockHash }])
        return options.migration
          ? [
              {
                address: airlock,
                topics,
                blockHash: row.blockHash,
                blockNumber: number,
                removed: false,
                data: "0x",
                transactionHash: tx,
              },
            ]
          : []
      }
      expect(method).toBe("eth_call")
      const request = params[0] as { data: string }
      expect(params).toEqual([{ to: row.instance, data: request.data }, ref])
      calls.push(request.data)
      return "0x" + fields[request.data]
    },
    now,
  )
  expect(new Set(calls).size).toBe(8)
  return result
}

test("nine independent archive rows: five in-window, four early exits, no live evidence", async () => {
  expect(new Set(samples.map((row) => row.asset)).size).toBe(9)
  const results = await Promise.all(
    samples.map(async (row) => {
      const result = await replay(row)
      expect(result).toMatchObject({
        state: "ready",
        sourceAtMs: row.atMs,
        fetchedAtMs: now,
        data: {
          protocol: "Doppler",
          version,
          instance: row.instance,
          assetKey: "ethereum:" + row.asset,
          phase: row.earlyExit ? "ended" : "active",
          ratioPct: row.expected,
          unit: { symbol: row.currency, decimals: row.currency === "USDC" ? 6 : 18 },
          snapshot: { height: row.blockNumber, hash: row.blockHash, observedAtMs: row.atMs },
          expiresAtMs: row.atMs + 45000,
        },
      })
      return result.data?.ratioPct
    }),
  )
  expect(results.filter((v) => v !== null)).toEqual(["0.00", "0.00", "0.00", "0.00", "<0.01"])
})

test("synthetic state transitions require evidence and preserve separate targets", async () => {
  const row = { ...first, amount: "24", minimum: "20", upper: "40" }
  expect((await replay(row)).data).toMatchObject({
    phase: "active",
    ratioPct: "120.00",
    denominatorRaw: "20",
    upperRaw: "40",
    basis: "minimumRaise",
  })
  expect((await replay({ ...row, amount: "18" })).data?.ratioPct).toBe("90.00")
  expect((await replay({ ...first, atMs: first.startMs - 1000 })).data?.phase).toBe("scheduled")
  const expired = { ...first, atMs: first.endMs }
  expect((await replay(expired)).data).toMatchObject({ phase: "ended", ratioPct: null })
  expect((await replay(expired, { refund: true })).data?.phase).toBe("refunding")
  expect((await replay(first, { refund: true })).state).toBe("conflict")
  expect((await replay({ ...row, earlyExit: true })).state).toBe("conflict")
  const complete = { ...row, atMs: first.endMs }
  expect((await replay(complete)).data?.phase).toBe("ended")
  expect((await replay(complete, { migration: true })).data).toMatchObject({
    phase: "migrated",
    ratioPct: null,
    snapshot: { tx },
  })
  expect(await replay({ ...row, minimum: "0" })).toMatchObject({
    reason: "no_target",
    data: { ratioPct: null },
  })
  expect(await replay(row, { token: pool })).toMatchObject({
    reason: "unit_mismatch",
    data: { ratioPct: null },
  })
})

test("height fallback rechecks canonical hash after the last getter", async () => {
  expect((await replay(first, { byNumber: true })).data?.ratioPct).toBe("0.00")
  expect(await replay(first, { byNumber: true, reorg: true })).toMatchObject({ reason: "reorg", data: null })
})

test("no live transport or released version", async () => {
  expect(ethSaleEligible(version)).toBe(false)
  expect(
    await readEthSale(
      asset,
      async () => {
        throw Error("unexpected request")
      },
      now,
    ),
  ).toMatchObject({ state: "unsupported", data: null })
})

test("archive rate limit, timeout and unavailable history stop without retrying as a different block", async () => {
  for (const [response, reason] of [
    [new Response(null, { status: 429 }), "limited"],
    [Response.json({ error: { code: -32005 } }), "limited"],
    [Response.json({ error: { code: -32000, message: "missing trie node" } }), "source_error"],
    [null, "timeout"],
  ] as const) {
    const calls: string[] = []
    const result = await replayEthSale(
      asset,
      first.blockNumber,
      first.blockHash,
      async (_, init) => {
        calls.push(JSON.parse(String(init.body)).method)
        if (calls.length === 1) return Response.json({ result: "0x1" })
        if (calls.length === 2)
          return Response.json({ result: { number: hex(first.blockNumber), hash: first.blockHash } })
        if (!response) throw Error("timeout")
        return response
      },
      now,
    )
    expect(calls).toEqual(["eth_chainId", "eth_getBlockByNumber", "eth_call"])
    expect(result).toMatchObject({ state: reason === "limited" ? "limited" : "error", reason, data: null })
  }
})

test("synthetic E2 thresholds cannot release the version or substitute history for live observations", () => {
  const audit = {
    independentCAs: 20,
    activeCAs: 10,
    unlistedCAs: 5,
    nearTargetCAs: 3,
    completedCAs: 3,
    controls: 10,
    recomputedCAs: 3,
    consecutiveLiveHeightsForOneCA: 3,
    verifiedChange: true,
    recall: 0.95,
    coverage: 0.9,
    freshness: 0.95,
    maxErrorPp: 0.01,
    registrationAndAccuracyPassed: true,
    terminalControlsPassed: true,
    budgetAndLatencyPassed: true,
    clientsAndRollbackPassed: true,
  }
  expect(passesEthSaleAudit(audit)).toBe(true)
  for (const patch of [
    { independentCAs: 9, activeCAs: 5 },
    { consecutiveLiveHeightsForOneCA: 2 },
    { verifiedChange: false },
    { recomputedCAs: 2 },
    { maxErrorPp: 0.011 },
    { terminalControlsPassed: false },
    { budgetAndLatencyPassed: false },
    { freshness: 0.94 },
  ])
    expect(passesEthSaleAudit({ ...audit, ...patch })).toBe(false)
  expect(ethSaleEligible(version)).toBe(false)
})

test("unsupported hash references restart from chain ID and reject a changed header", async () => {
  const responses = [
    { result: "0x1" },
    { result: { number: hex(first.blockNumber), hash: first.blockHash } },
    { error: { code: -32602 } },
    { result: "0x1" },
    { result: { number: hex(first.blockNumber), hash: tx } },
  ]
  const result = await replayEthSale(
    asset,
    first.blockNumber,
    first.blockHash,
    async () => Response.json(responses.shift()),
    now,
  )
  expect(result).toMatchObject({ state: "conflict", reason: "reorg", data: null })
  expect(responses).toHaveLength(0)
})
