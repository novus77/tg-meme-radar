import { fetchCurve, type Curve } from "./curve"
import { sol, bsc, ethereum, rpc, type Transport } from "./rpc"
import { fetchLaunch, type launchToken, type launchActivity } from "./launch"
import { reference, type referencePools } from "./reference"
import { z } from "zod"

const token = z.object({ address: z.string(), symbol: z.string(), name: z.string().optional() })
const amount = z.number().nonnegative().nullish().catch(null)
const count = z.int().nonnegative().nullish().catch(null)
const transactions = z.object({ buys: count, sells: count }).nullish().catch(null)
const pair = z.object({
  chainId: z.string(),
  dexId: z.string(),
  pairAddress: z.string().regex(/^[a-zA-Z0-9]+(?::4meme)?$/),
  baseToken: token,
  quoteToken: token,
  priceUsd: z.string().nullish(),
  marketCap: amount,
  fdv: amount,
  pairCreatedAt: z.number().positive().nullish().catch(null),
  liquidity: z.object({ usd: amount }).nullish().catch(null),
  priceChange: z.object({ m5: z.number().nullish() }).nullish().catch(null),
  volume: z.object({ m5: amount, h1: amount }).nullish().catch(null),
  txns: z.object({ m5: transactions, h1: transactions }).nullish().catch(null),
  info: z.object({ imageUrl: z.string().nullish() }).nullish().catch(null),
})
const account = z.object({
  value: z
    .object({
      data: z
        .object({
          parsed: z
            .object({
              type: z.string(),
              info: z
                .object({
                  isInitialized: z.boolean().optional(),
                  extensions: z.array(z.object({ extension: z.string(), state: z.unknown() })).optional(),
                })
                .optional(),
            })
            .optional(),
        })
        .or(z.array(z.unknown())),
      owner: z.string(),
    })
    .nullable(),
})
const metadata = z.object({ mint: z.string(), name: z.string(), symbol: z.string() })
export function validSol(ca: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) return false
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
  const n = [...ca].reduce((v, c) => v * 58n + BigInt(alphabet.indexOf(c)), 0n)
  return (ca.match(/^1*/)?.[0].length ?? 0) + (n ? Math.ceil(n.toString(2).length / 8) : 0) === 32
}

type Network = "solana" | "bsc" | "ethereum"
export type Identity = { status: string; ok: boolean; chain?: Network | "evm"; name?: string; symbol?: string }

async function verifySolana(ca: string, send: Transport) {
  const data = account.parse(
    await rpc(sol, "getAccountInfo", [ca, { encoding: "jsonParsed", commitment: "confirmed" }], send),
  ).value
  if (!data) return { status: "未找到 Solana 账户", ok: false }
  const modern = data.owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
  if (!modern && data.owner !== "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
    return { status: "非代币程序账户", ok: false }
  const parsed = Array.isArray(data.data) ? undefined : data.data.parsed
  if (!parsed) return { status: "账户类型待确认", ok: false }
  if (parsed.type !== "mint" || !parsed.info?.isInitialized) return { status: "非已初始化 Mint", ok: false }
  const meta = metadata.safeParse(parsed.info.extensions?.find((e) => e.extension === "tokenMetadata")?.state)
  const identity = meta.success && meta.data.mint === ca ? meta.data : undefined
  return {
    status: modern ? "Token-2022 Mint" : "SPL Mint",
    ok: true,
    name: identity?.name,
    symbol: identity?.symbol,
  }
}

const bytecode = z.string().regex(/^0x(?:[a-fA-F0-9]{2})*$/)
const word = z.string().regex(/^0x[a-fA-F0-9]{64}$/)

async function deployed(ca: string, url: string, id: string, send: Transport) {
  if ((await rpc(url, "eth_chainId", [], send)) !== id) throw Error("网络不匹配")
  return bytecode.parse(await rpc(url, "eth_getCode", [ca, "latest"], send)) !== "0x"
}

export function chainFor(ca: string, proof?: { ok: boolean; chain?: string }) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(ca)) return "solana"
  if (proof?.ok && (proof.chain === "bsc" || proof.chain === "ethereum")) return proof.chain
  return "evm"
}

