import { z } from "zod"
import { publishFour, fourState, quoteCurrency, sold } from "./curve"
import { flapState, pool, poolInfo, portal } from "./flap"
import { blankProgress, ratioPct } from "./launch-progress"
import { bsc, type Transport } from "./rpc"
import type { Asset, Launch, ProgressEvidence, Reading, Sale, State } from "./token-data"

// The scheduler wraps the same endpoint in a new transport each refresh. Reprobe on discovery.
let numberOnly = false
const helper = "0xf251f83e40a78868fcfa3fa4599dad6494e46034"
const block = z.object({
  number: z.string().regex(/^0x[1-9a-f][a-f0-9]*$/i),
  hash: z.string().regex(/^0x(?!0{64})[a-f0-9]{64}$/i),
  timestamp: z
    .string()
    .regex(/^0x[0-9a-f]+$/i)
    .optional(),
})
const envelope = z.object({
  result: z.unknown().optional(),
  error: z
    .object({ code: z.number(), message: z.string().optional(), data: z.unknown().optional() })
    .optional(),
})

export async function readBscProgress(
  asset: Asset,
  send: Transport,
  now: number,
  enabled: ReadonlySet<string>,
  known?: string,
): Promise<ProgressEvidence> {
  const ca = asset.ca.toLowerCase()
  if (asset.chain !== "bsc" || !/^0x(?!0{40})[a-f0-9]{40}$/.test(ca)) return empty("ambiguous_chain")
  const prior = known && enabled.has(known) && (known === "four" || known === "flap") ? known : undefined
  const four = enabled.has("four") && prior !== "flap"
  const flap = enabled.has("flap") && prior !== "four"
  if (!four && !flap) return empty("unknown_protocol")
  const signal = AbortSignal.timeout(8000)
  const arg = ca.slice(2).padStart(64, "0")
  let calls = 0
  const limit = prior ? 4 : 8
  const request = async (method: string, params: unknown[]) => {
    if (++calls > limit) throw Error("limited")
    const response = await send(bsc, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
    if (response.status === 429) throw Error("limited")
    if (!response.ok) throw Error("source_error")
    const reply = envelope.parse(await response.json())
    const error = reply.error
    if (!error && typeof reply.result === "string") return reply.result
    if (!error && method === "eth_getBlockByNumber") return reply.result
    if (!error) throw Error("source_error")
    if (error.code === -32005 || /429|rate limit/i.test(error.message ?? "")) throw Error("limited")
    if (error.code === -32602) throw Error("block_parameter")
    if (/not canonical|header not found/i.test(error.message ?? "")) throw Error("reorg")
    const to = z.object({ to: z.string() }).safeParse(params[0]).data?.to
    if (to === portal && error.data === "0xde6137d1" + arg) return null
    if (to === pool && error.data === "0x9bb6bf4a" + arg) return null
    throw Error("source_error")
  }

  async function read(): Promise<ProgressEvidence> {
    // A confirmed mapping on the fixed BSC transport already includes chain identity.
    if (!prior && (await request("eth_chainId", [])) !== "0x38") return empty("ambiguous_chain")
    const head = block.parse(await request("eth_getBlockByNumber", ["latest", false]))
    const height = Number(head.number)
    const sourceAtMs = head.timestamp ? Number(head.timestamp) * 1000 : null
    if (sourceAtMs !== null && !Number.isSafeInteger(sourceAtMs)) return empty("source_error")
    if (!Number.isSafeInteger(height)) return empty("source_error")
    const pin = { blockHash: head.hash, requireCanonical: true }
    // Number-only nodes need a final header check. Probe hash support once on discovery.
    let numbered = Boolean(prior && numberOnly)
    const call = async (to: string, data: string) => {
      const query = { to, data }
      if (numbered) return request("eth_call", [query, head.number])
      return request("eth_call", [query, pin]).catch((error) => {
        if (error.message !== "block_parameter") throw error
        numberOnly = true
        numbered = true
        return request("eth_call", [query, head.number])
      })
    }
    const raw = four ? await call(helper, "0x1f69565f" + arg) : undefined
    const info = fourState(raw)
    if (four && !info && raw !== "0x" + "0".repeat(768)) return empty("unsupported_version")
    const curve = flap ? await call(portal, "0x62fafcca" + arg) : null
    const state = curve === null ? undefined : flapState(curve)
    if (state && info) return empty("progress_conflict")
    const record = flap ? await call(pool, "0xbdaa780a" + arg) : null
    const direct = poolInfo(pool, record)
    if (record !== null && !direct) return empty("unsupported_version")
    if (direct && (state || info)) return empty("progress_conflict")

    // Metadata can degrade independently. Never spend the header recheck on decimals.
    const decimals = async (address: string) => {
      if (calls + Number(numbered) >= limit) return
      const value = await call(address, "0x313ce567").catch((error) => {
        if (error.message === "source_error") return
        throw error
      })
      if (typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value) && BigInt(value) <= 36n)
        return Number(BigInt(value))
    }
    const precision = info ? await decimals(ca) : undefined
    const quote = info?.quote ?? state?.quote
    const currency = quote ? quoteCurrency(quote) : ""
    const places = !info && !state ? undefined : currency.startsWith("0x") ? await decimals(currency) : 18
    if (numbered) {
      const end = block.parse(await request("eth_getBlockByNumber", [head.number, false]))
      if (end.number !== head.number || end.hash !== head.hash) return empty("reorg")
    }
    if (!prior) numberOnly = numbered
    if (!info && !state && !direct) return empty(prior ? "progress_conflict" : "unknown_protocol")
    if (info) publishFour(ca, send, raw)
    const source = info ? "four" : "flap"
    const data = blankProgress(asset)
    data.protocol = info ? "Four.meme" : "Flap"
    data.version = info ? "v" + info.version : state ? "0x62fafcca/v" + state.version : "Pool Launch V2"
    data.instance = (info ? helper : state ? portal : pool) + ":" + ca
    data.snapshot = { height, hash: head.hash, observedAtMs: now, finality: "pending" }
    data.expiresAtMs = now + 45000
    const atMs =
      info && info.launch >= 1000000000n && info.launch < 10000000000n ? Number(info.launch) * 1000 : null
    const scheduled = atMs !== null && atMs > (sourceAtMs ?? now)
    const sale: Sale = {
      platform: data.protocol,
      stage: "unknown",
      progressBasis: null,
      progressPct: null,
      estimate: false,
      currency: null,
      reserve: null,
      target: null,
    }
    if (info) {
      if ((scheduled && info.done) || info.remaining > info.initial) return empty("progress_conflict")
      data.phase = scheduled
        ? "scheduled"
        : info.done || (info.initial && !info.remaining)
          ? "goalReached"
          : "active"
      sale.stage = data.phase === "goalReached" ? "complete" : data.phase
      sale.estimate = info.version === 1
      if (!scheduled && info.initial && precision !== undefined && (!info.done || !info.remaining)) {
        data.basis = "sold"
        data.unit = { id: ca, symbol: "TOKEN", decimals: precision }
        data.numeratorRaw = String(info.initial - info.remaining)
        data.denominatorRaw = String(info.initial)
        data.ratioPct = ratioPct(info.initial - info.remaining, info.initial)
        data.verification = sale.estimate ? "estimated" : "verified"
        if (data.phase === "active") {
          sale.progressBasis = "sold"
          sale.progressPct = sold(info.initial, info.remaining)
        }
      }
      // Helper maxFunds is a raise cap. It does not establish the migration condition.
      if (!scheduled && places !== undefined && info.target) {
        sale.target = units(info.target, places)
        data.secondary = {
          basis: null,
          numeratorRaw: String(info.funds),
          denominatorRaw: String(info.target),
          upperRaw: null,
          unit: {
            id: currency === "BNB" ? "bsc:native" : "0x" + info.quote,
            symbol: currency,
            decimals: places,
          },
          ratioPct: null,
          verification: sale.estimate ? "estimated" : "verified",
        }
      }
    }
    if (state?.status === 1n) {
      const scale = 10n ** 18n
      data.phase = state.ratio === scale ? "goalReached" : "active"
      data.basis = "protocolRatio"
      data.unit = { id: "flap:ratio", symbol: "ratio", decimals: 18 }
      data.numeratorRaw = String(state.ratio)
      data.denominatorRaw = String(scale)
      data.ratioPct = ratioPct(state.ratio, scale)
      data.verification = "verified"
      sale.stage = data.phase === "active" ? "active" : "complete"
    }
    if (state?.status === 5n) sale.stage = "staged"
    if (state?.status === 4n && state.listedPool) data.phase = sale.stage = "migrated"
    if (direct) data.phase = sale.stage = "direct"
    const funds = info?.funds ?? state?.funds
    if (funds !== undefined && places !== undefined && !scheduled && (info || data.basis !== null)) {
      sale.currency = currency
      sale.reserve = units(funds, places)
    }
    const reason =
      data.phase === "unknown"
        ? "stage_unverified"
        : data.phase === "active" && !data.ratioPct
          ? precision === undefined
            ? "unit_mismatch"
            : "no_target"
          : info && !scheduled && places === undefined
            ? "unit_mismatch"
            : null
    function reading<T>(value: T | null, issue: string | null): Reading<T> {
      return {
        data: value,
        source,
        state: !value ? "missing" : issue ? "partial" : "ready",
        fetchedAtMs: now,
        sourceAtMs,
        reason: issue,
      }
    }
    return {
      progress: reading(data, reason),
      sale: reading(sale, reason),
      launch: reading<Launch>(atMs ? { atMs, evidence: scheduled ? "scheduled" : "chain" } : null, null),
    }
  }
  return read().catch((error) => {
    if (/429|budget|limited/i.test(String(error))) return empty("limited")
    if (/timeout|timed out|abort/i.test(String(error))) return empty("timeout")
    return empty(
      ["reorg", "unsupported_version", "progress_conflict"].includes(error?.message)
        ? error.message
        : "source_error",
    )
  })
}

function empty(reason: string): ProgressEvidence {
  const state: State =
    reason === "unknown_protocol"
      ? "missing"
      : reason === "limited"
        ? "limited"
        : reason === "unsupported_version"
          ? "unsupported"
          : ["progress_conflict", "ambiguous_chain", "reorg"].includes(reason)
            ? "conflict"
            : "error"
  const value = { data: null, source: null, fetchedAtMs: null, sourceAtMs: null, state, reason }
  return { progress: value, sale: value, launch: value }
}

function units(value: bigint, decimals: number) {
  if (!decimals) return String(value)
  const digits = String(value).padStart(decimals + 1, "0")
  const fraction = digits.slice(-decimals).replace(/0+$/, "")
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "")
}
