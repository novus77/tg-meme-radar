import { expect, test } from "bun:test"
import { exampleDetail } from "../telegram/fixtures/token-data/examples.ts"
import { boardProgress, currentDetail, detailHtml, tokenView } from "./detail.js"

const now = Date.UTC(2026, 11, 16)
const asset = { chain: "bsc", ca: "0x" + "b".repeat(40) }
const snapshot = { height: 123, observedAtMs: now, finality: "pending", tx: "0x" + "a".repeat(64) }
const progress = {
  assetKey: "bsc:" + asset.ca,
  protocol: "Four.meme",
  version: "v2",
  instance: "sale-1",
  phase: "active",
  basis: "sold",
  numeratorRaw: "6000000",
  denominatorRaw: "10000000",
  unit: { id: asset.ca, symbol: "枚", decimals: 6 },
  ratioPct: "60.00",
  verification: "verified",
  snapshot,
  revision: 4,
  expiresAtMs: now + 45000,
}
const migration = {
  basis: "migration",
  numeratorRaw: "8000000000000000000",
  denominatorRaw: "20000000000000000000",
  unit: { id: "native", symbol: "BNB", decimals: 18 },
  ratioPct: "40.00",
  verification: "verified",
}
function detail(fields = {}, reading = {}) {
  return {
    ...exampleDetail(asset, 1, now),
    launchProgress: {
      state: "ready",
      source: "four",
      fetchedAtMs: now + 50000,
      data: { ...progress, ...fields },
      ...reading,
    },
  }
}
const render = (fields, reading) => detailHtml(detail(fields, reading), "m5", now)

test("dual goals have separate calculations, evidence, quantities and fixed explorer links", () => {
  const html = render({ secondary: migration })
  for (const text of [
    "6 / 10 枚",
    "剩余 4 枚",
    "8 / 20 BNB",
    "还差 12 BNB",
    "60.00%",
    "40.00%",
    "secondaryCalculation",
    "分子 8000000000000000000",
    "BSC 主网",
    asset.ca,
    "v2",
    "sale-1",
    "区块 123",
    "2026-12-16 08:00:00",
    "08:00:50",
    "https://bscscan.com/tx/" + snapshot.tx,
  ])
    expect(html).toContain(text)
  expect(html).not.toMatch(/72.48%|data-demo|type="range"|undefined|NaN/)
  expect(render({ snapshot: { ...snapshot, tx: snapshot.tx + "/evil" }, protocol: "<img>" })).not.toMatch(
    /bscscan|<img>/,
  )
})

test("board and detail age by observation only, with strict boundaries", () => {
  const d = detail()
  const row = { ...asset, quote: { launchProgress: d.launchProgress } }
  for (const [ms, label] of [
    [30000, "实时"],
    [30001, "延迟"],
    [45000, "延迟"],
    [45001, "已过期"],
  ]) {
    expect(detailHtml(d, "h1", now + ms)).toContain(label)
    expect(boardProgress(row, now + ms)).toContain(label)
  }
  expect(boardProgress({ ...row, chain: "ethereum" }, now)).toBe("")
  expect(boardProgress(asset, now)).toBe("")
  expect(render({ verification: "estimated" })).not.toContain("实时")
  expect(render({ referencePct: "72.48" }, { reason: "progress_conflict", state: "conflict" })).toContain(
    "平台参考 72.48%",
  )
})

test("explicit withdrawal never falls through to old sale or quote", () => {
  const d = detail({}, { data: null, state: "missing", reason: "no_target" })
  expect(detailHtml(d, "m5", now)).not.toContain("72.48%")
  const quote = { market: "发行进度 72.48% · 交易池", launchProgress: detail().launchProgress }
  expect(tokenView(asset, null, { detail: d, quote }, 5).token.market).toBe("交易池")
  delete d.launchProgress
  expect(detailHtml(d, "m5", now)).toContain("72.48%")
  for (const reason of ["identity_conflict", "version_mismatch", "reorg", "unsupported_version"])
    expect(render({}, { reason })).not.toContain("60.00%")
  for (const fields of [
    { denominatorRaw: "0" },
    { numeratorRaw: "-1" },
    { unit: null },
    { snapshot: null },
    { ratioPct: "0.00" },
    { phase: "direct" },
    { phase: "migrated" },
    { phase: "scheduled" },
  ])
    expect(render(fields)).not.toContain("<progress")
})

test("fixed point, tiny values, active zero, waiting and ETH overfunding preserve meaning", () => {
  expect(
    render({ basis: "protocolRatio", numeratorRaw: "1", denominatorRaw: "1000000", ratioPct: "<0.01" }),
  ).toContain("&lt;0.01%")
  expect(render({ numeratorRaw: "0", ratioPct: "0.00" })).toContain("0.00%")
  expect(render({ phase: "goalReached", numeratorRaw: "10000000", ratioPct: "100.00" })).toContain(
    "等待迁移确认",
  )
  const d = detail({
    ...migration,
    protocol: "Doppler",
    assetKey: "ethereum:" + asset.ca,
    basis: "minimumRaise",
    unit: { id: "native", symbol: "ETH", decimals: 18 },
    numeratorRaw: "24000000000000000000",
    upperRaw: "40000000000000000000",
    ratioPct: "120.00",
  })
  d.chain = "ethereum"
  const primary = {
    kind: "deployed",
    atMs: now - 3000,
    proof: "receipt",
    source: "rpc",
    finality: "finalized",
  }
  d.ethereumLaunch = { state: "ready", data: { primary, timeline: [primary], phase: "unknown" } }
  const html = detailHtml(d, "m5", now)
  for (const label of ["120.00%", 'value="100"', "提前结束上限 40 ETH", "拍卖中", "合约部署", "07:59:57"])
    expect(html).toContain(label)
})

test("late revisions and old instances cannot replace a correction or reversal", () => {
  const d = detail()
  expect(currentDetail(asset, d, detail({ revision: 3 }))).toBe(d)
  expect(currentDetail(asset, d, detail({ instance: "old" }))).toBe(d)
  const down = detail({ revision: 5, numeratorRaw: "5000000", ratioPct: "50.00" })
  expect(currentDetail(asset, d, down)).toBe(down)
  expect(
    currentDetail(asset, down, detail({ assetKey: "ethereum:" + asset.ca })).launchProgress.data,
  ).toBeNull()
  const withdrawn = detail({ revision: 6 }, { reason: "reorg" })
  expect(currentDetail(asset, withdrawn, down)).toBe(withdrawn)
  expect(currentDetail({ ...asset, chain: "ethereum" }, d, down)).toBeNull()
})

test("unconfirmed second target shows only amounts, no invented migration percentage", () => {
  const html = render({ secondary: { ...migration, basis: null, ratioPct: null, verification: "none" } })
  expect(html).toContain("8 / 20 BNB")
  expect(html).not.toMatch(/40.00%|迁移目标进度|undefined/)
  expect(render({}, { reason: "instance_mismatch" })).not.toContain("60.00%")
  expect(render({}, { reason: "protocol_conflict" })).not.toContain("60.00%")
})

test("missing quote decimals preserve verified token sales and suppress only the affected funds", () => {
  const html = render({ secondary: migration }, { state: "partial", reason: "unit_mismatch" })
  expect(html).toContain("60.00%")
  expect(html).not.toContain("40.00%")
  expect(render(migration, { state: "partial", reason: "unit_mismatch" })).not.toContain("40.00%")
})