export async function identify(ca: string, send: Transport = fetch): Promise<Identity> {
  const chain = chainFor(ca)
  if (chain === "solana") {
    if (!validSol(ca)) return { chain, ok: false, status: "地址长度无效" }
    return { chain, ...(await verifySolana(ca, send)) }
  }
  // Only an explicit empty code response rules out the other chain.
  const results = await Promise.allSettled([
    deployed(ca, bsc, "0x38", send),
    deployed(ca, ethereum, "0x1", send),
  ])
  if (results[0].status === "rejected" || results[1].status === "rejected")
    return { chain, ok: false, status: "链上查询不完整，待重试" }
  if (results[0].value && results[1].value) return { chain, ok: false, status: "两链均有合约，归链待确认" }
  if (!results[0].value && !results[1].value) return { chain, ok: false, status: "两链均未发现合约" }
  return verifyToken(ca, results[0].value ? "bsc" : "ethereum", "evm", send)
}

export async function identifyAsset(
  asset: { chain: Network; ca: string },
  send: Transport = fetch,
): Promise<Identity> {
  const chain = asset.chain
  const pending = { chain, ok: false, status: "链上查询不完整，待重试" }
  if (chain === "solana") {
    if (!validSol(asset.ca)) return { chain, ok: false, status: "地址长度无效" }
    return verifySolana(asset.ca, send).then((result) => ({ chain, ...result }), () => pending)
  }
  if (chainFor(asset.ca) !== "evm") return { chain, ok: false, status: "合约地址无效" }
  const ca = asset.ca.toLowerCase()
  const code = await deployed(ca, chain === "bsc" ? bsc : ethereum, chain === "bsc" ? "0x38" : "0x1", send)
    .catch(() => undefined)
  if (code === undefined) return pending
  if (!code) return { chain, ok: false, status: "目标链未发现合约" }
  return verifyToken(ca, chain, chain, send)
}

async function verifyToken(
  ca: string,
  network: "bsc" | "ethereum",
  chain: "evm" | "bsc" | "ethereum",
  send: Transport,
): Promise<Identity> {
  const url = network === "bsc" ? bsc : ethereum
  const fields = await Promise.all(
    ["0x18160ddd", "0x313ce567"].map(async (data) =>
      word.parse(await rpc(url, "eth_call", [{ to: ca, data }, "latest"], send)),
    ),
  ).catch(() => undefined)
  if (!fields || BigInt(fields[1]) > 255n) return { chain, ok: false, status: "代币接口未确认，待重试" }
  return network === "bsc"
    ? { chain: "bsc", ok: true, status: "BSC 合约及代币接口已响应" }
    : { chain: "ethereum", ok: true, status: "以太坊合约及代币接口已响应" }
}

const minimumLiquidity = 1000
const diverges = (a: number, b: number) => Math.max(a, b) > Math.min(a, b) * 1.2
type Reference = ReturnType<typeof referencePools>[number]
type Comparison = Omit<Reference, "chain" | "ca"> & Partial<Pick<Reference, "chain" | "ca">>

function disagreement(price: boolean, cap: boolean) {
  if (price) return cap ? "both" : "price"
  return cap ? "cap" : null
}

