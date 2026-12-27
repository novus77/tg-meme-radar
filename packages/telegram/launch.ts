import { z } from "zod"
import type { Transport } from "./rpc"
import type { Asset, Launch, Reading, Sale, State, TradeInput } from "./token-data"

const ids = { solana: "CT_501", bsc: "56", ethereum: "1" }

function network(chain: string) {
  if (chain === "solana" || chain === "bsc" || chain === "ethereum") return chain
}

function address(chain: string, ca: string) {
  return chain === "solana" ? ca : ca.toLowerCase()
}

const amount = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?([eE][+-]?\d+)?$/)])
  .transform(Number)
  .pipe(z.number().nonnegative())
  .nullish()
  .catch(null)
const count = z
  .union([z.number(), z.string().regex(/^\d+$/)])
  .transform(Number)
  .pipe(z.int().nonnegative())
  .nullable()
  .catch(null)
const usd = z
  .union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d+)?$/)])
  .transform((value) =>
    typeof value === "string"
      ? value
      : value.toLocaleString("en-US", {
          useGrouping: false,
          maximumSignificantDigits: 17,
        }),
  )
  .nullable()
  .catch(null)
const token = z.object({
  chainId: z.string(),
  contractAddress: z.string(),
  symbol: z.string().trim().min(1),
  name: z.string().optional(),
  price: amount,
  liquidity: amount,
  marketCap: amount,
})
const result = z.object({ code: z.literal("000000"), success: z.literal(true), data: z.array(z.unknown()) })

export function launchToken(body: unknown, chain: string, ca: string) {
  const parsed = result.safeParse(body)
  const key = network(chain)
  if (!parsed.success || !key) return
  for (const raw of parsed.data.data) {
    const row = token.safeParse(raw)
    if (!row.success) continue
    const item = row.data
    if (item.chainId === ids[key] && address(chain, item.contractAddress) === address(chain, ca)) return item
  }
}

const dynamic = z.object({
  code: z.literal("000000"),
  success: z.literal(true).optional(),
  data: z.object({
    chainId: z.union([z.string(), z.int()]).transform(String).optional(),
    contractAddress: z.string().optional(),
    progress: amount,
    liquidity: amount,
    holders: count,
    launchTime: count,
    count5mBuy: count,
    count5mSell: count,
    volume5mBuy: usd,
    volume5mSell: usd,
    volume5m: usd,
    count1hBuy: count,
    count1hSell: count,
    volume1hBuy: usd,
    volume1hSell: usd,
    volume1h: usd,
  }),
})
type Data = z.infer<typeof dynamic>["data"]

export function launchActivity(body: unknown) {
  const parsed = dynamic.safeParse(body)
  if (parsed.success) return activity(parsed.data.data)
}

function activity(data: Data) {
  return {
    progress: data.progress != null && data.progress < 100 ? data.progress : null,
    volume: amount.parse(data.volume5m) ?? null,
    buys5m: data.count5mBuy,
    sells5m: data.count5mSell,
    depth: data.liquidity,
  }
}

type Group = {
  found?: ReturnType<typeof launchToken>
  data?: Data
  at: number
  failure?: "limited" | "error"
}

class Budget {
  starts: { at: number; detail: boolean }[] = []
  blockedUntil = 0
  pending = new Map<string, Promise<Group>>()
  recent = new Map<string, Group>()
}

const budgets = new WeakMap<Transport, Budget>()

export function resetLaunchCache(send: Transport = fetch) {
  const budget = budgets.get(send)
  budget?.recent.clear()
  budget?.pending.clear()
}

async function query(asset: Asset, send: Transport, now: number, detail: boolean): Promise<Group> {
  const budget = budgets.get(send) ?? new Budget()
  budgets.set(send, budget)
  const id = ids[asset.chain]
  const key = id + ":" + address(asset.chain, asset.ca)
  const pending = budget.pending.get(key)
  if (pending) return pending
  for (const [name, group] of budget.recent) if (now - group.at >= 20000) budget.recent.delete(name)
  const recent = budget.recent.get(key)
  if (recent) return recent
  budget.starts = budget.starts.filter((start) => now - start.at < 60000)
  if (
    now < budget.blockedUntil ||
    budget.starts.length >= 30 ||
    (detail && budget.starts.filter((start) => start.detail).length >= 10)
  )
    return { at: now, failure: "limited" }
  budget.starts.push({ at: now, detail })

  const task = request(asset, send, now, budget)
    .then((group) => {
      if (budget.pending.get(key) === task && group.data && group.found) budget.recent.set(key, group)
      return group
    })
    .finally(() => {
      if (budget.pending.get(key) === task) budget.pending.delete(key)
    })
  budget.pending.set(key, task)
  return task
}

