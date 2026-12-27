import { blankProgress } from "./launch-progress"
import { ethereumDetail, ethereumOptions } from "./eth-detail"
import { deploymentRpc, readDeployment } from "./eth-time"
import { launchOptions } from "./launch-registry"
import type { LaunchProgress, ProgressEvidence, Moment } from "./token-data"
import { registerCurveTransport } from "./curve"
import { fetchTokenMetrics, resetLaunchCache } from "./launch"
import { readLaunchEvidence } from "./launch-evidence"
import { chooseTrades, poolTrades } from "./trade-stats"
import { assetKey, type Asset, type Reading, type TokenDetail, type Sale, type Launch } from "./token-data"
import type { Transport } from "./rpc"
import type { Quote } from "./ranking"

const empty = (state: "loading" | "error" | "unsupported" | "limited" = "loading"): Reading<never> => ({
  data: null,
  state,
  source: null,
  sourceAtMs: null,
  fetchedAtMs: null,
  reason: state === "error" ? "source_error" : state === "limited" ? "source_limited" : null,
})
type Metrics = Awaited<ReturnType<typeof fetchTokenMetrics>>
type Evidence = Pick<TokenDetail, "launch" | "sale"> & { initial?: bigint }
function entry(asset: Asset) {
  return {
    asset,
    until: 0,
    metricsAt: 0,
    chainAt: 0,
    progressAt: 0,
    missed: 0,
    progress: undefined as Reading<LaunchProgress> | undefined,
    requested: 0,
    attempts: 0,
    candidate: {} as { txHash?: string },
    deployment: empty() as Reading<Moment>,
    failures: 0,
    history: [] as number[],
    metrics: undefined as Metrics | undefined,
    evidence: undefined as Evidence | undefined,
  }
}
type Entry = ReturnType<typeof entry>
function age<T>(r: Reading<T>, now: number, ttl: number): Reading<T> {
  if (r.data === null || r.fetchedAtMs === null || now - r.fetchedAtMs < ttl) return r
  return { ...r, state: "stale", reason: "expired" }
}
function retain<T>(next: Reading<T>, prior?: Reading<T>): Reading<T> {
  if (prior?.data != null && next.data === null && (next.state === "error" || next.state === "limited"))
    return { ...prior, state: "stale", reason: next.reason }
  return next
}
function launchTime(chain: Reading<Launch>, reference: Reading<Launch>, now: number): Reading<Launch> {
  if (!chain.data)
    return reference.state === "missing" && chain.state !== "unsupported"
      ? chain
      : age(reference, now, 300000)
  if (reference.data && Math.abs(chain.data.atMs - reference.data.atMs) > 60000)
    return { ...chain, state: "partial", reason: "time_conflict" }
  return chain
}
function saleState(chain: Reading<Sale>, reference: Reading<Sale>, now: number): Reading<Sale> {
  if (chain.state === "conflict" || chain.state === "unsupported") return chain
  if (!chain.data) return chain
  if (["migrated", "direct", "complete"].includes(chain.data.stage)) return chain
  const current = age(chain, now, 45000)
  const second = age(reference, now, 45000)
  if (current.state === "stale" && chain.data.stage === "active" && second.data && second.state !== "stale")
    return { ...second, data: { ...second.data, platform: chain.data.platform, stage: "active" } }
  if (
    current.state !== "stale" &&
    second.state !== "stale" &&
    chain.data.progressPct != null &&
    second.data?.progressPct != null &&
    Math.abs(chain.data.progressPct - second.data.progressPct) > 5
  )
    return { ...chain, state: "partial", reason: "progress_conflict" }
  return current
}

