import { expect, test } from "bun:test"
import { dopplerLaunch, type DopplerSnapshot } from "./eth-doppler"

const eth = 10n ** 18n
const start = 1800000000000
const block = {
  blockNumber: 123,
  blockHash: "0x" + "aa".repeat(32),
  asset: "0x" + "ab".repeat(20),
  instance: "0x" + "cd".repeat(20),
}
const unit = { ...block, token: "native", decimals: 18 }
const snapshot = {
  ...block,
  verified: true,
  chainId: 1,
  atMs: start,
  startMs: start,
  endMs: start + 60000,
  finality: "pending",
  currency: "ETH",
  token: "native",
  decimals: 18,
  amount: { ...unit, raw: 15n * eth },
  minimum: { ...unit, raw: 20n * eth },
  upper: { ...unit, raw: 40n * eth },
  states: [{ ...block, phase: "active" }],
} satisfies DopplerSnapshot

test("minimum raise can exceed 100% and fall again without triggering migration", () => {
  const results = [15n, 20n, 24n, 18n, 40n].map((value, i) => {
    const point = { ...block, blockNumber: 123 + i, blockHash: "0x" + String(i).repeat(64) }
    return dopplerLaunch({
      ...snapshot,
      ...point,
      atMs: start + i * 12000,
      states: [{ ...point, phase: "active" }],
      amount: { ...unit, ...point, raw: value * eth },
      minimum: { ...snapshot.minimum, ...point },
      upper: { ...snapshot.upper, ...point },
    })
  })
  expect(results.map((result) => result.ratioPct)).toEqual(["75.00", "100.00", "120.00", "90.00", "200.00"])
  expect(results.every((result) => result.phase === "active")).toBe(true)
  expect(JSON.parse(JSON.stringify(results[0]))).toMatchObject({
    basis: "minimumRaise",
    amountRaw: "15000000000000000000",
    targetRaw: "20000000000000000000",
    upperRaw: "40000000000000000000",
    snapshotBlock: 123,
    snapshotHash: "0x" + "0".repeat(64),
    primary: { kind: "scheduled", atMs: start, finality: "pending", source: "doppler" },
  })
})

test("zero, dust, six decimals and exact floor", () => {
  const ratio = (raw: bigint) => dopplerLaunch({ ...snapshot, amount: { ...unit, raw } }).ratioPct
  expect(ratio(0n)).toBe("0.00")
  expect(ratio(1n)).toBe("<0.01")
  expect(ratio(20n * eth - 1n)).toBe("99.99")
  const quote = { ...block, token: "0x" + "12".repeat(20), decimals: 6 }
  expect(
    dopplerLaunch({
      ...snapshot,
      ...quote,
      currency: "USDC",
      amount: { ...quote, raw: 15000000n },
      minimum: { ...quote, raw: 20000000n },
      upper: null,
    }).ratioPct,
  ).toBe("75.00")
})

test("missing or inconsistent quantities only suppress dependent values", () => {
  for (const patch of [
    { minimum: null },
    { minimum: { ...unit, raw: 0n } },
    { amount: null },
    { currency: null },
    { decimals: null },
    { amount: { ...snapshot.amount, decimals: 6 } },
    { minimum: { ...snapshot.minimum, token: block.asset } },
    { amount: { ...snapshot.amount, blockHash: block.asset } },
    { minimum: { ...snapshot.minimum, blockNumber: 122 } },
  ])
    expect(dopplerLaunch({ ...snapshot, ...patch })).toMatchObject({ phase: "active", ratioPct: null })
  expect(dopplerLaunch({ ...snapshot, upper: null })).toMatchObject({ upperRaw: null, ratioPct: "75.00" })
})

test("schedule and expiry never imply opening, failure or migration", () => {
  const idle = { ...snapshot, states: [] }
  expect(dopplerLaunch({ ...idle, atMs: start - 1 }).phase).toBe("scheduled")
  expect(dopplerLaunch(idle)).toMatchObject({ phase: "unknown", ratioPct: null })
  expect(dopplerLaunch({ ...idle, atMs: snapshot.endMs })).toMatchObject({ phase: "ended", ratioPct: null })
  expect(dopplerLaunch({ ...snapshot, startMs: null }).timeline).toEqual([])
})

test("verified terminal states keep the schedule and hide the live ratio", () => {
  for (const phase of ["ended", "unmet", "refunding", "migrated"] as const) {
    expect(
      dopplerLaunch({
        ...snapshot,
        atMs: phase === "ended" ? start + 1 : snapshot.endMs,
        states: [{ ...block, phase }],
      }),
    ).toMatchObject({ phase, ratioPct: null, primary: { kind: "scheduled", atMs: start } })
  }
})

test("conflicting or unrelated state evidence cannot establish migration", () => {
  const migration = { ...block, phase: "migrated" } as const
  for (const states of [
    [migration, ...snapshot.states],
    [{ ...migration, asset: block.instance }],
    [{ ...migration, instance: block.asset }],
    [{ ...migration, blockNumber: 122 }],
    [{ ...migration, blockHash: "0x" + "bb".repeat(32) }],
  ])
    expect(dopplerLaunch({ ...snapshot, states })).toMatchObject({ phase: "unknown", ratioPct: null })
})

test("contradictory timing suppresses active progress", () => {
  for (const patch of [{ atMs: start - 1 }, { atMs: snapshot.endMs }, { endMs: start }]) {
    expect(dopplerLaunch({ ...snapshot, ...patch })).toMatchObject({ phase: "unknown", ratioPct: null })
  }
})

test("mainnet +100 block replay: five live ratios and four confirmed early exits", async () => {
  const rows = await Bun.file(import.meta.dir + "/fixtures/token-data/ethereum/doppler.json").json()
  expect(rows).toHaveLength(9)
  for (const row of rows) {
    const point = {
      asset: row.asset,
      instance: row.instance,
      blockNumber: row.blockNumber,
      blockHash: row.blockHash,
    }
    const token =
      row.currency === "ETH"
        ? "native"
        : row.currency === "USDC"
          ? "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
          : "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"
    const decimals = row.currency === "USDC" ? 6 : 18
    const quantity = (raw: string) => ({ ...point, token, decimals, raw: BigInt(raw) })
    const result = dopplerLaunch({
      ...point,
      verified: true,
      chainId: 1,
      finality: "finalized",
      currency: row.currency,
      token,
      decimals,
      startMs: row.startMs,
      endMs: row.endMs,
      atMs: row.atMs,
      amount: quantity(row.amount),
      minimum: quantity(row.minimum),
      upper: quantity(row.upper),
      states: [{ ...point, phase: row.earlyExit ? "ended" : "active" }],
    })
    expect(result.phase).toBe(row.earlyExit ? "ended" : "active")
    expect(result.earlyExit ?? false).toBe(row.earlyExit)
    expect(result.ratioPct).toBe(row.expected)
    expect(result.primary?.kind).toBe("scheduled")
  }
})