export function selectPool(
  body: unknown,
  address: string,
  previous?: string,
  refs: Comparison[] = [],
  network?: Network,
  policy: "strict" | "display" = "strict",
) {
  if (!Array.isArray(body)) return { reason: "invalid" } as const
  const evm = chainFor(address) === "evm"
  const normalize = (v: string) => (evm ? v.toLowerCase() : v)
  const ca = normalize(address)
  const sameBase = (r: Comparison, chain?: Network) =>
    (r.chain === chain && r.ca === ca) || (!evm && !r.chain && !r.ca)
  const networks = new Set<Network>()
  let invalid = false
  let pending: z.infer<typeof token> | undefined
  const matches = body.flatMap((raw) => {
    const result = pair.safeParse(raw)
    if (!result.success) {
      invalid = true
      return []
    }
    const item = result.data
    const chain = item.chainId
    if (chain !== "solana" && chain !== "bsc" && chain !== "ethereum") return []
    if (network && chain !== network) return []
    if (evm === (chain === "solana") || normalize(item.baseToken.address) !== ca) return []
    if (
      item.pairAddress.endsWith(":4meme") &&
      (chain !== "bsc" || item.dexId !== "fourmeme" || normalize(item.pairAddress) !== ca + ":4meme")
    )
      return []
    networks.add(chain)
    const price = Number(item.priceUsd)
    if (item.priceUsd == null) pending ??= item.baseToken
    if (!Number.isFinite(price) || price <= 0) {
      invalid = true
      return []
    }
    const pairAddress = normalize(item.pairAddress)
    const ref = refs.find((r) => sameBase(r, chain) && r.pair === pairAddress)
    const depth = Math.min(item.liquidity?.usd ?? 0, ref?.liquidity ?? Infinity)
    const active = (item.volume?.m5 ?? 0) > 0 || (item.txns?.m5?.buys ?? 0) + (item.txns?.m5?.sells ?? 0) > 0
    return [{ ...item, pairAddress, ref, depth, active, price }]
  })
  if (networks.size > 1) return { reason: "invalid" } as const
  const chain = networks.values().next().value
  const candidates = matches
    .filter((p) => p.depth >= minimumLiquidity)
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        b.depth - a.depth ||
        Number(b.pairAddress === previous) - Number(a.pairAddress === previous) ||
        a.pairAddress.localeCompare(b.pairAddress),
    )
  const pool = candidates[0]
  const known = pool ?? matches[0]
  if (!known && pending)
    return {
      chain,
      reason: "awaiting_price",
      identity: { matched: true, name: pending.name, symbol: pending.symbol },
    } as const
  if (!known) return { reason: invalid ? "invalid" : "no_pool" } as const
  const identity = { symbol: known.baseToken.symbol, name: known.baseToken.name, matched: true } as const
  if (!pool) return { chain, reason: "low_liquidity", identity } as const
  // Compare the same pool where possible. A different reference pool can flag a conflict, never certify a quote.
  const other = refs
    .filter((r) => sameBase(r, chain) && r.liquidity >= minimumLiquidity)
    .sort((a, b) => b.liquidity - a.liquidity)[0]
  const check = pool.ref ?? other
  const priceConflict = !!check && diverges(pool.price, check.price)
  if (priceConflict && policy === "strict")
    return { chain, reason: "price_conflict", identity } as const
  const capConflict = !!(pool.ref?.cap && pool.marketCap && diverges(pool.marketCap, pool.ref.cap))
  const dispute = policy === "display" ? disagreement(priceConflict, capConflict) : null
  const quality = dispute ? "数据存在分歧" : capConflict ? "市值分歧 · 仅显示价格" : pool.ref ? "双源价格一致" : "单源参考"
  const image = pool.info?.imageUrl
  return {
    chain,
    reason: null,
    fields: {
      aggregate: false,
      name: pool.baseToken.name,
      symbol: pool.baseToken.symbol,
      icon: image?.startsWith("https://cdn.dexscreener.com/") ? image : undefined,
      price: pool.priceUsd!,
      cap: capConflict && !dispute ? null : pool.marketCap || null,
      ...(dispute && { dispute }),
      quality: String(quality),
      matched: true,
      fdv: pool.fdv ?? null,
      liquidity: pool.liquidity?.usd ?? null,
      change: pool.priceChange?.m5 ?? null,
      volume: pool.volume?.m5 ?? null,
      hour: pool.volume?.h1 ?? null,
      buys5m: pool.txns?.m5?.buys ?? null,
      sells5m: pool.txns?.m5?.sells ?? null,
      buys1h: pool.txns?.h1?.buys ?? null,
      sells1h: pool.txns?.h1?.sells ?? null,
      created: pool.pairCreatedAt ?? null,
      dex: pool.dexId,
      quote: pool.quoteToken.symbol,
      pair: pool.pairAddress,
    },
  } as const
}

// Token-level aggregates have no pair address and must never seed a pool baseline.
export function supplement(
  primary: ReturnType<typeof selectPool> | { reason: "upstream" | "timeout" | "rate_limited"; delay: number },
  refs: Comparison[],
  token:
    | (NonNullable<ReturnType<typeof launchToken>> & { activity?: ReturnType<typeof launchActivity> })
    | undefined,
  policy: "strict" | "display" = "strict",
) {
  if (primary.reason === null || primary.reason === "price_conflict" || !token) return primary
  const identity = {
    matched: true,
    name: token.name,
    symbol: token.symbol,
    progress: token.activity?.progress,
    volume: token.activity?.volume,
    buys5m: token.activity?.buys5m,
    sells5m: token.activity?.sells5m,
  } as const
  const liquidity = Math.min(token.liquidity ?? 0, token.activity?.depth ?? Infinity)
  if (liquidity < minimumLiquidity) return { reason: "low_liquidity", identity } as const
  if (!token.price) return { reason: "awaiting_price", identity } as const
  const ref = refs.filter((r) => r.liquidity >= minimumLiquidity).sort((a, b) => b.liquidity - a.liquidity)[0]
  const priceConflict = !!ref && diverges(token.price, ref.price)
  if (priceConflict && policy === "strict") return { reason: "price_conflict", identity } as const
  const conflict = !!(ref?.cap && token.marketCap && diverges(token.marketCap, ref.cap))
  const dispute = policy === "display" ? disagreement(priceConflict, conflict) : null
  return {
    reason: null,
    fields: {
      ...identity,
      aggregate: true,
      pair: undefined,
      price: String(token.price),
      liquidity,
      cap: conflict && !dispute ? null : token.marketCap || null,
      ...(dispute && { dispute }),
      quality: dispute ? "数据存在分歧" : conflict ? "币安 Web3 聚合 · 市值分歧" : "币安 Web3 · 聚合参考",
    },
  } as const
}

