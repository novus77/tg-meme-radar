import { exampleDetail } from "./fixtures/token-data/examples"
import { expect, test } from "bun:test"
import { assetKey, parseDetail } from "./token-data"

const ca = "0x" + "Ab".repeat(20)
const params = (chain: string, address = ca) => new URLSearchParams({ detailChain: chain, detailCa: address })

test("R1 rejects ambiguous asset and separates EVM identities", () => {
  expect(parseDetail(new URLSearchParams())).toBeNull()
  expect(() => parseDetail(params("evm"))).toThrow()
  expect(() => parseDetail(params("bsc", "0x"))).toThrow()
  expect(assetKey(parseDetail(params("ethereum"))!)).toBe("ethereum:" + ca.toLowerCase())
  expect(assetKey(parseDetail(params("bsc"))!)).toBe("bsc:" + ca.toLowerCase())
})
test("keeps Solana case", () => {
  const mint = "So11111111111111111111111111111111111111112"
  expect(assetKey(parseDetail(params("solana", mint))!)).toBe("solana:" + mint)
  expect(() => parseDetail(params("solana", ca))).toThrow()
})
test("rejects repeated detail params", () => {
  const search = params("bsc")
  search.append("detailCa", ca)
  expect(() => parseDetail(search)).toThrow()
  search.delete("detailCa")
  expect(() => parseDetail(search)).toThrow()
})

test("prototype preserves unknown, true zero and exact cash values", () => {
  const sol = { chain: "solana", ca: "A".repeat(43) + "B" } as const
  const now = 1800000000000
  expect(exampleDetail(sol, 6, now)?.trades.m5.data?.netBuyUsd).toBeNull()
  expect(exampleDetail(sol, 9, now)?.trades.m5.data?.sellUsd).toBe("0")
  expect(exampleDetail(sol, 13, now)).toBeNull()
  const flap = exampleDetail({ chain: "bsc", ca }, 1, now)!
  expect(flap.trades.m5.data).toMatchObject({ netBuyUsd: "5400", buySharePct: 70 })
  expect(flap.sale.data?.progressPct).toBe(72.48)
})
