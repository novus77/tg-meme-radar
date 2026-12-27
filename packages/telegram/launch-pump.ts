import { z } from "zod"
import { readPump, program, pumpAddress, pumpState, sold } from "./curve"
import { creation } from "./launch-evidence"
import { blankProgress, ratioPct } from "./launch-progress"
import { validSol } from "./market"
import { rpc, sol, type Transport } from "./rpc"
import type { Asset, LaunchProgress, ProgressEvidence, Reading, Sale, State } from "./token-data"

const spl = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
const modern = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
const account = z.object({
  owner: z.string(),
  executable: z.literal(false).optional(),
  data: z.tuple([z.base64(), z.literal("base64")]).transform((value) => Buffer.from(value[0], "base64")),
})
const batch = z.object({
  context: z.object({ slot: z.int().positive() }),
  value: z.tuple([account.nullable(), account.nullable(), account.nullable()]),
})

function failure(error: unknown) {
  if (/429|limited|budget/i.test(String(error))) return "limited"
  return /timeout|abort|timed out/i.test(String(error)) ? "timeout" : "source_error"
}

function missing(state: State, reason: string): Reading<never> {
  return { state, reason, data: null, source: null, fetchedAtMs: null, sourceAtMs: null }
}

function empty(state: State, reason: string): ProgressEvidence {
  const value = missing(state, reason)
  return { progress: value, sale: value, launch: value }
}

// The caller scopes cached creation reserves to this Mint and adapter version.
export async function readPumpProgress(
  asset: Asset,
  send: Transport,
  now: number,
  history: boolean,
  initial?: bigint,
): Promise<ProgressEvidence> {
  if (asset.chain !== "solana" || !validSol(asset.ca)) return empty("missing", "unknown_protocol")
  const address = pumpAddress("bonding-curve", asset.ca)
  const transport: Transport = async (url, init) => {
    const response = await send(url, init)
    if (response.status === 429) throw Error("429")
    return response
  }
  const result = await rpc(
    sol,
    "getMultipleAccounts",
    [[address, pumpAddress("global"), asset.ca], { encoding: "base64", commitment: "finalized" }],
    transport,
  )
    .then((value) => batch.parse(value))
    .catch(failure)
  if (typeof result === "string") return empty(result === "limited" ? "limited" : "error", result)
  const [curve, global, mint] = result.value
  if (curve?.owner !== program) return empty("missing", "unknown_protocol")
  if (!mint || (mint.owner !== spl && mint.owner !== modern)) return empty("conflict", "unit_mismatch")
  const bytes = mint.data
  const extended = mint.owner === modern && bytes.length > 165 && bytes[165] === 1
  if (
    (bytes.length !== 82 && !extended) ||
    bytes[45] !== 1 ||
    bytes[44] > 36 ||
    bytes.readUInt32LE(0) > 1 ||
    bytes.readUInt32LE(46) > 1
  )
    return empty("conflict", "unit_mismatch")

  const data = curve.data
  const config =
    global?.owner === program && [105, 1104].includes(global.data.length) ? global.data : Buffer.alloc(0)
  const info = pumpState(data, config)
  if (!info || ![49, 81, 82, 83, 115, 150, 206].includes(data.length) || data[81] > 1 || data[82] > 1)
    return empty("unsupported", "unsupported_version")
  const height = result.context.slot
  const lookup =
    history && initial === undefined
      ? await creation(asset.ca, address, transport, now, height).catch(failure)
      : undefined
  const event = typeof lookup === "string" ? undefined : lookup
  const supply = data.readBigUInt64LE(40)
  const mayhem = data[81] ?? 0
  if (
    event &&
    ((event.tokenProgram !== null && event.tokenProgram !== mint.owner) ||
      (event.supply !== null && event.supply !== supply) ||
      (event.mayhem !== null && event.mayhem !== mayhem) ||
      (event.quote && !event.quote.equals(data.subarray(83, 115))))
  )
    return empty("conflict", "progress_conflict")

  // Mayhem curves can hold more real tokens than the current Global allocation.
  // Never use an estimate to replace a contradictory creation record.
  const verified = initial ?? (event?.supply && (!mayhem || event.mayhem === 1) ? event.initial : undefined)
  const target = verified ?? (mayhem || event ? 0n : info.initial)
  const inconsistent = info.done !== (info.remaining === 0n)
  const conflict = inconsistent || (target > 0n && (target < info.remaining || target > supply))
  if (!conflict && !mayhem) readPump.publish(address, send, [data, config])
  const usable = !conflict && target > 0n
  const reason = conflict
    ? "progress_conflict"
    : typeof lookup === "string"
      ? lookup
      : !usable || !verified
        ? "no_target"
        : null
  const progress: LaunchProgress = {
    ...blankProgress(asset),
    protocol: "Pump.fun",
    version: "bonding-curve-" + data.length,
    instance: address,
    phase: inconsistent ? "unknown" : info.done ? "goalReached" : "active",
    basis: usable ? "sold" : null,
    numeratorRaw: usable ? String(target - info.remaining) : null,
    denominatorRaw: usable ? String(target) : null,
    unit: { id: asset.ca, symbol: "枚", decimals: bytes[44] },
    ratioPct: usable ? ratioPct(target - info.remaining, target) : null,
    verification: !usable ? "none" : verified ? "verified" : "estimated",
    snapshot: { height, observedAtMs: now, finality: "finalized" },
    expiresAtMs: now + 45000,
  }
  const decimals = info.currency === "SOL" ? 9 : info.currency === "USDC" ? 6 : null
  const raw = String(info.funds).padStart((decimals ?? 0) + 1, "0")
  const active = progress.phase === "active"
  const sale: Sale = {
    platform: progress.protocol,
    stage: active ? "active" : inconsistent ? "unknown" : "complete",
    progressBasis: active && usable ? "sold" : null,
    progressPct: active && usable ? sold(target, info.remaining) : null,
    estimate: progress.verification === "estimated",
    currency: active ? info.currency : null,
    reserve:
      active && decimals
        ? (raw.slice(0, -decimals) + "." + raw.slice(-decimals)).replace(/\.?0+$/, "")
        : null,
    target: null,
  }
  const state: State = conflict ? "conflict" : reason ? "partial" : "ready"
  const reading = { state, reason, source: "pump" as const, fetchedAtMs: now, sourceAtMs: null }
  return {
    progress: { ...reading, data: progress },
    sale: { ...reading, data: sale },
    launch: event
      ? { ...reading, state: "ready", reason: null, data: { atMs: event.atMs, evidence: "chain" } }
      : typeof lookup === "string"
        ? missing(lookup === "limited" ? "limited" : "error", lookup)
        : missing("missing", history && initial === undefined ? "time_unverified" : "not_requested"),
    ...(verified && usable ? { initial: verified } : {}),
  }
}
