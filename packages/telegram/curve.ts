import { fetchLaunch } from "./launch"
import { ed25519 } from "@noble/curves/ed25519.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { base58 } from "@scure/base"
import { z } from "zod"
import { bsc, rpc, sol, type Transport } from "./rpc"

export const program = "6EF8rrecthR5Dkzon8Nw" + "u78hRvfCKubJ14M5uBEwF6P"
const helper = "0xf251f83e40a78868fcfa3fa4599dad6494e46034"
const managers = ["", "ec4549cadce5da21df6e6422d448034b5233bfbc", "5c952063c7fc8610ffdb798152d69f0b9550762b"]
const usdc = "EPjFWdd5AufqSSqeM2qN1" + "xzybapC8G4wEGGkZwyTDt1v"
const stable = new Map([
  ["55d398326f99059ff775485246999027b3197955", "USDT"],
  ["8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "USDC"],
])
const word = z.string().regex(/^0x[0-9a-fA-F]{64}$/)
const output = z.string().regex(/^0x[0-9a-fA-F]{768}$/)

export function fourState(body: unknown) {
  const result = output.safeParse(body)
  if (!result.success) return
  const words = result.data.slice(2).toLowerCase().match(/.{64}/g)!
  const values = words.map(w => BigInt("0x" + w))
  const version = Number(values[0])
  if (![1, 2].includes(version) || words[1] !== managers[version].padStart(64, "0")) return
  if (!words[2].startsWith("0".repeat(24)) || values[11] > 1n) return
  return {
    version, quote: words[2].slice(-40), launch: values[6], done: values[11] === 1n,
    remaining: values[7], initial: values[8], funds: values[9], target: values[10], last: values[3],
  }
}

export function sold(initial: bigint, remaining: bigint) {
  if (!initial || remaining > initial) return null
  const amount = initial - remaining
  if (amount * 10000n < initial) return Number(amount * 100n) / Number(initial)
  return Number(amount * 10000n / initial) / 100
}

export function fourInfo(body: unknown) {
  const state = fourState(body)
  if (!state || state.done || !state.remaining || state.launch > BigInt(Math.floor(Date.now() / 1000))) return
  const progress = sold(state.initial, state.remaining)
  if (progress === null) return
  return { quote: state.quote, progress, funds: state.funds, target: state.target, last: state.last }
}

const transports = new WeakSet<Transport>([fetch])

// Register only guards that delegate to the same public RPC via fetch.
export function registerCurveTransport(send: Transport) {
  transports.add(send)
}

function sharedRead<T>(read: (address: string, send: Transport) => Promise<T>, valid: (value: T) => boolean) {
  const cache = new Map<string, { task: Promise<T>; until: number }>()
  const get = (address: string, send: Transport) => {
    if (!transports.has(send)) return read(address, send)
    const now = Date.now()
    for (const [key, entry] of cache) if (entry.until <= now) cache.delete(key)
    const hit = cache.get(address)
    if (hit) return hit.task
    const entry = { task: read(address, send), until: Infinity }
    cache.set(address, entry)
    entry.task.then(
      value => {
        if (!valid(value)) return void cache.delete(address)
        entry.until = Date.now() + 2000
      },
      () => cache.delete(address),
    )
    return entry.task
  }
  // A pinned detail snapshot can serve a quote, never the reverse.
  function publish(address:string,send:Transport,value:T) {
    if(!transports.has(send)||!valid(value)) return
    const now=Date.now()
    for(const [key,item] of cache) if(item.until<=now) cache.delete(key)
    cache.set(address,{task:Promise.resolve(value),until:now+10000})
  }
  return Object.assign(get,{publish})
}

const fourRead = sharedRead((ca, send) => {
  const data = "0x1f69565f" + ca.slice(2).padStart(64, "0")
  return rpc(bsc, "eth_call", [{ to: helper, data }, "latest"], send)
}, value => Boolean(fourState(value)))

export const publishFour=fourRead.publish

export function readFour(ca: string, send: Transport) {
  return fourRead(ca.toLowerCase(), send)
}

export function quoteCurrency(quote: string) {
  return quote === "0".repeat(40) ? "BNB" : stable.get(quote) ?? "0x" + quote
}

export async function quoteDecimals(currency: string, send: Transport) {
  if (!currency.startsWith("0x")) return 18
  const result = await rpc(bsc, "eth_call", [{ to: currency, data: "0x313ce567" }, "latest"], send)
  return Number(BigInt(word.parse(result)))
}

async function four(ca: string) {
  const info = fourInfo(await readFour(ca, fetch))
  if (!info) return
  const currency = quoteCurrency(info.quote)
  const decimals = await quoteDecimals(currency, fetch)
  if (decimals > 36) return
  const unit = 10 ** decimals
  return {
    platform: "Four.meme", progress: info.progress, currency,
    reserve: Number(info.funds) / unit, target: info.target ? Number(info.target) / unit : null,
    // Helper prices are scaled for standard 18-decimal quote assets.
    nativePrice: decimals === 18 && info.last ? Number(info.last) / 1e18 : null,
  }
}

export function pumpAddress(seed: string, mint?: string) {
  const prefix = Buffer.concat([Buffer.from(seed), mint ? base58.decode(mint) : Buffer.alloc(0)])
  const suffix = Buffer.concat([base58.decode(program), Buffer.from("ProgramDerivedAddress")])
  for (let bump = 255; bump >= 0; bump--) {
    const bytes = sha256(Buffer.concat([prefix, Buffer.from([bump]), suffix]))
    if (!ed25519.utils.isValidPublicKey(bytes, true)) return base58.encode(bytes)
  }
  throw Error("无法推导曲线账户")
}

const globalAddress = pumpAddress("global")
const account = z.object({ owner: z.literal(program), data: z.tuple([z.string(), z.literal("base64")]) })
const accounts = z.object({ value: z.tuple([account, account.nullable()]) })

const supply = z.object({ value: z.object({ decimals: z.int().min(0).max(36) }) })
const wrappedSol = "So" + "1".repeat(39) + "12"

export function pumpState(curve: Buffer, global: Buffer) {
  if (curve.length < 49 || curve[48] > 1 || curve.subarray(0, 8).toString("hex") !== "17b7f83760d8ac60") return
  const quote = curve.subarray(83, 115)
  if (quote.length && quote.length !== 32) return
  const mint = quote.some(Boolean) ? base58.encode(quote) : wrappedSol
  const currency = mint === wrappedSol ? "SOL" : mint === usdc ? "USDC" : mint
  const initial = global.length >= 105 && global.subarray(0, 8).toString("hex") === "a7e8e8b1c86c727f"
    ? global.readBigUInt64LE(89) : 0n
  return {
    currency, initial, remaining: curve.readBigUInt64LE(24),
    funds: curve.readBigUInt64LE(32), done: curve[48] === 1,
  }
}

export function pumpInfo(curve: Buffer, global: Buffer, customDecimals?: number) {
  const state = pumpState(curve, global)
  if (!state || state.done || !state.remaining) return
  const progress = sold(state.initial, state.remaining)
  if (progress === null) return
  const currency = state.currency
  const decimals = currency === "SOL" ? 9 : currency === "USDC" ? 6 : customDecimals
  if (decimals == null) return
  const virtualTokens = curve.readBigUInt64LE(8)
  const virtualQuote = curve.readBigUInt64LE(16)
  if (!virtualTokens || !virtualQuote) return
  const unit = 10 ** decimals
  return {
    platform: "Pump.fun", currency,
    progress,
    reserve: Number(state.funds) / unit, target: null,
    nativePrice: Number(virtualQuote) / Number(virtualTokens) * 1e6 / unit,
  }
}

export const readPump = sharedRead(async (address, send) => {
  const raw = await rpc(sol, "getMultipleAccounts", [
    [address, globalAddress], { encoding: "base64", commitment: "confirmed" },
  ], send)
  const parsed = accounts.safeParse(raw)
  if (!parsed.success) return
  return parsed.data.value.map(a => Buffer.from(a?.data[0] ?? "", "base64"))
}, buffers => Boolean(buffers && pumpState(buffers[0], buffers[1])))

async function pump(ca: string) {
  const buffers = await readPump(pumpAddress("bonding-curve", ca), fetch)
  if (!buffers) return
  const mint = buffers[0].subarray(83, 115)
  if (buffers[0][48] !== 0 || !mint.some(Boolean) || mint.length !== 32) return pumpInfo(buffers[0], buffers[1])
  const key = base58.encode(mint)
  if (key === wrappedSol || key === usdc) return pumpInfo(buffers[0], buffers[1])
  const value = supply.parse(await rpc(sol, "getTokenSupply", [key, { commitment: "confirmed" }]))
  return pumpInfo(buffers[0], buffers[1], value.value.decimals)
}

const quotes = z.array(z.object({ symbol: z.string(), price: z.coerce.number().positive() }))
let rates: { at: number; task: Promise<z.infer<typeof quotes>> } | undefined
const conversions = new Map<string, { at: number; task: Promise<number | undefined> }>()
async function exchange(chain: string, currency: string) {
  if (currency === "USDT" || currency === "USDC") return 1
  const now = Date.now()
  if (currency !== "BNB" && currency !== "SOL") {
    for (const [key, item] of conversions) if (now - item.at > 15000) conversions.delete(key)
    const cached = conversions.get(currency)
    if (cached) return cached.task
    const task = fetchLaunch(chain, currency).then(t => {
      if (!t?.price || Math.min(t.liquidity ?? 0, t.activity?.depth ?? Infinity) < 1000) return
      return t.price
    }).catch(() => undefined)
    conversions.set(currency, { at: now, task })
    return task
  }
  if (!rates || now - rates.at > 15000) {
    const query = encodeURIComponent(JSON.stringify(["SOLUSDT", "BNBUSDT"]))
    const task = fetch("https://api.binance.com/api/v3/ticker/price?symbols=" + query, {
      redirect: "error", signal: AbortSignal.timeout(3000),
    }).then(async r => r.ok ? quotes.parse(await r.json()) : []).catch(() => [])
    rates = { at: now, task }
  }
  return (await rates.task).find(r => r.symbol === currency + "USDT")?.price
}

export async function fetchCurve(chain: string, ca: string) {
  if (chain !== "bsc" && chain !== "solana") return
  const info = await (chain === "bsc" ? four(ca) : pump(ca))
  if (!info) return
  const rate = await exchange(chain, info.currency)
  return {
    ...info,
    rate: rate ?? null,
    reserveUsd: rate ? info.reserve * rate : null,
    priceUsd: rate && info.nativePrice ? info.nativePrice * rate : null,
  }
}
export type Curve = Omit<NonNullable<Awaited<ReturnType<typeof fetchCurve>>>, "progress"> & {progress:number|null}
