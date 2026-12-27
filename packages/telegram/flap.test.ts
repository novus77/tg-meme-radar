import { expect, test } from "bun:test"
import { flapInfo, poolInfo } from "./flap"

const portal = "0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0"
const pool = "0x000042108465206185a077edc3f3fd2b49060000"
const encode = (values: bigint[]) => "0x" + values.map((n) => n.toString(16).padStart(64, "0")).join("")
const curve = (status: bigint, progress = 0n) => encode([status, 12n, ...Array(13).fill(0n), progress, 0n, 0n])

test("Flap Portal validates structure, status and migration basis points", () => {
  expect(flapInfo(pool, curve(1n))).toBeUndefined()
  expect(flapInfo(portal, "0x")).toBeUndefined()
  expect(flapInfo(portal, curve(0n))).toBeUndefined()
  for (const status of [2n, 3n, 9n]) expect(flapInfo(portal, curve(status))?.stage).toBe("unknown")
  expect(flapInfo(portal, curve(5n))?.stage).toBe("staged")
  expect(flapInfo(portal, curve(4n))?.stage).toBe("migrated")
  expect(flapInfo(portal, curve(1n, 724800000000000000n))).toMatchObject({ progressPct: 72.48, funds: 12n })
  expect(flapInfo(portal, curve(1n))?.progressPct).toBe(0)
  expect(flapInfo(portal, curve(1n, 10n ** 18n - 1n))?.progressPct).toBe(99.99)
  expect(flapInfo(portal, curve(1n, 10n ** 18n))).toMatchObject({ stage: "active", progressPct: 99.99 })
  expect(flapInfo(portal, curve(1n, 10n ** 18n + 1n))?.progressPct).toBeNull()
})

test("only a seeded V2 pool from the independent Pool Launch Portal proves direct launch", () => {
  const result = encode([32n, 0n, 0n, 0n, 0n, 0n, 0n, 4n, 1n, 0n, 33n, 0n, 416n, 100n, 0n])
  expect(poolInfo(pool, result)).toBe(true)
  expect(poolInfo(portal, result)).toBe(false)
  expect(poolInfo(pool, result.slice(0, -64))).toBe(false)
  expect(poolInfo(pool, curve(0n))).toBe(false)
})