// Real raised funds gate the curve quote. Virtual reserves only determine its price.
export function applyCurve(
  result: ReturnType<typeof supplement>,
  curve: Curve | undefined,
  refs: Comparison[],
  policy: "strict" | "display" = "strict",
) {
  if (!curve) return result
  const current = result.reason === null ? result.fields : undefined
  const source = current ?? ("identity" in result ? result.identity : undefined)
  const activity:
    { volume?: number | null; buys5m?: number | null; sells5m?: number | null; symbol?: string } | undefined =
    source
  const identity = {
    matched: true,
    symbol: source?.symbol,
    name: source?.name,
    curve: { ...curve, priceUsd: null, nativePrice: null },
    progress: curve.progress,
    volume: activity?.volume,
    buys5m: activity?.buys5m,
    sells5m: activity?.sells5m,
  } as const
  if (result.reason === "price_conflict") return { reason: "price_conflict", identity } as const
  if (curve.reserveUsd != null && curve.reserveUsd < minimumLiquidity)
    return { reason: "low_liquidity", identity } as const
  const price = curve.priceUsd
  const ref = refs.filter((r) => r.liquidity >= minimumLiquidity).sort((a, b) => b.liquidity - a.liquidity)[0]
  if (price && ((current && diverges(price, Number(current.price))) || (ref && diverges(price, ref.price)))) {
    if (current && policy === "display") {
      const dispute = current.dispute === "cap" || current.dispute === "both" ? "both" : "price"
      return { reason: null, fields: { ...current, dispute, quality: "数据存在分歧" } } as const
    }
    return { reason: "price_conflict", identity } as const
  }
  if (current) return { reason: null, fields: { ...current, curve, progress: curve.progress } } as const
  if (!price || curve.reserveUsd == null) return { reason: "awaiting_price", identity } as const
  return {
    reason: null,
    fields: {
      ...identity,
      curve,
      aggregate: false,
      pair: undefined,
      price: String(price),
      cap: null,
      quality: "内盘参考价",
    },
  } as const
}

async function primaryMarket(chain: Network, ca: string, send: Transport) {
  const response = await send("https://api.dexscreener.com/token-pairs/v1/" + chain + "/" + ca, {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 429) {
    const header = response.headers.get("retry-after")?.trim()
    const delay =
      header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? "") - Date.now()
    return { reason: "rate_limited", delay: delay > 0 ? delay : 60000 } as const
  }
  if (!response.ok) return { reason: "upstream", delay: 0 } as const
  const data = await response.json().catch(() => null)
  return { reason: null, data } as const
}

export async function fetchMarket(
  ca: string,
  previous?: string,
  identity?: Identity,
  send: Transport = fetch,
  policy: "strict" | "display" = "strict",
) {
  const chain = chainFor(ca, identity ?? (chainFor(ca) === "evm" ? await identify(ca, send) : undefined))
  if (chain === "evm" || (chain === "solana" && !validSol(ca))) return { reason: "invalid" } as const
  const [main, refs] = await Promise.all([
    primaryMarket(chain, ca, send).catch(
      (e) => ({ reason: e?.name === "TimeoutError" ? "timeout" : "upstream", delay: 0 }) as const,
    ),
    reference(chain, ca, send).catch(() => []),
  ])
  const primary = main.reason === null ? selectPool(main.data, ca, previous, refs, chain, policy) : main
  // The launch and curve integrations only support BSC and Solana.
  if (chain === "ethereum")
    return main.reason === "rate_limited"
      ? ({ ...main, chain, cooldown: main.delay } as const)
      : ({ ...primary, chain } as const)
  if (primary.reason === null && !["pumpfun", "fourmeme"].includes(primary.fields.dex)) return primary
  const [token, curve] = await Promise.all([
    primary.reason === null || primary.reason === "price_conflict"
      ? undefined
      : fetchLaunch(chain, ca).catch(() => undefined),
    fetchCurve(chain, ca).catch(() => undefined),
  ])
  const result = applyCurve(supplement(primary, refs, token, policy), curve, refs, policy)
  if (main.reason === "rate_limited") return { ...result, chain, cooldown: main.delay } as const
  return { ...result, chain } as const
}
