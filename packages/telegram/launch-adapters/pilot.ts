import { ed25519 } from "@noble/curves/ed25519.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { base58 } from "@scure/base"
import { z } from "zod"
import { blankProgress, ratioPct } from "../launch-progress"
import { validSol } from "../market"
import { rpc, sol, type Transport } from "../rpc"
import type { Asset, LaunchProgress, Reading, State } from "../token-data"

export const pilotKey = "meteora-dbc-v1"
const program = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN"
const spl = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
const modern = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
// Config accounts from confirmed initialization instructions. No sample mint or progress is used at runtime.
const configs = [
  "FRMtGZXhikzpRy2S5iaiTW1axRNZhKZDUoBfWWNZQxrA",
  "BjWRFScSCTWfmrsTq7Ma6cv7eFgS39E3CuXngfYsLD1f",
  "53VvmG94MNULbpW5Nf7rYm14R1oYXedA9fkTkrbaRnvG",
  "7EAGswrWFDADViDxdbr11PF73ZqnrKqLJcTNUkY1TZMk",
  "3Mu3DK9kt5WDp1aK4uCDxQ5HDwPtRTHWx8sWyiDF7w78",
]
const wrapped = "So" + "1".repeat(39) + "12"
const loader = "BPFLoaderUpgradeab1e11111111111111111111111"
const clock = "SysvarC1ock11111111111111111111111111111111"
const deployment = pda(loader, [base58.decode(program)])
const account = z.object({
  executable: z.literal(false),
  owner: z.string(),
  space: z.int().nonnegative(),
  data: z.tuple([z.base64(), z.literal("base64")]).transform((x) => Buffer.from(x[0], "base64")),
})
const batch = z.object({
  context: z.object({ slot: z.int().positive() }),
  value: z.array(account.nullable()).length(4 + configs.length * 2),
})

