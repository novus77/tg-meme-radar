import { z } from "zod"
import { dopplerLaunch } from "./eth-doppler"
import { airlock, dopplerLive, readDopplerRegistry } from "./eth-registry"
import { deploymentRpc } from "./eth-time"
import { blankProgress, ratioPct } from "./launch-progress"
import type { Transport } from "./rpc"
import type { Asset, LaunchProgress, Reading } from "./token-data"

type Result = Reading<LaunchProgress>
type Registry = Extract<Awaited<ReturnType<typeof readDopplerRegistry>>, { ref: unknown }>
type Read = Parameters<typeof readDopplerRegistry>[3]
const units = new Map([
  ["native", { symbol: "ETH", decimals: 18 }],
  ["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", { symbol: "WETH", decimals: 18 }],
  ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", { symbol: "USDC", decimals: 6 }],
])

// E2 audit inputs are scoped to one version. Never mix archive rows into live observations.
type Audit = {
  independentCAs: number
  activeCAs: number
  unlistedCAs: number
  nearTargetCAs: number
  completedCAs: number
  controls: number
  recomputedCAs: number
  consecutiveLiveHeightsForOneCA: number
  verifiedChange: boolean
  recall: number
  coverage: number
  freshness: number
  maxErrorPp: number
  registrationAndAccuracyPassed: boolean
  terminalControlsPassed: boolean
  budgetAndLatencyPassed: boolean
  clientsAndRollbackPassed: boolean
}

export function passesEthSaleAudit(audit: Audit) {
  return (
    audit.independentCAs >= 20 &&
    audit.activeCAs >= 10 &&
    audit.unlistedCAs >= 5 &&
    audit.nearTargetCAs >= 3 &&
    audit.completedCAs >= 3 &&
    audit.controls >= 10 &&
    audit.recomputedCAs >= 3 &&
    audit.consecutiveLiveHeightsForOneCA >= 3 &&
    audit.verifiedChange &&
    audit.recall >= 0.95 &&
    audit.coverage >= 0.9 &&
    audit.freshness >= 0.95 &&
    audit.maxErrorPp <= 0.01 &&
    audit.registrationAndAccuracyPassed &&
    audit.terminalControlsPassed &&
    audit.budgetAndLatencyPassed &&
    audit.clientsAndRollbackPassed
  )
}

const released: ReadonlyMap<string, Audit> = new Map()
export function ethSaleEligible(version: string) {
  const audit = released.get(version)
  return dopplerLive && !!audit && passesEthSaleAudit(audit)
}

export async function readEthSale(_asset: Asset, _send: Transport, now: number): Promise<Result> {
  // No live polling implementation is approved, even if environment switches are set.
  return failure(now, "unsupported", "unsupported_version")
}

function failure(now: number, state: Result["state"], reason: string): Result {
  return { state, reason, data: null, source: "doppler", fetchedAtMs: now, sourceAtMs: null }
}

const envelope = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string().optional() }).nullish(),
})

