import { expect, test } from "bun:test"
import { createTokenDetails } from "./token-detail"
import { launchOptions } from "./launch-registry"
import { blankProgress, ratioPct } from "./launch-progress"
import type { Asset, ProgressEvidence, Reading } from "./token-data"
import type { Transport } from "./rpc"
import type { Quote } from "./ranking"

const now = 1800000000000
const asset: Asset = { chain: "bsc", ca: "0x" + "a".repeat(40) }
const q: Quote = {
  chain: asset.chain,
  ok: true,
  status: "确认",
  updated: now,
  market: "发行进度 98% · 主池",
  progress: 98,
}
const missing: Reading<never> = {
  data: null,
  source: null,
  state: "missing",
  reason: null,
  sourceAtMs: null,
  fetchedAtMs: null,
}
const offline: Transport = async () => Response.json({})
function sample(at: number, height: number, amount: bigint, hash = "a"): ProgressEvidence {
  const data = blankProgress(asset)
  data.snapshot = { height, hash, observedAtMs: at, finality: "pending" }
  data.expiresAtMs = at + 45000
  data.protocol = "Four.meme"
  data.instance = "test"
  data.phase = "active"
  data.verification = "verified"
  data.basis = "sold"
  data.numeratorRaw = String(amount)
  data.denominatorRaw = "100"
  data.ratioPct = ratioPct(amount, 100n)
  return {
    sale: missing,
    launch: missing,
    progress: { ...missing, state: "ready", source: "four", data, fetchedAtMs: at },
  }
}
function service(load: ReturnType<typeof launchOptions>["load"], send = offline) {
  return createTokenDetails(
    send,
    { time: false, sale: false },
    { solana: false, bsc: true, ethereum: false, load },
  )
}
test("coverage flags fail closed and keep old quotes intact", () => {
  const saved = { ...process.env }
  const env = process.env
  try {
    env.RADAR_TOKEN_DETAILS = "1"
    env.RADAR_LAUNCH_PROGRESS_V1 = "0"
    expect(createTokenDetails(offline).visibleQuote(asset.ca, q)).toBe(q)
    env.RADAR_LAUNCH_PROGRESS_V1 = "1"
    env.RADAR_LAUNCH_ADAPTERS = "flap,doppler"
    env.RADAR_ETH_SALE = "1"
    expect(launchOptions()).toMatchObject({ solana: false, bsc: true, ethereum: false })
    env.RADAR_TOKEN_DETAILS = "0"
    expect(launchOptions()).toMatchObject({ solana: false, bsc: false, ethereum: false })
  } finally {
    for (const k of [
      "RADAR_TOKEN_DETAILS",
      "RADAR_LAUNCH_PROGRESS_V1",
      "RADAR_LAUNCH_ADAPTERS",
      "RADAR_ETH_SALE",
    ]) {
      if (saved[k] === undefined) delete env[k]
      else env[k] = saved[k]
    }
  }
})
test("integer ratio preserves sub-basis points, oversubscription, and missing targets", () => {
  expect([
    ratioPct(0n, 1n),
    ratioPct(1n, 999999n),
    ratioPct(123n, 100n),
    ratioPct(4n, 0n),
    ratioPct(-1n, 1n),
  ]).toEqual(["0.00", "<0.01", "123.00", null, null])
})
test("same CA shares leases, rejects late blocks, accepts sells and revokes reorg", async () => {
  let calls = 0
  const d = service(async (_, send, at) =>
    sample(at, [10, 9, 11, 11][calls++], calls === 1 ? 70n : 50n, calls === 4 ? "b" : "a"),
  )
  const get = (ms: number) => d.read(asset, q, now + ms)?.launchProgress
  get(0)
  await Promise.all([d.poll(now), d.poll(now)])
  expect(calls).toBe(1)
  const quote = d.visibleQuote(asset.ca, q, now)
  expect(quote.launchProgress).toEqual(get(1))
  expect(quote.market).toBe("主池")
  expect(quote.progress).toBeNull()
  await d.poll(now + 15000)
  expect(calls).toBe(1)
  get(15000)
  await d.poll(now + 15000)
  expect(get(15000)?.data?.revision).toBe(1)
  get(30000)
  await d.poll(now + 30000)
  expect(get(30000)?.data).toMatchObject({ revision: 2, ratioPct: "50.00" })
  get(45000)
  await d.poll(now + 45000)
  expect(get(45000)).toMatchObject({
    data: { ratioPct: null, revision: 3 },
    state: "conflict",
    reason: "reorg",
  })
})
test("missing observations never renew the original timestamp", async () => {
  const d = service(async (_, send, at) =>
    at === now
      ? sample(now, 5, 2n)
      : { sale: missing, launch: missing, progress: { ...missing, state: "limited", reason: "limited" } },
  )
  const get = (ms: number) => d.read(asset, q, now + ms)?.launchProgress
  get(0)
  await d.poll(now)
  expect(get(30000)?.state).toBe("ready")
  expect(get(30001)?.reason).toBe("delayed")
  expect(get(45001)?.state).toBe("stale")
  await d.poll(now + 45001)
  expect(get(45002)).toMatchObject({ state: "stale", reason: "limited", fetchedAtMs: now })
})
test("budget denial is transient and RPC batches share one rolling limit", async () => {
  const starts: number[] = []
  let count = 0
  const d = service(
    async (_, send, at) => {
      starts.push(at - now)
      await send("test", { body: JSON.stringify(Array(11).fill({})) })
      return { sale: missing, launch: missing, progress: { ...missing, reason: "unknown_protocol" } }
    },
    async (url) => {
      if (url === "test") count++
      return Response.json({})
    },
  )
  for (let ms = 0; ms <= 110000; ms += 5000) {
    d.read(asset, q, now + ms)
    await d.poll(now + ms)
  }
  expect(starts).toEqual([0, 15000, 30000, 45000, 60000, 75000, 90000, 105000])
  expect(count).toBe(2)
})
test("only a confirmed miss triggers registration backoff", async () => {
  const times: number[] = []
  const d = service(async (_, send, at) => {
    times.push(at - now)
    return { sale: missing, launch: missing, progress: { ...missing, reason: "unknown_protocol" } }
  })
  for (let ms = 0; ms <= 110000; ms += 5000) {
    d.read(asset, q, now + ms)
    await d.poll(now + ms)
  }
  expect(times).toEqual([0, 15000, 45000, 105000])
})