export async function readPilot(
  asset: Asset,
  send: Transport,
  now: number,
): Promise<Reading<LaunchProgress>> {
  if (asset.chain !== "solana" || !validSol(asset.ca)) return failure("unsupported", "unknown_protocol")
  const pair = [base58.decode(asset.ca), base58.decode(wrapped)].sort((a, b) => Buffer.compare(b, a))
  const pools = configs.map((key) => pda(program, [Buffer.from("pool"), base58.decode(key), ...pair]))
  const keys = [asset.ca, wrapped, clock, deployment, ...configs, ...pools]
  // Limit ProgramData to the same prefix as VirtualPool; PoolConfig's threshold ends at byte 272.
  const result = await rpc(
    sol,
    "getMultipleAccounts",
    [
      keys,
      {
        encoding: "base64",
        commitment: "finalized",
        dataSlice: { offset: 0, length: 424 },
      },
    ],
    async (url, init) => {
      const response = await send(url, { ...init, signal: AbortSignal.timeout(5000) })
      if (response.status === 429) throw Error("limited")
      return response
    },
  ).then(
    (value) => batch.safeParse(value),
    (error) => String(error),
  )
  if (typeof result === "string") {
    if (/limited|budget|429/i.test(result)) return failure("limited", "limited")
    return failure("error", /timeout|abort|timed out/i.test(result) ? "timeout" : "source_error")
  }
  if (!result.success) return failure("error", "source_error")
  const values = result.data.value
  const slot = result.data.context.slot
  const upgrade = values[3]
  if (
    !upgrade ||
    upgrade.owner !== loader ||
    upgrade.data.length < 12 ||
    upgrade.data.readUInt32LE() !== 3 ||
    upgrade.data.readBigUInt64LE(4) !== 457502600n
  )
    return failure("unsupported", "unsupported_version")
  const matches = values.slice(4 + configs.length).flatMap((pool, i) => (pool ? [{ pool, i }] : []))
  if (!matches.length) return failure("missing", "unknown_protocol")
  if (matches.length > 1) return failure("conflict", "progress_conflict")
  const hit = matches[0]
  const config = values[4 + hit.i]
  if (!config) return failure("error", "no_target")
  const c = config.data
  const p = hit.pool.data
  if (
    config.owner !== program ||
    hit.pool.owner !== program ||
    config.space !== 1048 ||
    hit.pool.space !== 424 ||
    c.length < 272 ||
    p.length !== 424 ||
    c.toString("hex", 0, 8) !== "1a6c0e7b74e6812b" ||
    p.toString("hex", 0, 8) !== "d5e005d16245775c" ||
    c[236] !== 1 ||
    c[233] !== 1 ||
    c[234] > 1 ||
    c[237] > 1 ||
    p[305] > 1 ||
    p[308] > 3
  )
    return failure("unsupported", "unsupported_version")
  if (
    base58.encode(p.subarray(72, 104)) !== configs[hit.i] ||
    base58.encode(p.subarray(136, 168)) !== asset.ca
  )
    return failure("conflict", "progress_conflict")
  const mint = values[0]
  const quote = values[1]
  if (
    !mint ||
    mint.owner !== (c[237] ? modern : spl) ||
    p[304] !== c[237] ||
    mint.data.length < 82 ||
    mint.data[45] !== 1 ||
    mint.data[44] !== c[235] ||
    (c[237] ? mint.data[165] !== 1 : mint.space !== 82) ||
    !quote ||
    quote.owner !== spl ||
    quote.space !== 82 ||
    quote.data[45] !== 1 ||
    quote.data[44] !== 9 ||
    c[238] !== 0 ||
    base58.encode(c.subarray(8, 40)) !== wrapped
  )
    return failure("conflict", "unit_mismatch")
  const time = values[2]
  if (!time || time.data.length !== 40 || time.data.readBigUInt64LE() !== BigInt(slot))
    return failure("error", "source_error")
  const timestamp = time.data.readBigInt64LE(32)
  const data: LaunchProgress = {
    ...blankProgress(asset),
    protocol: "Meteora DBC",
    version: "1",
    instance: pools[hit.i],
    snapshot: { height: slot, observedAtMs: now, finality: "finalized" },
    expiresAtMs: now + 45000,
  }
  const reading: Reading<LaunchProgress> = {
    state: "ready",
    source: "meteora",
    data,
    fetchedAtMs: now,
    sourceAtMs: Number(timestamp) * 1000,
    reason: null,
  }
  // A migrated flag alone does not identify the destination pool.
  if (p[305] || p[308] === 3) return { ...reading, state: "partial", reason: "migration_unverified" }
  const reserve = p.readBigUInt64LE(240)
  const target = c.readBigUInt64LE(264)
  if (!target) return { ...reading, state: "partial", reason: "no_target" }
  if (p.readBigUInt64LE(296) > (c[234] ? timestamp : BigInt(slot))) {
    if (reserve || p[308]) return failure("conflict", "progress_conflict")
    return { ...reading, data: { ...data, phase: "scheduled" } }
  }
  if (reserve >= target) return { ...reading, data: { ...data, phase: "goalReached" } }
  if (p[308]) return failure("conflict", "progress_conflict")
  return {
    ...reading,
    data: {
      ...data,
      phase: "active",
      basis: "migration",
      verification: "verified",
      numeratorRaw: String(reserve),
      denominatorRaw: String(target),
      ratioPct: ratioPct(reserve, target),
      unit: { id: wrapped, symbol: "SOL", decimals: 9 },
    },
  }
}

function failure(state: State, reason: string): Reading<LaunchProgress> {
  return { state, reason, source: "rpc", data: null, fetchedAtMs: null, sourceAtMs: null }
}

function pda(owner: string, seeds: Uint8Array[]) {
  const suffix = Buffer.concat([base58.decode(owner), Buffer.from("ProgramDerivedAddress")])
  for (let bump = 255; bump >= 0; bump--) {
    const bytes = sha256(Buffer.concat([...seeds, Buffer.from([bump]), suffix]))
    if (!ed25519.utils.isValidPublicKey(bytes, true)) return base58.encode(bytes)
  }
  throw Error("无法推导 DBC 账户")
}