async function request(asset: Asset, send: Transport, now: number, budget: Budget): Promise<Group> {
  const base = "https://web3.binance.com/bapi/defi/"
  const path = "/public/wallet-direct/buw/wallet/market/token/"
  const id = ids[asset.chain]
  const read = async (url: string): Promise<unknown> => {
    const res = await send(url, { redirect: "error", signal: AbortSignal.timeout(3500) })
    if (res.status === 429) {
      const received = send === fetch ? Date.now() : now
      const header = res.headers.get("retry-after")?.trim() ?? ""
      const until = /^\d+$/.test(header) ? received + Number(header) * 1000 : Date.parse(header)
      budget.blockedUntil = Math.max(
        budget.blockedUntil,
        received + 60000,
        Number.isFinite(until) ? until : 0,
      )
    }
    if (res.ok) return res.json()
  }
  const [search, details] = await Promise.all([
    read(base + "v5" + path + "search/ai?" + new URLSearchParams({ chainIds: id, keyword: asset.ca })).catch(
      () => undefined,
    ),
    read(
      base +
        "v4" +
        path +
        "dynamic/info/ai?" +
        new URLSearchParams({ chainId: id, contractAddress: asset.ca }),
    ).catch(() => undefined),
  ])
  const at = send === fetch ? Date.now() : now
  const found = launchToken(search, asset.chain, asset.ca)
  const parsed = dynamic.safeParse(details)
  const data = parsed.success ? parsed.data.data : undefined
  // Without a search match both identifiers must be present on the dynamic record itself.
  if (
    data &&
    (found || (data.chainId && data.contractAddress)) &&
    (data.chainId === undefined || data.chainId === id) &&
    (data.contractAddress === undefined ||
      address(asset.chain, data.contractAddress) === address(asset.chain, asset.ca))
  )
    return { at, found, data }
  const failure =
    budget.blockedUntil > now
      ? "limited"
      : search === undefined || details === undefined
        ? "error"
        : undefined
  return { at, found, failure }
}

export async function fetchLaunch(chain: string, ca: string, send: Transport = fetch, nowMs = Date.now()) {
  const key = network(chain)
  if (!key) return
  const group = await query({ chain: key, ca }, send, nowMs, false)
  if (group.found) return { ...group.found, activity: group.data && activity(group.data) }
}

export async function fetchTokenMetrics(asset: Asset, send: Transport = fetch, nowMs = Date.now()) {
  const group = await query(asset, send, nowMs, true)
  const data = group.data
  const missing = group.failure ?? "missing"
  const reason = group.failure === "limited" ? "source_limited" : group.failure ? "source_error" : "no_record"
  function reading<T>(
    value: T | null,
    state: State = value === null ? missing : "ready",
    why: string | null = value === null ? reason : null,
  ): Reading<T> {
    return {
      state,
      data: value,
      source: "binance",
      fetchedAtMs: value === null ? null : group.at,
      sourceAtMs: null,
      reason: why,
    }
  }

  function trades(window: "5m" | "1h"): Reading<TradeInput> {
    if (!data) return reading<TradeInput>(null)
    const buys = data[`count${window}Buy`]
    const sells = data[`count${window}Sell`]
    const buyUsd = data[`volume${window}Buy`]
    const sellUsd = data[`volume${window}Sell`]
    const totalUsd = data[`volume${window}`]
    if ([buys, sells, buyUsd, sellUsd, totalUsd].every((value) => value === null))
      return reading<TradeInput>(null)
    const partial = [buys, sells, buyUsd, sellUsd].includes(null)
    return reading<TradeInput>(
      { scope: "token", pair: null, buys, sells, buyUsd, sellUsd, totalUsd },
      partial ? "partial" : "ready",
      partial ? "no_trade_breakdown" : null,
    )
  }

  const time =
    data?.launchTime != null && data.launchTime >= 1e12 && data.launchTime < 1e13 ? data.launchTime : null
  const progress = data?.progress
  return {
    holders: reading(data?.holders ?? null),
    launch:
      time !== null && time > group.at
        ? reading<Launch>(null, "error", "time_anomaly")
        : reading<Launch>(time !== null ? { atMs: time, evidence: "reference" } : null),
    sale:
      asset.chain === "ethereum"
        ? reading<Sale>(null, "unsupported", "unsupported_chain")
        : reading<Sale>(
            progress != null && progress < 100
              ? {
                  platform: null,
                  stage: "unknown",
                  progressBasis: "reference",
                  progressPct: progress,
                  estimate: true,
                  currency: null,
                  reserve: null,
                  target: null,
                }
              : null,
          ),
    trades: { m5: trades("5m"), h1: trades("1h") },
  }
}
