import { base58 } from "@scure/base"
import { z } from "zod"
import {
  fourState,
  program,
  pumpAddress,
  pumpState,
  readFour,
  readPump,
  sold,
  quoteCurrency,
  quoteDecimals,
} from "./curve"
import { readFlap } from "./flap"
import { validSol } from "./market"
import { rpc, sol, type Transport } from "./rpc"
import type { Asset, Launch, Reading, Sale, Source, State } from "./token-data"

type Evidence = { sale: Reading<Sale>; launch: Reading<Launch>; initial?: bigint }

function reading<T>(
  data: T | null,
  source: Source | null,
  now: number,
  state: State = data ? "ready" : "missing",
  reason: string | null = null,
): Reading<T> {
  return { data, source, state, reason, fetchedAtMs: data ? now : null, sourceAtMs: null }
}

function empty(state: State): Evidence {
  return { sale: reading<Sale>(null, null, 0, state), launch: reading<Launch>(null, null, 0, state) }
}

function sale(platform: string, stage: Sale["stage"]): Sale {
  return {
    platform,
    stage,
    progressBasis: null,
    progressPct: null,
    estimate: false,
    currency: null,
    reserve: null,
    target: null,
  }
}

function time(seconds: bigint) {
  return seconds >= 1000000000n && seconds < 10000000000n ? Number(seconds) * 1000 : null
}

function units(value: bigint, decimals: number) {
  if (!decimals) return String(value)
  const digits = String(value).padStart(decimals + 1, "0")
  const fraction = digits.slice(-decimals).replace(/0+$/, "")
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "")
}

export async function readLaunchEvidence(
  asset: Asset,
  send: Transport,
  nowMs: number,
  history = true,
  initial?: bigint,
): Promise<Evidence> {
  if (asset.chain === "ethereum") return empty("unsupported")
  if (asset.chain === "solana" && validSol(asset.ca))
    return pump(asset.ca, send, nowMs, history, initial).catch(() => empty("error"))
  if (asset.chain === "bsc" && /^0x[0-9a-fA-F]{40}$/.test(asset.ca))
    return binanceChain(asset.ca.toLowerCase(), send, nowMs)
  return empty("missing")
}

async function binanceChain(ca: string, send: Transport, now: number): Promise<Evidence> {
  const four = await readFour(ca, send)
    .then(fourState)
    .catch(() => null)
  const flap = await readFlap(ca, send).catch(() => null)
  if (four && flap && flap.stage !== "unknown") return empty("conflict")
  if (!four && !flap) return empty(four === null || flap === null ? "error" : "missing")
  const atMs = four && time(four.launch)
  const scheduled = atMs && atMs > now
  const launch = reading<Launch>(
    atMs && !(scheduled && four?.done) ? { atMs, evidence: scheduled ? "scheduled" : "chain" } : null,
    four ? "four" : null,
    now,
  )
  const data = four ? sale("Four.meme", fourStage(four, Boolean(scheduled))) : sale("Flap", flap!.stage)
  const info = four ?? flap
  const source = four ? "four" : "flap"
  if (data.stage !== "active" || !info || !("quote" in info))
    return { sale: reading(data, source, now, data.stage === "unknown" ? "partial" : "ready"), launch }
  data.progressBasis = four ? "sold" : "migration"
  data.progressPct = four
    ? sold(four.initial, four.remaining)
    : "progressPct" in info
      ? info.progressPct
      : null
  data.estimate = four?.version === 1
  data.currency = quoteCurrency(info.quote)
  const decimals = await quoteDecimals(data.currency, send).catch(() => NaN)
  if (decimals <= 36) {
    data.reserve = units(info.funds, decimals)
    if (four?.target) data.target = units(four.target, decimals)
  }
  return {
    sale: reading(
      data,
      source,
      now,
      data.progressPct === null || data.reserve === null ? "partial" : "ready",
    ),
    launch,
  }
}

function fourStage(info: NonNullable<ReturnType<typeof fourState>>, scheduled: boolean) {
  if (info.done) return info.version === 2 ? "migrated" : "complete"
  if (scheduled) return "scheduled"
  return info.remaining ? "active" : "unknown"
}

const supply = z.object({ value: z.object({ decimals: z.int().min(0).max(36) }) })