// Only the local snapshot renews demand. Upstream requests never run in the HTTP response path.
export function createTokenDetails(
  send: Transport = fetch,
  eth = ethereumOptions(),
  adapters = launchOptions(),
) {
  const entries = new Map<string, Entry>()
  const cooldown = new Map<string, number>()
  let revision = 0
  function snapshot(e: Entry, now: number): Reading<LaunchProgress> {
    const raw = e.progress
    const reference = e.metrics?.sale
    const pct = reference?.data?.progressPct
    const reading =
      raw?.data &&
      reference &&
      reference.data?.progressBasis === "reference" &&
      reference.state === "ready" &&
      reference.fetchedAtMs !== null &&
      now - reference.fetchedAtMs <= 45000 &&
      pct != null &&
      pct > 0 &&
      raw.state !== "conflict"
        ? { ...raw, data: { ...raw.data, referencePct: String(pct) } }
        : raw
    if (!reading) return now - e.requested >= 8000 ? { ...empty("limited"), reason: "timeout" } : empty()
    const data = reading.data
    if (
      !data?.snapshot ||
      reading.state === "conflict" ||
      reading.state === "stale" ||
      data.expiresAtMs === null
    )
      return reading
    const elapsed = now - data.snapshot.observedAtMs
    if (now > data.expiresAtMs || elapsed > 45000) return { ...reading, state: "stale", reason: "stale" }
    if (elapsed > 30000 && reading.state === "ready")
      return { ...reading, state: "partial", reason: "delayed" }
    return reading
  }
  const starts: number[] = []
  const ethStarts: number[] = []
  const indexStarts: number[] = []
  let ethBusy = false
  let ethBlocked = 0
  let blockedUntil = 0
  let rpcBusy = 0
  function read(asset: Asset, quote: Quote, now: number): TokenDetail | null {
    if (!quote.ok || quote.chain !== asset.chain) return null
    const key = assetKey(asset)
    const e = entries.get(key) ?? entry(asset)
    if (!e.requested) e.requested = now
    e.until = now + 6000
    entries.set(key, e)
    const enhanced = adapters[asset.chain]
    const metrics = e.metrics
    const evidence = e.evidence
    const trades = (period: "m5" | "h1") => {
      const aggregate = age(metrics?.trades[period] ?? empty(), now, 60000)
      const pool = age(poolTrades(quote, period), now, 60000)
      if (aggregate.state === "stale" && pool.data && pool.state !== "stale")
        return chooseTrades(empty(), pool)
      return chooseTrades(aggregate, pool)
    }
    const deployment =
      e.deployment.state === "loading" && now - e.requested >= 8000
        ? { ...empty("limited"), reason: "time_unverified" }
        : e.deployment
    return {
      ...(asset.chain === "ethereum" && (eth.time || eth.sale)
        ? {
            ethereumLaunch: ethereumDetail(
              deployment,
              metrics && age(metrics.launch, now, 300000),
              quote,
              now,
              eth.time,
            ),
          }
        : {}),
      ...(enhanced ? { launchProgress: snapshot(e, now) } : {}),
      chain: asset.chain,
      ca: asset.ca,
      sale:
        asset.chain === "ethereum"
          ? empty("unsupported")
          : enhanced
            ? age(evidence?.sale ?? empty(), now, 45000)
            : saleState(evidence?.sale ?? empty(), metrics?.sale ?? empty(), now),
      launch: launchTime(
        evidence?.launch ?? empty(asset.chain === "ethereum" ? "unsupported" : "loading"),
        metrics?.launch ?? empty(),
        now,
      ),
      holders: age(metrics?.holders ?? empty(), now, 180000),
      trades: { m5: trades("m5"), h1: trades("h1") },
    }
  }
  async function metrics(e: Entry, now: number) {
    e.metricsAt = Infinity
    const previous = e.metrics
    const m = await fetchTokenMetrics(e.asset, send, now).catch(() => ({
      holders: empty("error"),
      sale: empty("error"),
      launch: empty("error"),
      trades: { m5: empty("error"), h1: empty("error") },
    }))
    e.metrics = {
      holders: retain(m.holders, previous?.holders),
      sale: retain(m.sale, previous?.sale),
      launch: retain(m.launch, previous?.launch),
      trades: { m5: retain(m.trades.m5, previous?.trades.m5), h1: retain(m.trades.h1, previous?.trades.h1) },
    }
    const success = m.holders.data !== null && (m.trades.m5.data !== null || m.trades.h1.data !== null)
    e.failures = success ? 0 : Math.min(3, e.failures + 1)
    e.metricsAt = now + [20000, 20000, 40000, 80000][e.failures]
  }
  async function evidence(e: Entry, now: number) {
    e.chainAt = Infinity
    const prior = e.evidence
    e.history = e.history.filter((t) => now - t < 300000)
    const history =
      !prior?.launch.data && e.history.length < 2 && now - (e.history.at(-1) ?? -Infinity) >= 60000
    if (history) e.history.push(now)
    const begin = Date.now()
    let limited = false
    const guarded: Transport = async (url, init) => {
      const at = now + (Date.now() - begin)
      while (starts.length && starts[0] <= at - 60000) starts.shift()
      if (entries.get(assetKey(e.asset)) !== e || at < blockedUntil || starts.length >= 20 || rpcBusy >= 2) {
        limited = true
        return new Response(null, { status: 429 })
      }
      starts.push(at)
      rpcBusy++
      const response = await send(url, init).finally(() => rpcBusy--)
      if (response.status === 429) {
        limited = true
        const retry = response.headers.get("retry-after") ?? ""
        const until = /^\d+$/.test(retry) ? at + Number(retry) * 1000 : Date.parse(retry)
        blockedUntil = Math.max(blockedUntil, at + 60000, Number.isFinite(until) ? until : 0)
      }
      return response
    }
    if (send === fetch) registerCurveTransport(guarded)
    const next: Evidence = await readLaunchEvidence(e.asset, guarded, now, history, prior?.initial).catch(
      () => ({ sale: empty("error"), launch: empty("error") }),
    )
    const sale = retain(limited && !next.sale.data ? empty("limited") : next.sale, prior?.sale)
    const launch = prior?.launch.data?.evidence === "chain" ? prior.launch : next.launch
    e.evidence = { sale, launch, initial: next.initial ?? prior?.initial }
    const stage = sale.data?.stage
    e.chainAt =
      stage === "migrated" || stage === "direct"
        ? Infinity
        : now + (stage === "complete" || !sale.data ? 60000 : 15000)
  }
  async function refresh(e: Entry, now: number) {
    e.progressAt = Infinity
    const ethJob = e.asset.chain === "ethereum"
    if (ethJob) ethBusy = true
    const begin = Date.now()
    const prior = e.evidence
    const old = e.progress?.data
    e.history = e.history.filter((t) => now - t < 300000)
    const history =
      e.asset.chain === "solana" &&
      !prior?.initial &&
      e.history.length < 2 &&
      now - (e.history.at(-1) ?? -Infinity) >= 60000
    if (history) e.history.push(now)
    let limited = false
    const guarded: Transport = async (url, init) => {
      const at = now + Date.now() - begin
      const remaining = 8000 - (at - now)
      if (entries.get(assetKey(e.asset)) !== e || remaining <= 0) throw Error("timeout")
      const body =
        typeof init.body === "string" && init.body.trimStart().startsWith("[") ? JSON.parse(init.body) : null
      const count = Array.isArray(body) ? Math.max(body.length, 1) : 1
      while (starts.length && starts[0] <= at - 60000) starts.shift()
      while (ethStarts.length && ethStarts[0] <= at - 60000) ethStarts.shift()
      if (
        rpcBusy >= 2 ||
        starts.length + count > 20 ||
        (ethJob && ethStarts.length + count > 10) ||
        (cooldown.get(url) ?? 0) > at
      ) {
        limited = true
        return new Response(null, { status: 429 })
      }
      for (let i = 0; i < count; i++) {
        starts.push(at)
        if (ethJob) ethStarts.push(at)
      }
      rpcBusy++
      const response = await send(url, {
        ...init,
        signal: AbortSignal.timeout(Math.min(5000, remaining)),
      }).finally(() => rpcBusy--)
      if (response.status === 429) {
        limited = true
        const retry = response.headers.get("retry-after") ?? ""
        const until = /^\d+$/.test(retry) ? at + Number(retry) * 1000 : Date.parse(retry)
        cooldown.set(url, Math.max(at + 60000, until || 0) + Math.floor(Math.random() * 1000))
      }
      return response
    }
    if (send === fetch) registerCurveTransport(guarded)
    const next: ProgressEvidence = await adapters
      .load(e.asset, guarded, now, history, prior?.initial, e.progress?.source ?? undefined)
      .catch(() => ({ progress: empty("error"), sale: empty("error"), launch: empty("error") }))
    if (ethJob) ethBusy = false
    if (entries.get(assetKey(e.asset)) !== e) return
    const data = next.progress.data
    const previous = old?.snapshot
    const current = data?.snapshot
    const mismatch = data && data.assetKey !== assetKey(e.asset)
    const changed =
      prior?.initial !== undefined &&
      data &&
      old &&
      (old.instance !== data.instance || old.version !== data.version)
    if (
      !mismatch &&
      !changed &&
      previous &&
      current &&
      old?.instance === data?.instance &&
      previous.height > current.height &&
      next.progress.reason !== "reorg"
    ) {
      e.progressAt = now + 15000
      return
    }
    const reorg =
      previous?.hash && current?.hash && previous.height === current.height && previous.hash !== current.hash
    const reason = mismatch
      ? "identity_conflict"
      : changed
        ? "version_mismatch"
        : reorg || next.progress.reason === "reorg"
          ? "reorg"
          : null
    const invalid = reason !== null
    const reading: Reading<LaunchProgress> = invalid
      ? { ...empty(), state: "conflict", reason, fetchedAtMs: now }
      : limited && !data
        ? { ...empty("limited"), reason: "limited" }
        : next.progress
    const retained = retain(reading, e.progress)
    // A withdrawal needs its own revision so a delayed response cannot restore a revoked ratio.
    const value = retained.data ?? (old || reading.state === "conflict" ? blankProgress(e.asset) : null)
    e.progress = value ? { ...retained, data: { ...value, revision: ++revision } } : retained
    const same = !!old?.instance && old.instance === data?.instance && old.version === data?.version
    const failed = reading.state === "limited" || reading.state === "error"
    e.evidence = invalid
      ? undefined
      : {
          sale: failed ? retain(empty(limited ? "limited" : "error"), prior?.sale) : next.sale,
          launch: (same || failed) && prior?.launch.data?.evidence === "chain" ? prior.launch : next.launch,
          initial: failed ? prior?.initial : next.initial,
        }
    const unknown = !data?.protocol || data.phase === "unknown" || invalid
    if (invalid) e.history = []
    e.missed = unknown && !failed ? Math.min(4, e.missed + 1) : 0
    const near = e.asset.chain !== "bsc" && data?.verification === "verified" && Number(data.ratioPct) >= 90
    const delay = failed
      ? 15
      : unknown
        ? [0, 15, 30, 60, 180][e.missed]
        : data.phase === "active"
          ? ethJob
            ? 30
            : near && starts.length <= 12
              ? 10
              : 15
          : 60
    e.progressAt =
      current?.finality === "finalized" &&
      !invalid &&
      data &&
      ["direct", "migrated", "refunding", "unmet"].includes(data.phase)
        ? Infinity
        : now + delay * 1000
  }
  async function verifyDeployment(e: Entry, now: number) {
    ethBusy = true
    e.chainAt = Infinity
    const begin = Date.now()
    const prior = e.deployment
    const guarded: Transport = async (url, init) => {
      const at = now + Date.now() - begin
      const queue = url === deploymentRpc ? ethStarts : indexStarts
      while (queue.length && queue[0] <= at - 60000) queue.shift()
      while (starts.length && starts[0] <= at - 60000) starts.shift()
      if (entries.get(assetKey(e.asset)) !== e || at - now >= 8000) throw Error("expired")
      if (
        rpcBusy >= 2 ||
        queue.length >= (url === deploymentRpc ? 10 : 4) ||
        (url === deploymentRpc && (starts.length >= 20 || blockedUntil > at))
      )
        throw Error("429 budget")
      queue.push(at)
      if (url === deploymentRpc) starts.push(at)
      rpcBusy++
      const response = await send(url, {
        ...init,
        signal: AbortSignal.timeout(Math.min(5000, 8000 - (at - now))),
      }).finally(() => rpcBusy--)
      if (response.status === 429) {
        const retry = response.headers.get("retry-after") ?? ""
        ethBlocked = Math.max(
          at + 60000,
          /^\d+$/.test(retry) ? at + Number(retry) * 1000 : Date.parse(retry) || 0,
        )
      }
      return response
    }
    const result = await readDeployment(e.asset.ca, guarded, now, prior.data ?? undefined, e.candidate).catch(
      (error) => ({ moment: null, reason: String(error).includes("429") ? "limited" : "source_error" }),
    )
    const moment = result.moment
    const failed = result.reason === "limited" || result.reason === "source_error"
    if (!failed) e.candidate = {}
    e.deployment = failed
      ? retain(empty(result.reason === "limited" ? "limited" : "error"), prior)
      : {
          data: moment,
          source: moment?.proof === "index" ? "blockscout" : "rpc",
          state: moment ? "ready" : "missing",
          fetchedAtMs: now,
          sourceAtMs: moment?.atMs ?? null,
          reason: result.reason,
        }
    e.attempts = moment?.proof === "receipt" ? 0 : Math.min(3, e.attempts + 1)
    e.chainAt = moment?.finality === "finalized" ? Infinity : now + [30000, 30000, 90000, 180000][e.attempts]
    ethBusy = false
  }
  function poll(now: number) {
    const jobs: Promise<void>[] = []
    for (const e of [...entries.values()].sort((a, b) => a.progressAt - b.progressAt)) {
      if (e.until <= now) continue
      if (e.metricsAt <= now) jobs.push(metrics(e, now))
      if (adapters[e.asset.chain]) {
        if (
          e.progressAt <= now &&
          rpcBusy < 2 &&
          (e.asset.chain !== "ethereum" || (!ethBusy && ethBlocked <= now))
        )
          jobs.push(refresh(e, now))
        continue
      }
      if (e.asset.chain !== "ethereum" && e.chainAt <= now && rpcBusy < 2 && blockedUntil <= now)
        jobs.push(evidence(e, now))
    }
    if (eth.time && !ethBusy && ethBlocked <= now && blockedUntil <= now && rpcBusy < 2) {
      const next = [...entries.values()]
        .filter((e) => e.asset.chain === "ethereum" && e.until > now && e.chainAt <= now)
        .sort((a, b) => a.chainAt - b.chainAt)[0]
      if (next) jobs.push(verifyDeployment(next, now))
    }
    return Promise.all(jobs)
  }
  function visibleQuote(ca: string, quote: Quote, now = Date.now()): Quote {
    if (
      (quote.chain !== "ethereum" && quote.chain !== "solana" && quote.chain !== "bsc") ||
      !adapters[quote.chain]
    )
      return legacyQuote(ca, quote)
    const e = entries.get(assetKey({ chain: quote.chain, ca }))
    const q = legacyQuote(ca, quote)
    const launchProgress = e ? snapshot(e, now) : undefined
    return {
      ...q,
      ...(q.curve ? { curve: { ...q.curve, progress: null } } : {}),
      launchProgress,
      progress: null,
      market: q.market.replace(/(?:发行|平台参考)进度 [^%]+% · /, ""),
    }
  }
  function legacyQuote(ca: string, quote: Quote): Quote {
    if (!quote.curve && quote.progress == null) return quote
    const reading = entries.get(quote.chain + ":" + ca)?.evidence?.sale
    const stage = reading?.data?.stage
    if (reading?.state !== "conflict" && stage !== "migrated" && stage !== "complete" && stage !== "direct")
      return quote
    if (!quote.curve)
      return {
        ...quote,
        progress: null,
        market: quote.market.replace(/^(?:发行|平台参考)进度 [^%]+% · /, ""),
      }
    // Keep identity, but never advertise a curve quote once the curve is closed.
    return {
      chain: quote.chain,
      ok: quote.ok,
      matched: quote.matched,
      status: quote.status,
      updated: quote.updated,
      symbol: quote.symbol,
      name: quote.name,
      quoteAtMs: null,
      marketState: "unavailable",
      market: reading?.state === "conflict" ? "发行平台存在冲突" : "等待主池报价",
    }
  }
  function prune(quotes: ReadonlyMap<string, Quote>) {
    for (const [key, e] of entries) {
      const q = quotes.get(key)
      if (!q?.ok || q.chain !== e.asset.chain) entries.delete(key)
    }
  }
  function reset() {
    entries.clear()
    resetLaunchCache(send)
  }
  return { read, poll, prune, reset, visibleQuote }
}
