import { test, expect } from "bun:test"
import { parseTarget, canonical } from "./target.js"
const sol = "So" + "1".repeat(39) + "12"
const bsc = "0x" + "aB".repeat(20)
test("S01 GMGN strips referral and query, preserves mint case", () => {
  expect(parseTarget("https://gmgn.ai/sol/token/ref_x_" + sol + "?ref=ignore#test")).toEqual({
    kind: "token",
    chain: "solana",
    id: sol,
  })
  expect(parseTarget("https://gmgn.ai/bsc/token/" + bsc + "/").id).toBe(bsc.toLowerCase())
  expect(canonical("solana", "A".repeat(32))).toBeUndefined()
})
test("S01 DEX pool not token; unsupported URLs clear target", () => {
  expect(parseTarget("https://dexscreener.com/solana/" + sol.toLowerCase()).kind).toBe("pair")
  expect(parseTarget("https://dexscreener.com/bsc/" + bsc)).toEqual({
    kind: "pair",
    chain: "bsc",
    id: bsc.toLowerCase(),
  })
  for (const url of [
    undefined,
    "invalid",
    "http://gmgn.ai/sol/token/" + sol,
    "https://gmgn.ai.evil.com/sol/token/" + sol,
    "https://gmgn.ai/sol/token/short",
    "https://gmgn.ai/bsc/",
    "https://dexscreener.com/eth/" + bsc,
  ])
    expect(parseTarget(url)).toBeUndefined()
})

test("Debot accepts only token paths, drops referrals and preserves Solana case", () => {
  expect(parseTarget("https://debot.ai/token/bsc/316685_" + bsc + "?ref=ignore#x")).toEqual({
    chain: "bsc",
    kind: "token",
    id: bsc.toLowerCase(),
  })
  expect(parseTarget("https://debot.ai/token/sol/" + sol).id).toBe(sol)
  expect(parseTarget("https://debot.ai/token/solana/ref_" + sol).id).toBe(sol)
  for (const url of [
    "https://debot.ai.evil.com/token/bsc/",
    "https://debot.ai/token/base/",
    "https://debot.ai/wallet/bsc/",
    "http://debot.ai/token/bsc/",
  ])
    expect(parseTarget(url + bsc)).toBeUndefined()
})

test("explicit Ethereum pool and strict URL paths", () => {
  expect(parseTarget("https://dexscreener.com/ethereum/" + bsc)).toEqual({
    kind: "pair",
    chain: "ethereum",
    id: bsc.toLowerCase(),
  })
  for (const path of ["../bsc/token/", "bsc/../bsc/token/", "bsc\\token/", "bsc/token/%", "ethereum/token/"])
    expect(parseTarget("https://gmgn.ai/" + path + bsc)).toBeUndefined()
})

test("Ethereum token URLs retain their network even for a shared EVM address", () => {
  for (const base of ["https://gmgn.ai/eth/token/", "https://debot.ai/token/eth/"]) {
    expect(parseTarget(base + bsc + "?ref=discard")).toEqual({
      kind: "token",
      chain: "ethereum",
      id: bsc.toLowerCase(),
    })
    expect(parseTarget(base + sol)).toBeUndefined()
  }
})