async function pump(
  mint: string,
  send: Transport,
  now: number,
  history: boolean,
  initial?: bigint,
): Promise<Evidence> {
  const address = pumpAddress("bonding-curve", mint)
  const buffers = await readPump(address, send)
  const info = buffers && pumpState(buffers[0], buffers[1])
  if (!info) return empty("missing")
  const data = sale(
    "Pump.fun",
    info.done ? (info.remaining ? "unknown" : "complete") : info.remaining ? "active" : "unknown",
  )
  if (data.stage === "active") {
    data.currency = info.currency
    const decimals =
      info.currency === "SOL"
        ? 9
        : info.currency === "USDC"
          ? 6
          : await rpc(sol, "getTokenSupply", [info.currency, { commitment: "confirmed" }], send)
              .then((value) => supply.parse(value).value.decimals)
              .catch(() => null)
    if (decimals !== null) data.reserve = units(info.funds, decimals)
  }
  const event = history && !initial ? await creation(mint, address, send, now).catch(() => null) : undefined
  const verified = initial || event?.initial || undefined
  if (data.stage === "active") {
    data.progressBasis = "sold"
    data.progressPct = sold(verified ?? info.initial, info.remaining)
    data.estimate = !verified
  }
  const partial =
    data.stage === "unknown" ||
    (data.stage === "active" && (data.progressPct === null || data.reserve === null))
  return {
    ...(verified ? { initial: verified } : {}),
    sale: reading(data, "pump", now, partial ? "partial" : "ready"),
    launch: reading<Launch>(
      event ? { atMs: event.atMs, evidence: "chain" } : null,
      "pump",
      now,
      event ? "ready" : event === null ? "error" : "missing",
      event ? "按发行平台创建事件" : null,
    ),
  }
}

const signatures = z.array(z.object({ signature: z.string().min(1), err: z.unknown() })).max(1000)
const transaction = z.object({
  slot: z.int().positive().optional(),
  meta: z.object({ err: z.null(), logMessages: z.array(z.string()) }),
})

export async function creation(mint: string, address: string, send: Transport, now: number, height?: number) {
  const commitment = height === undefined ? "confirmed" : "finalized"
  const limit = height === undefined ? 50 : 1000
  const candidates: string[] = []
  let before: string | undefined
  for (let page = 0; page < (height === undefined ? 2 : 1); page++) {
    const rows = signatures.parse(
      await rpc(sol, "getSignaturesForAddress", [address, { limit, before, commitment }], send),
    )
    candidates.push(...rows.filter((row) => row.err === null).map((row) => row.signature))
    if (rows.length < limit) break
    before = rows.at(-1)?.signature
  }
  for (const signature of [...new Set(candidates)].slice(-2).reverse()) {
    if (
      height !== undefined &&
      (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature) || base58.decode(signature).length !== 64)
    )
      continue
    const result = transaction.safeParse(
      await rpc(
        sol,
        "getTransaction",
        [signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment }],
        send,
      ).catch((error) => {
        if (height !== undefined) throw error
        return null
      }),
    )
    if (!result.success) continue
    if (height !== undefined && (!result.data.slot || result.data.slot > height)) continue
    // Attribute program data to the innermost invocation, including CPI.
    const stack: string[] = []
    let found: ReturnType<typeof createEvent>
    for (const line of result.data.meta.logMessages) {
      const invoke = /^Program (\w+) invoke \[(\d+)\]$/.exec(line)
      if (invoke) {
        if (Number(invoke[2]) !== stack.length + 1) break
        stack.push(invoke[1])
        continue
      }
      const exit = /^Program (\w+) (?:success|failed:.*)$/.exec(line)
      if (exit) {
        if (stack.pop() !== exit[1]) break
        if (!line.endsWith(" success")) found = undefined
        if (!stack.length && found) return found
        continue
      }
      if (stack.at(-1) !== program || !line.startsWith("Program data: ")) continue
      const event = createEvent(Buffer.from(line.slice(14), "base64"), mint, address)
      if (event && event.atMs <= now) found = event
    }
  }
}

function createEvent(bytes: Buffer, mint: string, address: string) {
  if (bytes.subarray(0, 8).toString("hex") !== "1b72a94ddeeb6376") return
  // Borsh name, symbol and URI precede four public keys and the timestamp.
  let offset = 8
  for (let i = 0; i < 3; i++) {
    if (offset + 4 > bytes.length) return
    offset += 4 + bytes.readUInt32LE(offset)
  }
  if (
    offset + 136 > bytes.length ||
    base58.encode(bytes.subarray(offset, offset + 32)) !== mint ||
    base58.encode(bytes.subarray(offset + 32, offset + 64)) !== address
  )
    return
  const atMs = time(bytes.readBigInt64LE(offset + 128))
  if (!atMs) return
  const length = bytes.length - offset
  return {
    atMs,
    initial: length >= 160 ? bytes.readBigUInt64LE(offset + 152) : null,
    supply: length >= 168 ? bytes.readBigUInt64LE(offset + 160) : null,
    tokenProgram: length >= 200 ? base58.encode(bytes.subarray(offset + 168, offset + 200)) : null,
    mayhem: length >= 201 ? bytes[offset + 200] : null,
    quote: length >= 234 ? bytes.subarray(offset + 202, offset + 234) : null,
  }
}