test("eleven public tapes feed the same revision to both production renderers without a price", async () => {
  const { launchBadge, renderTokenData } = await import("./desk/token.js")
  const { boardProgress, detailHtml } = await import("../sidepanel/detail.js")
  const { readPumpProgress } = await import("./launch-pump")
  const { readBscProgress } = await import("./launch-bsc")
  const raw = await Bun.file(import.meta.dir + "/fixtures/token-data/coverage/live.jsonl").text()
  const rows = raw.trim().split("\n")
  expect(rows).toHaveLength(11)
  for (const row of rows) {
    const { ca, tape, progress } = JSON.parse(row)
    const target: Asset = { chain: ca.startsWith("0x") ? "bsc" : "solana", ca }
    const quote = { ...q, chain: target.chain }
    let calls = 0
    const send: Transport = async (url, init) => {
      if (url.includes("binance")) return Response.json({})
      const hit = tape[calls++]
      expect(init.body).toBe(hit.body)
      return Response.json(hit.data, { status: hit.status })
    }
    const service = createTokenDetails(
      send,
      { time: false, sale: false },
      {
        solana: true,
        bsc: true,
        ethereum: false,
        load: (a, s, at, history) =>
          a.chain === "solana"
            ? readPumpProgress(a, s, at, history)
            : readBscProgress(a, s, at, new Set(["four", "flap"])),
      },
    )
    const at = Date.now()
    service.read(target, quote, at)
    await Promise.all([service.poll(at), service.poll(at)])
    expect(calls).toBe(tape.length)
    const d = service.read(target, quote, at + 1)
    if (!d) throw Error("missing detail")
    const view = { ...target, quote: service.visibleQuote(ca, quote, at + 1) }
    expect(view.quote.launchProgress).toEqual(d.launchProgress)
    expect(d.launchProgress?.data?.revision).toBe(1)
    expect(d.launchProgress?.data?.ratioPct).toBe(progress.data.ratioPct)
    const cards = [renderTokenData(d, "m5", quote).issue, detailHtml(d, "m5", at + 1, quote)]
    const badges = [launchBadge(view, at + 1), boardProgress(view, at + 1)]
    if (target.chain === "solana") {
      expect(d.launchProgress?.reason).toBe("progress_conflict")
      for (const card of cards) expect(card).not.toMatch(/98%|0\.00%/)
      expect(badges).toEqual(["", ""])
      continue
    }
    for (const html of [...cards, ...badges]) {
      expect(html).toContain(progress.data.ratioPct.replace("<", "&lt;") + "%")
      expect(html).toContain("实时")
      expect(html).not.toContain("98%")
    }
  }
})

test("pilot requires its independent switch and a permitted version", async () => {
  const { pilotKey } = await import("./launch-adapters/pilot")
  const replay = await Bun.file(import.meta.dir + "/launch-adapters/dbc-replay.json").json()
  const row = replay[0]
  const target: Asset = { chain: "solana", ca: row.keys[0] }
  const names = [
    "RADAR_TOKEN_DETAILS",
    "RADAR_LAUNCH_PROGRESS_V1",
    "RADAR_LAUNCH_ADAPTERS",
    "RADAR_LAUNCH_PILOT",
  ]
  const saved = { ...process.env }
  let calls = 0
  const send: Transport = async () => {
    calls++
    return Response.json(row.body)
  }
  try {
    process.env.RADAR_TOKEN_DETAILS = "1"
    process.env.RADAR_LAUNCH_PROGRESS_V1 = "1"
    process.env.RADAR_LAUNCH_ADAPTERS = pilotKey
    process.env.RADAR_LAUNCH_PILOT = "0"
    expect((await launchOptions().load(target, send, row.now, false)).progress.state).toBe("unsupported")
    expect(calls).toBe(0)
    process.env.RADAR_LAUNCH_PILOT = "1"
    expect((await launchOptions().load(target, send, row.now, false)).progress.data?.protocol).toBe(
      "Meteora DBC",
    )
    expect(calls).toBe(1)
    process.env.RADAR_LAUNCH_PROGRESS_V1 = "0"
    expect(launchOptions().solana).toBe(false)
  } finally {
    for (const k of names) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  }
})
