import { expect, test } from "bun:test"
import { base58 } from "@scure/base"
import { program, pumpAddress } from "./curve"
import { readPumpProgress } from "./launch-pump"
import type { Transport } from "./rpc"

const now = 1797397000000
const asset = { chain: "solana", ca: base58.encode(Buffer.alloc(32, 8)) } as const
const owner = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"

function account(data: Buffer, owner = program) {
  return { data: [data.toString("base64"), "base64"], owner }
}

function mint() {
  const bytes = Buffer.alloc(82)
  bytes[44] = 6
  bytes[45] = 1
  return account(bytes, owner)
}

function fixture() {
  const curve = Buffer.alloc(206)
  curve.write("17b7f83760d8ac60", "hex")
  curve.writeBigUInt64LE(300n, 24)
  curve.writeBigUInt64LE(1000000000n, 32)
  curve.writeBigUInt64LE(1000000n, 40)
  const global = Buffer.alloc(1104)
  global.write("a7e8e8b1c86c727f", "hex")
  global.writeBigUInt64LE(1000n, 89)
  const event = Buffer.alloc(254)
  event.write("1b72a94ddeeb6376", "hex")
  event.set(base58.decode(asset.ca), 20)
  event.set(base58.decode(pumpAddress("bonding-curve", asset.ca)), 52)
  event.writeBigInt64LE(1700000000n, 148)
  event.writeBigUInt64LE(800n, 172)
  event.writeBigUInt64LE(1000000n, 180)
  event.set(base58.decode(owner), 188)
  const calls: string[] = []
  const config = { slot: 90, mint: mint(), owner: program, status: 200 }
  const send: Transport = async (_, init) => {
    const body = JSON.parse(String(init.body))
    calls.push(body.method)
    expect(body.params[1].commitment).toBe("finalized")
    if (body.method === "getMultipleAccounts") {
      expect(body.params[0]).toEqual([
        pumpAddress("bonding-curve", asset.ca),
        pumpAddress("global"),
        asset.ca,
      ])
      return Response.json({
        result: {
          context: { slot: 100 },
          value: [account(curve, config.owner), account(global), config.mint],
        },
      })
    }
    if (body.method === "getSignaturesForAddress")
      return Response.json(
        { result: [{ signature: base58.encode(Buffer.alloc(64, 1)), err: null }] },
        { status: config.status },
      )
    return Response.json({
      result: {
        slot: config.slot,
        meta: {
          err: null,
          logMessages: [
            "Program " + program + " invoke [1]",
            "Program data: " + event.toString("base64"),
            "Program " + program + " success",
          ],
        },
      },
    })
  }
  return {
    calls,
    config,
    event,
    curve,
    global,
    read: (history = true, initial?: bigint) => readPumpProgress(asset, send, now, history, initial),
  }
}

test("creation overrides Global without pool or quote, cached target survives sellback", async () => {
  const f = fixture()
  const first = await f.read()
  expect(first.progress.data).toMatchObject({
    protocol: "Pump.fun",
    phase: "active",
    basis: "sold",
    ratioPct: "62.50",
    verification: "verified",
    numeratorRaw: "500",
    denominatorRaw: "800",
    unit: { decimals: 6, id: asset.ca },
    snapshot: { height: 100, finality: "finalized", observedAtMs: now },
    expiresAtMs: now + 45000,
  })
  expect(first.launch.data?.atMs).toBe(1700000000000)
  expect(first.sale.data?.reserve).toBe("1")
  f.curve.writeBigUInt64LE(400n, 24)
  f.global.writeBigUInt64LE(600n, 89)
  expect((await f.read(true, first.initial)).progress.data?.ratioPct).toBe("50.00")
  expect(f.calls).toHaveLength(4)
})

test("Global is only an estimate and never cached, missing or contradictory targets do not generate zero", async () => {
  const f = fixture()
  const estimate = await f.read(false)
  expect(estimate.progress.data).toMatchObject({ ratioPct: "70.00", verification: "estimated" })
  expect(estimate.initial).toBeUndefined()
  f.event.writeBigUInt64LE(0n, 172)
  expect((await f.read()).progress.data?.ratioPct).toBeNull()
  f.event.writeBigUInt64LE(200n, 172)
  expect((await f.read()).progress.reason).toBe("progress_conflict")
  f.curve.writeBigUInt64LE(99999n, 24)
  expect((await f.read(false, 100000n)).progress.data?.ratioPct).toBe("<0.01")
  expect((await f.read(false, 99999n)).progress.data?.ratioPct).toBe("0.00")
})

