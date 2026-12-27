import { test, expect } from "bun:test"
import { exampleDetail, examples } from "../telegram/fixtures/token-data/examples.ts"
import { progress, detailHtml, usd } from "./detail.js"
const now = Date.UTC(2026, 11, 16)
const asset = { chain: "bsc", ca: "0x" + "b".repeat(40) }
test("all available shared fixtures render both windows without mutating readings", () => {
  for (const index of Object.keys(examples)) {
    const d = exampleDetail(asset, index, now)
    const before = structuredClone(d)
    for (const key of ["m5", "h1"]) {
      const html = detailHtml(d, key, now)
      expect(html).not.toMatch(/undefined|NaN|null/)
      expect(html).toContain('data-period="' + key + '" aria-pressed="true"')
      expect(html).toContain("2026-12-16 08:00:00")
    }
    expect(d).toEqual(before)
  }
})
test("progress truncates, handles terminal stages and tiny nonzero amounts", () => {
  const active = { stage: "active", progressPct: 99.999 }
  expect(progress(active)).toBe("99.99%")
  expect(progress({ ...active, progressPct: 0 })).toBe("0%")
  expect(progress({ ...active, progressPct: 0.001 })).toBe("&lt;0.01%")
  expect(progress({ ...active, stage: "direct" })).toBe("—")
  expect(usd("0.00001")).toBe("$0.00001")
  expect(usd("0")).toBe("$0")
  expect(usd(null)).toBe("—")
})
test("missing breakdown, stale zero and amount conflicts preserve known values", () => {
  const d = exampleDetail(asset, 5, now)
  d.holders = { ...d.holders, state: "stale", data: 0 }
  const html = detailHtml(d, "m5", now + 30000)
  expect(html).toContain("已过期 · 30 秒前")
  expect(html).toContain("持币地址</small><b>0")
  expect(html).toContain("缺少分向金额")
  expect(html).toContain("$100")
  expect(html).toContain("净买入额</small><b>—")
  const flap = exampleDetail(asset, 1, now)
  expect(detailHtml(flap, "m5", now)).toContain("+$5,400")
  flap.trades.m5.state = "conflict"
  expect(detailHtml(flap, "m5", now)).not.toContain("+$5,400")
})

import { tokenView } from "./detail.js"
test("discussion is unknown until complete, independent quote survives outages and first mention", () => {
  const market = { state: "ready", quote: { chain: "bsc", price: 5 }, asOfMs: now }
  const row = { ...asset, status: "no_mentions", mentions: 0, groups: 0, accounts: 0, origins: [] }
  const snapshot = { groupCount: 1, coverage: "complete", token: row }
  const read = (data) => tokenView(asset, data, market, 15).token
  expect(read(null).quote.price).toBe(5)
  expect(read(null).mentions).toBeNull()
  expect(read({ ...snapshot, coverage: "gap" }).mentions).toBeNull()
  expect(read({ ...snapshot, groupCount: 0 }).mentions).toBeNull()
  expect(read(snapshot).mentions).toBe(0)
  expect(read(snapshot).notice).toContain("近 15 分钟暂无群聊提及")
  const first = read({ ...snapshot, coverage: "gap", token: { ...row, status: "ranked", mentions: 1 } })
  expect(first.mentions).toBe(1)
  expect(first.notice).toContain("仅统计已收到的信号")
  expect(read({ ...snapshot, token: { ...row, chain: "ethereum", mentions: 5 } }).mentions).toBeNull()
  expect(tokenView(asset, snapshot, { legacy: true }, 15).token.notice).toContain("升级")
})
test("stale price keeps supplier timestamp, no pool and RPC failures leave discussion intact", () => {
  const snapshot = {
    groupCount: 1,
    coverage: "complete",
    token: { ...asset, mentions: 3, origins: [], quote: { price: 7 } },
  }
  const stale = tokenView(
    asset,
    snapshot,
    { state: "stale", asOfMs: now, quote: { price: 1, quoteAtMs: now - 30000 } },
    5,
  )
  expect(stale.token.quote).toEqual({ price: 1, quoteAtMs: now - 30000, stale: true })
  for (const reason of ["rpc_pending", "no_pool", "invalid_contract", "limited", "upstream"]) {
    const row = tokenView(asset, snapshot, { state: "unavailable", reason, quote: null }, 5).token
    expect(row.mentions).toBe(3)
    expect(row.quote).toBeNull()
    expect(row.market).not.toBe("行情暂缺")
  }
})

test("current window completeness takes priority over two-window coverage", () => {
  const token = { ...asset, status: "no_mentions", mentions: 0, groups: 0, accounts: 0, origins: [] }
  const read = (flags) => tokenView(asset, { token, groupCount: 1, ...flags }, {}, 60).token
  const full = read({ windowComplete: true, coverage: "gap" })
  expect(full.notice).toContain("近 60 分钟暂无群聊提及")
  expect([full.mentions, full.groups, full.accounts]).toEqual([0, 0, 0])
  const incomplete = read({ windowComplete: false, coverage: "complete" })
  expect([incomplete.mentions, incomplete.groups, incomplete.accounts]).toEqual([null, null, null])
  expect(read({ windowComplete: true, groupCount: 0 }).mentions).toBeNull()
  expect(read({ coverage: "complete" }).mentions).toBe(0)
})

