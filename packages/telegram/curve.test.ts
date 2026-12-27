import { expect, test } from "bun:test"
import { fourInfo, pumpAddress, pumpInfo, program, readFour, readPump, registerCurveTransport, sold } from "./curve"
import { applyCurve, selectPool } from "./market"
import { Ticker } from "./ticker"
import { baselines } from "./baseline"
import { curveFigures } from "./numbers.js"

const mint = "So" + "1".repeat(39) + "12"
const time = 1800000000000
const empty = selectPool([], mint)
const active = {
  platform: "Pump.fun", currency: "SOL", reserve: 25, target: null, nativePrice: 0.000001,
  priceUsd: 0.00005, rate: 50, reserveUsd: 1250, progress: 60,
}

test("Four.meme checks manager, completion, sale inventory and funds independently", () => {
  const fields = [2n, 0x5c952063c7fc8610ffdb798152d69f0b9550762bn, 0n, 123n, 0n, 0n, 0n, 200n, 800n, 10n, 20n, 0n]
  const read = () => fourInfo("0x" + fields.map(n => n.toString(16).padStart(64, "0")).join(""))
  expect(read()).toMatchObject({ progress: 75, funds: 10n, target: 20n, last: 123n })
  fields[11] = 1n
  expect(read()).toBeUndefined()
  fields[11] = 0n
  fields[7] = 900n
  expect(read()).toBeUndefined()
  fields[7] = 200n
  fields[1] = 123n
  expect(read()).toBeUndefined()
  expect(fourInfo("0x")).toBeUndefined()
})

test("Pump.fun account layout separates virtual pricing and real reserves, rejects completed and truncated data", () => {
  expect(pumpAddress("global")).toBe("4wTV1YmiEkRvAtNtsSGPt" + "UrqRYQMe5SKy2uB4Jjaxnjf")
  const curve = Buffer.alloc(206)
  const global = Buffer.alloc(105)
  curve.write("17b7f83760d8ac60", "hex")
  global.write("a7e8e8b1c86c727f", "hex")
  global.writeBigUInt64LE(800000000000000n, 89)
  curve.writeBigUInt64LE(500000000000000n, 8)
  curve.writeBigUInt64LE(50000000000n, 16)
  curve.writeBigUInt64LE(400000000000000n, 24)
  curve.writeBigUInt64LE(20000000000n, 32)
  expect(pumpInfo(curve, global)).toMatchObject({ progress: 50, currency: "SOL", reserve: 20 })
  expect(pumpInfo(curve, global)?.nativePrice).toBeCloseTo(0.0000001, 12)
  curve[83] = 1
  expect(pumpInfo(curve, global)).toBeUndefined()
  expect(pumpInfo(curve, global, 6)?.reserve).toBe(20000)
  curve[48] = 1
  expect(pumpInfo(curve, global, 6)).toBeUndefined()
  expect(pumpInfo(curve.subarray(0, 40), global)).toBeUndefined()
  curve[48] = 0
  global[0] = 0
  expect(pumpInfo(curve, global, 6)).toBeUndefined()
})

test("Direct curve quote without listings has no invented cap, pool, or baseline", () => {
  const t = new Ticker(mint)
  t.identity = { ok: true, status: "Mint" }
  t.receive(applyCurve(empty, active, []), time, time)
  const q = t.current(time)
  expect(q).toMatchObject({ price: "0.00005", cap: null, ok: true, progress: 60 })
  expect(q.pair).toBeUndefined()
  expect(q.market).toContain("Pump.fun")
  expect(t.samples).toHaveLength(0)
  const db = baselines(1, ":memory:")
  expect(db.compare(mint, undefined, q, time).state).toBe("curve")
  db.close()
  expect(curveFigures(q)[0][1]).toBe("25 SOL")
  expect(applyCurve(empty, undefined, [])).toBe(empty)
})

test("Thin actual reserves, price conflict or missing conversion never manufacture dollar quotes", () => {
  const t = new Ticker(mint)
  t.receive(applyCurve(empty, active, []), time, time)
  t.receive(applyCurve(empty, { ...active, reserveUsd: 999 }, []), time, time)
  const q = t.current(time)
  expect(q.price).toBeUndefined()
  expect(q.curve?.nativePrice).toBeNull()
  expect(q.market).toContain("流动性不足")
  expect(applyCurve(empty, { ...active, reserveUsd: null, priceUsd: null }, []).reason).toBe("awaiting_price")
  expect(applyCurve(empty, active, [{ pair: "abc", liquidity: 2000, price: 0.0001, cap: null }]).reason).toBe("price_conflict")
})