// Explicit archive transport only. On a node without EIP-1898 restart the entire read by height.
export async function replayEthSale(
  asset: Asset,
  height: number,
  hash: string,
  send: Transport,
  now: number,
): Promise<Result> {
  const read: Read = async (method, params) => {
    const response = await send(deploymentRpc, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
    if (response.status === 429) throw Error("limited")
    if (!response.ok) throw Error("source_error")
    const body = envelope.parse(await response.json())
    if (!body.error) return body.result
    const message = body.error.message ?? ""
    if ([-32005, -32016, 429].includes(body.error.code) || /quota|rate limit|too many|429/i.test(message))
      throw Error("limited")
    if (/not canonical|non.canonical/i.test(message)) throw Error("reorg")
    if (body.error.code === -32602 && typeof params[1] === "object") throw Error("hash_unsupported")
    throw Error("source_error")
  }
  const collect = async (byNumber: boolean) => {
    const registry = await readDopplerRegistry(asset, height, hash, read, byNumber)
    if (!registry) return failure(now, "unsupported", "unsupported_version")
    if (!registry.identity)
      return failure(now, registry.reason === "unknown_protocol" ? "missing" : "conflict", registry.reason)
    return readDopplerState(registry, read, now)
  }
  return collect(false)
    .catch((error) => {
      if (error instanceof Error && error.message === "hash_unsupported") return collect(true)
      throw error
    })
    .catch((error) => {
      if (/429|limited|budget/i.test(String(error))) return failure(now, "limited", "limited")
      if (/timeout|timed out/i.test(String(error))) return failure(now, "error", "timeout")
      if (error instanceof Error && error.message === "reorg") return failure(now, "conflict", "reorg")
      return failure(now, "error", "source_error")
    })
}

const uint = z
  .string()
  .regex(/^0x[0-9a-f]{64}$/)
  .transform(BigInt)
const tuple = z.string().regex(/^0x[0-9a-f]{384}$/)
const seconds = z
  .bigint()
  .positive()
  .transform((n) => Number(n * 1000n))
  .pipe(z.int())
const flag = uint.pipe(z.union([z.literal(0n), z.literal(1n)]))
const migrate = "0x2a05bb717043f3a794e94382bf63f2e275ecafc41be9b63c34f16d58da9822ca"

// Internal archive step. Input must be the registry result for this exact block.
export async function readDopplerState(registry: Registry, read: Read, now: number): Promise<Result> {
  const point = registry.identity
  const asset = { chain: "ethereum", ca: point.asset } as const
  const atMs = seconds.parse(
    BigInt(
      z
        .string()
        .regex(/^0x[0-9a-f]+$/)
        .parse(registry.timestamp),
    ),
  )
  const number = "0x" + point.blockNumber.toString(16)
  const conflict = () => failure(now, "conflict", "progress_conflict")
  if (typeof registry.ref === "string" ? registry.ref !== number : registry.ref.blockHash !== point.blockHash)
    return conflict()
  const call = (data: string) => read("eth_call", [{ to: point.instance, data }, registry.ref])
  if (!flag.parse(await call("0x392e53cd"))) return failure(now, "missing", "unknown_protocol")
  const startMs = seconds.parse(uint.parse(await call("0x39518b5e")))
  const endMs = seconds.parse(uint.parse(await call("0x6c47a6c3")))
  const minimum = uint.parse(await call("0x897479cb"))
  const upper = uint.parse(await call("0xd65b4cb9"))
  const early = flag.parse(await call("0xa4dee155"))
  const refund = flag.parse(await call("0xd0c52e21"))
  // Doppler 5aa31e1 state() word 3 is net totalProceeds, excluding fees.
  const state = tuple.parse(await call("0xc19d93fb"))
  const amount = BigInt("0x" + state.slice(194, 258))
  if (
    startMs >= endMs ||
    minimum > upper ||
    (atMs < startMs && (early || refund || amount)) ||
    (early && (refund || amount < upper)) ||
    (refund && (atMs < endMs || amount >= minimum)) ||
    (!early && upper > 0n && amount >= upper)
  )
    return conflict()

  const tx =
    !refund && (early || (atMs >= endMs && amount >= minimum)) && !/^0x0+$/.test(registry.migrationPool)
      ? await migration(registry, read)
      : undefined
  if (typeof registry.ref === "string") {
    const last = z
      .object({ hash: z.string(), number: z.string() })
      .parse(await read("eth_getBlockByNumber", [number, false]))
    if (last.hash !== point.blockHash || last.number !== number) return failure(now, "conflict", "reorg")
  }

  const unit = units.get(point.token)
  const quantity = (raw: bigint) => (unit ? { ...point, decimals: unit.decimals, raw } : null)
  const phase = tx ? "migrated" : refund ? "refunding" : early ? "ended" : "active"
  const launch = dopplerLaunch({
    ...point,
    verified: true,
    atMs,
    startMs,
    endMs,
    finality: "unknown",
    currency: unit?.symbol ?? null,
    decimals: unit?.decimals ?? null,
    minimum: quantity(minimum),
    upper: quantity(upper),
    amount: quantity(amount),
    states: phase === "active" && (atMs < startMs || atMs >= endMs) ? [] : [{ ...point, phase }],
  })
  const active = launch.phase === "active"
  const reason = !unit ? "unit_mismatch" : active && !minimum ? "no_target" : null
  return {
    state: reason ? "partial" : "ready",
    reason,
    source: "doppler",
    fetchedAtMs: now,
    sourceAtMs: atMs,
    data: {
      ...blankProgress(asset),
      protocol: "Doppler",
      version: point.version,
      instance: point.instance,
      phase: launch.phase,
      basis: active ? "minimumRaise" : null,
      numeratorRaw: active ? launch.amountRaw : null,
      denominatorRaw: active ? launch.targetRaw : null,
      upperRaw: active ? launch.upperRaw : null,
      unit: unit ? { id: point.token, ...unit } : null,
      ratioPct: active && unit ? ratioPct(amount, minimum) : null,
      verification: reason ? "none" : "verified",
      snapshot: {
        height: point.blockNumber,
        hash: point.blockHash,
        observedAtMs: atMs,
        finality: "unknown",
        ...(tx && { tx }),
      },
      expiresAtMs: atMs + 45000,
    },
  }
}

// Airlock sets migrationPool at creation. Only its Migrate(asset,pool) log proves migration here.
async function migration(registry: Registry, read: Read) {
  const point = registry.identity
  const topics = [
    migrate,
    ...[point.asset, registry.migrationPool].map((a) => "0x" + a.slice(2).padStart(64, "0")),
  ]
  const range =
    typeof registry.ref === "string"
      ? { fromBlock: registry.ref, toBlock: registry.ref }
      : { blockHash: point.blockHash }
  const logs = z
    .array(
      z.object({
        address: z.literal(airlock),
        blockHash: z.literal(point.blockHash),
        blockNumber: z.literal("0x" + point.blockNumber.toString(16)),
        topics: z.tuple([z.literal(topics[0]), z.literal(topics[1]), z.literal(topics[2])]),
        removed: z.literal(false),
        data: z.literal("0x"),
        transactionHash: z.string().regex(/^0x[0-9a-f]{64}$/),
      }),
    )
    .max(1)
    .parse(await read("eth_getLogs", [{ address: airlock, topics, ...range }]))
  return logs[0]?.transactionHash
}