test("partial keeps exact supplier explanation in preference to generic upstream", () => {
  for (const market of ["流动性不足或未知 · 暂停报价", "双源价格分歧 · 暂停报价"]) {
    const data = { state: "partial", reason: "upstream", quote: { market, quoteAtMs: null } }
    expect(tokenView(asset, null, data, 15).token.market).toBe(market)
  }
})

const eth = { ...asset, chain: "ethereum" }
const hash = "0x" + "f".repeat(64)
const start = {
  kind: "scheduled",
  atMs: now - 720000,
  source: "doppler",
  proof: "contract",
  finality: "pending",
  txHash: hash,
}
const auction = {
  phase: "active",
  basis: "minimumRaise",
  protocol: "Doppler",
  amountRaw: "24000000",
  targetRaw: "20000000",
  upperRaw: "40000000",
  decimals: 6,
  currency: "ETH",
  ratioPct: "120.00",
  primary: start,
  timeline: [start],
}
function renderEth(data, reading = {}) {
  return detailHtml(
    {
      ...exampleDetail(eth, 1, now),
      ethereumLaunch: { data, state: "ready", source: "rpc", fetchedAtMs: now, ...reading },
    },
    "m5",
    now,
  )
}
test("Ethereum auctions preserve the full rate, separate the cap and allow a decline", () => {
  const html = renderEth(auction)
  for (const text of [
    "拍卖中",
    "最低目标已达",
    "24 / 20 ETH",
    "120.00%",
    "提前结束上限 40 ETH",
    "约定开售",
    "2026-12-16 07:48:00",
    "待确认",
    "https://etherscan.io/tx/" + hash,
    "核验依据与统计范围",
  ])
    expect(html).toContain(text)
  expect(html).not.toMatch(/data-demo|type="range"|已迁移/)
  expect(renderEth({ ...auction, amountRaw: "18000000", ratioPct: "90" })).toContain("距最低额还差 2 ETH")
  expect(renderEth({ ...auction, amountRaw: "1", ratioPct: "0.00" })).toContain("&lt;0.01%")
  expect(renderEth({ ...auction, targetRaw: "0" })).not.toContain("120.00%")
})
test("Ethereum plans, unverified times and conflicts keep distinct labels and safe links", () => {
  const plan = { ...start, atMs: now + 3600000, txHash: hash + "/x", source: "<img>" }
  const html = renderEth({ ...auction, phase: "scheduled", primary: plan, timeline: [plan] })
  expect(html).toContain("计划开售")
  expect(html).toContain("今天 09:00")
  expect(html).not.toMatch(/etherscan|<img>|120.00%/)
  const deployed = { ...plan, kind: "deployed", source: "blockscout", atMs: now - 1000, blockHash: hash }
  const conflict = renderEth(
    { phase: "unknown", primary: deployed, timeline: [deployed, { ...deployed, atMs: now - 90000 }] },
    { state: "conflict" },
  )
  for (const label of [
    "合约部署",
    "Blockscout",
    "07:58:30",
    "时间分歧",
    "实际开售待核验",
    "https://etherscan.io/block/" + hash,
  ])
    expect(conflict).toContain(label)
  expect(renderEth(null, { state: "limited" })).toContain("来源限流")
  expect(renderEth(auction, { state: "stale" })).toContain("已过期")
  expect(detailHtml(exampleDetail(eth, 1, now), "m5", now)).toContain("平台参考")
})

test("terminal states, unknown pools and legacy chain readings do not inherit auction progress", () => {
  for (const [phase, label] of Object.entries({
    ended: "已到期，待确认",
    unmet: "未达标",
    refunding: "退款中",
    migrated: "已迁移",
    direct: "内盘不适用",
  })) {
    const html = renderEth({ ...auction, phase })
    expect(html).toContain(label)
    expect(html).not.toMatch(/120.00%|id="ethRate"/)
  }
  const pool = { ...start, kind: "poolCreated", poolId: hash }
  const html = renderEth({ phase: "unknown", primary: pool, timeline: [pool] })
  expect(html).toContain("已发现主池")
  expect(html).not.toMatch(/直接建池|已迁移/)
  expect(detailHtml(exampleDetail(eth, 0, now), "m5", now)).toContain("开售时间")
  expect(renderEth({ ...auction, basis: "sold" })).toContain("已售代币占比")
  expect(renderEth({ ...auction, basis: "migration" })).toContain("迁移目标进度")
  expect(renderEth({ ...auction, amountRaw: "1", decimals: 18, ratioPct: "<0.01" })).toContain(
    "0.000000000000000001",
  )
})