test("A vanished curve clears its price and a migrated pool can start a baseline", () => {
  const t = new Ticker(mint)
  t.identity = { ok: true, status: "Mint" }
  t.receive(applyCurve(empty, active, []), time, time)
  t.receive(empty, time + 1, time + 2)
  expect(t.current(time + 2).price).toBeUndefined()
  expect(t.current(time + 2).curve).toBeUndefined()
  const open = selectPool([{
    chainId: "solana", dexId: "pumpswap", pairAddress: "poolA",
    baseToken: { address: mint, symbol: "COIN" }, quoteToken: { address: "USDC", symbol: "USDC" },
    liquidity: { usd: 10000 }, priceUsd: "0.00012",
  }], mint)
  t.receive(open, time + 3, time + 4)
  expect(t.current(time + 4).pair).toBe("poolA")
  expect(t.samples).toHaveLength(1)
})

test("Four scheduled and sold-out records never qualify for legacy curve pricing", () => {
  const fields = [2n, 0x5c952063c7fc8610ffdb798152d69f0b9550762bn, 0n, 123n, 0n, 0n, 9999999999n, 1n, 100000n, 10n, 20n, 0n]
  const read = () => fourInfo("0x" + fields.map(n => n.toString(16).padStart(64, "0")).join(""))
  expect(read()).toBeUndefined()
  fields[6] = 0n
  expect(read()?.progress).toBe(99.99)
  fields[7] = 0n
  expect(read()).toBeUndefined()
})

test("sold retains small positive percentages even for large reserves", () => {
  const initial = 10n ** 18n
  expect(sold(initial, initial)).toBe(0)
  expect(sold(initial, initial - 1n)).toBe(1e-16)
  expect(sold(10000n, 9999n)).toBe(0.01)
  expect(sold(initial, 1n)).toBe(99.99)
})

test("Four shares only verified responses across registered transports for the same address", async () => {
  const ca = "0x" + "A".repeat(40)
  const fields = [2n, 0x5c952063c7fc8610ffdb798152d69f0b9550762bn, ...Array(10).fill(0n)]
  const result = "0x" + fields.map(n => n.toString(16).padStart(64, "0")).join("")
  let calls = 0
  const first = async () => {
    calls++
    if (calls === 1) return new Response(null, { status: 429 })
    return Response.json({ result: calls === 2 ? "0x" : result })
  }
  const second = async () => Response.json({ result: "0x" })
  registerCurveTransport(first)
  registerCurveTransport(second)
  await expect(readFour(ca, first)).rejects.toThrow()
  expect(await readFour(ca, first)).toBe("0x")
  const pending = readFour(ca, first)
  expect(await readFour(ca.toLowerCase(), second)).toBe(result)
  expect(await pending).toBe(result)
  expect(await readFour(ca, second)).toBe(result)
  expect(await readFour("0x" + "b".repeat(40), second)).toBe("0x")
  expect(await readFour(ca, async () => second())).toBe("0x")
  expect(calls).toBe(3)
})

test("Pump keeps address case, retries malformed accounts and expires successful reads", async () => {
  const curve = Buffer.alloc(49)
  const send = async () => Response.json({
    result: { value: [{ owner: program, data: [curve.toString("base64"), "base64"] }, null] },
  })
  const missing = async () => Response.json({ result: null })
  registerCurveTransport(send)
  registerCurveTransport(missing)
  expect((await readPump(mint, send))?.[0][0]).toBe(0)
  curve.write("17b7f83760d8ac60", "hex")
  const pending = readPump(mint, send)
  expect((await readPump(mint, missing))?.[0]).toEqual(curve)
  await pending
  expect((await readPump(mint, missing))?.[0]).toEqual(curve)
  expect(await readPump(mint.toLowerCase(), missing)).toBeUndefined()
  expect(await readPump(mint, async () => missing())).toBeUndefined()
  await Bun.sleep(2010)
  expect(await readPump(mint, missing)).toBeUndefined()
})
