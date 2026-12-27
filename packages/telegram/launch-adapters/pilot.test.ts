import { expect, test } from "bun:test"
import samples from "./dbc-samples.json"
import replay from "./dbc-replay.json"
import { readPilot } from "./pilot"

const asset = { chain: "solana", ca: replay[0].keys[0] } as const
const now = replay[0].now

test("finalized DBC pools match initialization accounts, distinct configs and quote thresholds", async () => {
  for (const [i, row] of replay.entries()) {
    const sample = samples[i]
    const result = await readPilot(
      { chain: "solana", ca: sample.keys[0] },
      async (_, init) => {
        const params = JSON.parse(String(init.body)).params
        expect(params).toEqual([
          row.keys,
          { commitment: "finalized", encoding: "base64", dataSlice: { offset: 0, length: 424 } },
        ])
        expect(params[0][4 + i]).toBe(sample.keys[2])
        expect(params[0][9 + i]).toBe(sample.keys[1])
        return Response.json(row.body)
      },
      row.now,
    )
    expect(result.data?.instance).toBe(sample.keys[1])
    expect(result.data?.snapshot?.height).toBe(row.body.result.context.slot)
    if (i === 0 || i === 2) {
      expect(result.data).toMatchObject({
        protocol: "Meteora DBC",
        phase: "active",
        verification: "verified",
        basis: "migration",
        numeratorRaw: i === 0 ? "1" : "27",
        denominatorRaw: i === 0 ? "85000000000" : "85994066487",
        ratioPct: "<0.01",
        expiresAtMs: row.now + 45000,
        unit: { id: sample.keys[3], decimals: 9 },
      })
      continue
    }
    expect(result.reason).toBe("migration_unverified")
    expect(result.data?.ratioPct).toBeNull()
    expect(result.data?.phase).toBe("unknown")
  }
})

function change(index: number, edit: (data: Buffer) => void) {
  const body = structuredClone(replay[0].body)
  const account = body.result.value[index]!
  const data = Buffer.from(account.data[0], "base64")
  edit(data)
  account.data[0] = data.toString("base64")
  return readPilot(asset, async () => Response.json(body), now)
}

test("synthetic reserve changes, virtual amounts and fees excluded, target does not imply migration", async () => {
  for (const [value, pct] of [
    [0n, "0.00"],
    [84999999999n, "99.99"],
    [42500000000n, "50.00"],
  ] as const) {
    const reading = await change(9, (p) => {
      p.writeBigUInt64LE(value, 240)
    })
    expect(reading.data?.ratioPct).toBe(pct)
  }
  const goal = await change(9, (p) => {
    p.writeBigUInt64LE(85000000000n, 240)
  })
  expect(goal.data?.phase).toBe("goalReached")
  expect(goal.data?.ratioPct).toBeNull()
  expect(
    (
      await change(9, (p) => {
        p.writeBigUInt64LE(0n, 240)
        p.writeBigUInt64LE(999999999n, 296)
      })
    ).data?.phase,
  ).toBe("scheduled")
})

test("synthetic mismatches withdraw numeric values", async () => {
  for (const [index, offset, reason] of [
    [0, 44, "unit_mismatch"],
    [1, 44, "unit_mismatch"],
    [2, 0, "source_error"],
    [3, 4, "unsupported_version"],
    [4, 236, "unsupported_version"],
    [4, 8, "unit_mismatch"],
    [9, 0, "unsupported_version"],
    [9, 136, "progress_conflict"],
    [9, 72, "progress_conflict"],
    [9, 308, "unsupported_version"],
  ] as const) {
    const result = await change(index, (data) => {
      data[offset] ^= 255
    })
    expect(result.reason).toBe(reason)
    expect(result.data).toBeNull()
  }
  const missing = await change(4, (c) => {
    c.fill(0, 264, 272)
  })
  expect(missing.reason).toBe("no_target")
  expect(missing.data?.ratioPct).toBeNull()
})

test("wrong owner, ambiguous instance, miss and transport failures are distinct", async () => {
  const body = structuredClone(replay[0].body)
  const send = async () => Response.json(body)
  const values = body.result.value
  values[10] = values[9]
  expect((await readPilot(asset, send, now)).state).toBe("conflict")
  values[10] = null
  values[9]!.owner = values[0]!.owner
  expect((await readPilot(asset, send, now)).reason).toBe("unsupported_version")
  values[9] = null
  expect((await readPilot(asset, send, now)).state).toBe("missing")
  expect((await readPilot(asset, async () => new Response(null, { status: 429 }), now)).reason).toBe(
    "limited",
  )
  expect(
    (
      await readPilot(
        asset,
        async () => {
          throw Error("timeout")
        },
        now,
      )
    ).reason,
  ).toBe("timeout")
  expect((await readPilot({ ...asset, chain: "bsc" }, send, now)).state).toBe("unsupported")
})