test("completion requires zero remaining and does not prove migration", async () => {
  const f = fixture()
  f.curve[48] = 1
  expect((await f.read()).progress.data?.phase).toBe("unknown")
  f.curve.writeBigUInt64LE(0n, 24)
  const result = await f.read()
  expect(result.progress.data).toMatchObject({ phase: "goalReached", ratioPct: "100.00" })
  expect(result.sale.data?.stage).toBe("complete")
  f.curve[48] = 0
  expect((await f.read()).progress.data?.ratioPct).toBeNull()
})

test("creation cannot postdate the batch or disagree with its Mint, PDA, supply or quote", async () => {
  const f = fixture()
  f.config.slot = 101
  expect((await f.read()).initial).toBeUndefined()
  for (const offset of [20, 52, 180, 188, 220, 222]) {
    const sample = fixture()
    sample.event[offset] ^= 1
    expect((await sample.read()).initial).toBeUndefined()
  }
  f.config.mint.owner = program
  expect((await f.read()).progress.reason).toBe("unit_mismatch")
  f.config.owner = owner
  expect((await f.read()).progress.reason).toBe("unknown_protocol")
})

test("history quota and account failures remain distinct from unregistered curves", async () => {
  const f = fixture()
  f.config.status = 429
  expect((await f.read()).launch.state).toBe("limited")
  expect(
    (await readPumpProgress(asset, async () => new Response(null, { status: 429 }), now, false)).progress
      .reason,
  ).toBe("limited")
  expect(
    (
      await readPumpProgress(
        asset,
        async () => {
          throw Error("timeout")
        },
        now,
        false,
      )
    ).progress.reason,
  ).toBe("timeout")
})

test("five frozen Mayhem curves exceed Global, synthetic Mint added only for adapter replay", async () => {
  const tape = await Bun.file(new URL("./fixtures/token-data/coverage/mayhem.jsonl", import.meta.url)).text()
  const heights = [482079548, 482079828, 482080111, 482080394, 482080679]
  const seen: number[] = []
  for (const line of tape.trim().split("\n")) {
    const row = JSON.parse(line)
    if (row.chain !== "solana") continue
    const sample = row.tape[0]
    const result = sample.data.result
    if (!heights.includes(result?.context?.slot)) continue
    seen.push(result.context.slot)
    expect(JSON.parse(sample.body).params[0][0]).toBe(pumpAddress("bonding-curve", row.ca))
    const curve = Buffer.from(result.value[0].data[0], "base64")
    expect(curve[81]).toBe(1)
    expect(curve.readBigUInt64LE(24)).toBeGreaterThan(793100000000000n)
    const send: Transport = async () =>
      Response.json({ result: { ...result, value: [...result.value, mint()] } })
    const evidence = await readPumpProgress({ chain: "solana", ca: row.ca }, send, row.at, false)
    expect(evidence.progress.data).toMatchObject({ phase: "active", ratioPct: null, verification: "none" })
    expect(evidence.progress.reason).toBe("no_target")
    expect(evidence.sale.data?.progressPct).toBeNull()
  }
  expect(seen).toEqual(heights)
})

test("Mayhem needs matching creation parameters even when remaining fits Global", async () => {
  const f = fixture()
  f.curve[81] = 1
  f.event[220] = 1
  expect((await f.read(false)).progress.data?.ratioPct).toBeNull()
  expect((await f.read()).progress.data).toMatchObject({ verification: "verified", ratioPct: "62.50" })
  f.curve.writeBigUInt64LE(801n, 24)
  const invalid = await f.read()
  expect(invalid.progress.reason).toBe("progress_conflict")
  expect(invalid.progress.data?.ratioPct).toBeNull()
  expect(invalid.initial).toBeUndefined()
})
