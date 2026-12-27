import { expect, test } from "bun:test"
import { acceptDetail, launchBadge, renderTokenData, tokenAction } from "./desk/token.js"
import { blankProgress } from "./launch-progress"
import type { Asset, LaunchProgress, Reading, TokenDetail } from "./token-data"

const asset: Asset = { chain: "bsc", ca: "0x" + "a".repeat(40) }
const now = Date.now()
const missing = {
  data: null,
  state: "missing",
  reason: null,
  source: null,
  sourceAtMs: null,
  fetchedAtMs: null,
} as const
const unit = { id: asset.ca, symbol: "枚", decimals: 6 }
const snapshot = { height: 123, observedAtMs: now, finality: "finalized" } as const
function fixture(patch: Partial<LaunchProgress> = {}, a = asset) {
  const data: LaunchProgress = {
    ...blankProgress(a),
    protocol: "Four.meme",
    version: "2",
    instance: "pool",
    revision: 3,
    phase: "active",
    basis: "sold",
    numeratorRaw: "6000000",
    denominatorRaw: "10000000",
    unit,
    ratioPct: "60.00",
    verification: "verified",
    snapshot,
    ...patch,
  }
  const launchProgress: Reading<LaunchProgress> = {
    ...missing,
    data,
    state: "ready",
    source: "four",
    fetchedAtMs: now,
  }
  return {
    ...a,
    launchProgress,
    holders: missing,
    launch: missing,
    sale: missing,
    trades: { m5: missing, h1: missing },
  } satisfies TokenDetail
}
const issue = (d: TokenDetail) => renderTokenData(d, "m5", null).issue
function modal(d: TokenDetail, action = "dataSources", id = "") {
  return tokenAction(
    { asset: { data: d, period: "m5" }, modal: (title: string, body: string) => title + body },
    action,
    id,
    null,
    [],
    {},
    null,
  )
}
test("首页使用报价证据并按观测时刻跨过 30 和 45 秒边界", () => {
  const quote = fixture()
  const badge = (ms: number) => launchBadge({ ...asset, quote }, now + ms)
  expect(badge(30000)).toContain("实时")
  expect(badge(30001)).toContain("延迟")
  expect(badge(45000)).toContain("延迟")
  expect(badge(45001)).toContain("上次 60.00% · 已过期")
  expect(launchBadge({ ...asset, quote: { ...quote, chain: "ethereum" } })).toBe("")
  expect(launchBadge({ ...asset, quote: fixture({ verification: "estimated" }) })).toBe("")
  const stale = fixture({ snapshot: { ...snapshot, observedAtMs: now - 50000 } })
  expect(issue(stale)).toContain("上次 60.00%")
  expect(issue(stale)).toContain("已过期")
})
test("无池、双目标、未证迁移的募集上限与计算说明", () => {
  const secondary = {
    basis: null,
    unit: { id: "bsc:native", symbol: "BNB", decimals: 18 },
    numeratorRaw: "8000000000000000000",
    denominatorRaw: "20000000000000000000",
    upperRaw: null,
    ratioPct: null,
    verification: "verified",
  } as const
  const d = fixture({ secondary })
  expect(issue(d)).toContain("剩余 4 枚")
  expect(issue(d)).toContain("8 / 20 BNB")
  expect(issue(d)).not.toContain("40.00%")
  expect(modal(d, "saleInfo", "1")).toContain("尚未证实")
  const both = fixture({ secondary: { ...secondary, basis: "migration", ratioPct: "40.00" } })
  expect(issue(both)).toContain("40.00%")
  expect(modal(both, "saleInfo", "1")).toContain("20000000000000000000")
  expect(modal(both)).toContain(asset.ca)
  expect(modal(both)).toContain("区块 123")
})
test("终态、撤值和旧版回退互斥", () => {
  for (const phase of ["direct", "migrated", "scheduled", "ended", "unmet", "refunding"] as const)
    expect(issue(fixture({ phase }))).not.toContain("60.00%")
  expect(issue(fixture({ phase: "goalReached" }))).toContain("等待迁移确认")
  expect(issue(fixture({ denominatorRaw: "0" }))).not.toContain("60.00%")
  const d: TokenDetail = fixture()
  d.sale = {
    ...missing,
    state: "ready",
    data: {
      stage: "active",
      platform: "旧平台",
      progressBasis: "sold",
      progressPct: 55,
      estimate: false,
      currency: null,
      reserve: null,
      target: null,
    },
  }
  d.launchProgress = { ...missing, state: "conflict", reason: "reorg" }
  expect(issue(d)).not.toContain("55.00%")
  expect(issue(d)).toContain("区块重组")
  delete d.launchProgress
  expect(issue(d)).toContain("55.00%")
})
test("同址换链、迟到修订、错实例和撤值", () => {
  const a = { ...asset, data: fixture() }
  expect(acceptDetail(a, { ...fixture(), chain: "ethereum" })).toBeNull()
  expect(acceptDetail(a, fixture({ revision: 2 }))).toBe(a.data)
  expect(acceptDetail(a, fixture({ instance: "old" }))).toBe(a.data)
  expect(acceptDetail(a, fixture({ assetKey: "ethereum:" + asset.ca }))?.launchProgress.data).toBeNull()
  expect(acceptDetail(a, fixture({ revision: 4, ratioPct: null }))?.launchProgress.data?.ratioPct).toBeNull()
})
test("拍卖允许超募，保留以太坊部署时间，来源拒绝非交易链接", () => {
  const d: TokenDetail = fixture(
    {
      protocol: "Doppler",
      basis: "minimumRaise",
      numeratorRaw: "12000000",
      ratioPct: "120.00",
      upperRaw: "40000000",
      snapshot: { ...snapshot, tx: '"><img src=x>' },
    },
    { ...asset, chain: "ethereum" },
  )
  const primary = {
    atMs: now,
    kind: "deployed",
    source: "rpc",
    proof: "receipt",
    finality: "finalized",
  } as const
  d.ethereumLaunch = {
    ...missing,
    state: "ready",
    data: {
      primary,
      timeline: [primary],
      phase: "unknown",
      basis: null,
      amountRaw: null,
      targetRaw: null,
      upperRaw: null,
      decimals: null,
      currency: null,
      ratioPct: null,
      protocol: null,
      instance: null,
    },
  }
  expect(issue(d)).toContain("120.00%")
  expect(issue(d)).toContain('value="100"')
  expect(issue(d)).toContain("最低目标已达")
  expect(issue(d)).toContain("合约部署")
  expect(modal(d)).toContain("合约部署")
  expect(modal(d)).not.toContain("<img")
  expect(modal(d, "saleInfo", "0")).toContain("提前结束上限 40")
})
test("极小正值、回落、来源分歧和缺失证据", () => {
  const d = fixture({
    basis: "protocolRatio",
    numeratorRaw: "1",
    denominatorRaw: "1000000000000000000",
    ratioPct: "<0.01",
    referencePct: "72.48",
  })
  expect(issue(d)).toContain("&lt;0.01%")
  expect(modal(d, "saleInfo", "0")).toContain("协议比例基数")
  expect(issue(fixture({ snapshot: null }))).not.toContain("60.00%")
  expect(issue(fixture({ numeratorRaw: "0", ratioPct: "0.00" }))).toContain("0.00%")
  const a = { ...asset, data: fixture() }
  const lower = fixture({ revision: 4, numeratorRaw: "5400000", ratioPct: "54.00" })
  expect(acceptDetail(a, lower)).toBe(lower)
  d.launchProgress.reason = "progress_conflict"
  d.launchProgress.state = "conflict"
  expect(issue(d)).toContain("待复核")
  expect(issue(d)).toContain("平台参考 72.48%")
  d.launchProgress.reason = "identity_conflict"
  expect(issue(d)).not.toContain("72.48%")
  expect(issue(d)).not.toContain("0.01%")
})
test("不展示与原始量矛盾的百分比，过期提供重新核验入口", () => {
  expect(issue(fixture({ ratioPct: "70.00" }))).not.toContain("70.00%")
  expect(issue(fixture({ unit: null }))).not.toContain("60.00%")
  expect(issue(fixture({ snapshot: { ...snapshot, observedAtMs: now - 46000 } }))).toContain(
    'data-a="launchRetry"',
  )
})
