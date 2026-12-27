import { test, expect } from "bun:test"
import { percent, growth, fullPage, gmgn, queryFor, money } from "./client.js"
const ca = "0x" + "ab".repeat(20)
test("S05 price and discussion use different scales and keep zero", () => {
  expect(growth(0.25)).toBe("+25%")
  expect(percent(-3)).toBe("-3.00%")
  expect(percent(0)).toBe("0.00%")
  expect(money(0)).toBe("$0")
  expect(money(null)).toBe("—")
  expect(money(1e-11)).not.toBe("$0")
})
test("S06 S12 workbench, GMGN and board actions use validated destinations", () => {
  const t = { chain: "bsc", ca }
  expect(fullPage(t, 15)).toBe("http://127.0.0.1:3766/radar?chain=bsc&window=15&token=" + ca)
  expect(gmgn(t)).toBe("https://gmgn.ai/bsc/token/" + ca)
  expect(gmgn({ ...t, ca: "bad" })).toBeUndefined()
  expect(queryFor("boards", t, "all", 60)).toBe("view=boards&chain=all&window=60")
  expect(queryFor("activity", t, "all", 60)).toBe("view=activity")
})
import { snapshotState } from "./client.js"
test("S09 disconnect freezes current session only; changed session clears old data even on 503", () => {
  const last = { version: 1, session: "old", connected: true, phase: "接收中", asOf: 100 }
  expect(snapshotState(last, { ...last, phase: "中断", asOf: 200 }).snapshot).toBe(last)
  expect(snapshotState(last, { session: "new", error: "中断" }).snapshot).toBeNull()
  expect(snapshotState(last, { ...last, connected: false }).snapshot).toBeNull()
  expect(snapshotState(last, { error: "network" }).snapshot).toBe(last)
  expect(snapshotState(last, { version: 2 }).snapshot).toBeNull()
})

test("three chain deep links and explicit capability negotiation", () => {
  const caps = { panelV2: true, tokenDetail: true }
  for (const chain of ["ethereum", "bsc", "solana"]) {
    const t = { chain, ca: chain === "solana" ? "1".repeat(32) : ca }
    expect(Object.fromEntries(new URL(fullPage(t, 60)).searchParams)).toEqual({
      chain,
      window: "60",
      token: t.ca,
    })
    const base = "view=token&chain=" + chain + "&ca=" + t.ca + "&window=5"
    expect(queryFor("token", t, "", 5, caps)).toBe(base + "&panel=2&detail=1")
    expect(queryFor("token", t, "", 5, { panelV2: true })).toBe(base + "&panel=2")
    expect(queryFor("token", t, "", 5)).toBe(chain === "ethereum" ? undefined : base)
  }
  expect(queryFor("boards", null, "ethereum", 15, caps)).toBe("view=boards&chain=ethereum&window=15&panel=2")
  expect(queryFor("activity", null, "", 5, caps)).toBe("view=activity&panel=2")
})

import { poolQuery, debot } from "./client.js"
test("Ethereum resolves with panel=2 only and external links preserve the network", () => {
  const t = { chain: "ethereum", ca, id: ca }
  expect(poolQuery(t)).toBeUndefined()
  expect(poolQuery(t, { panelV2: true })).toBe("resolve?chain=ethereum&pair=" + ca + "&panel=2")
  expect(gmgn(t)).toBe("https://gmgn.ai/eth/token/" + ca)
  expect(debot(t)).toBe("https://debot.ai/token/eth/" + ca)
})

import { lookup } from "./client.js"
import { MarketWatch } from "./market.js"
const asset = { chain: "ethereum", ca }
const status = { version: 1, enabled: true, tokenDetail: true }
const ready = { ...asset, version: 1, state: "ready", quote: { chain: "ethereum", price: 2 } }

test("market uses only canonical public fields and ignores a foreign detail", async () => {
  const calls = []
  const result = await lookup({ ...asset, pair: ca, url: "private" }, undefined, async (url, init) => {
    calls.push(new Request(url, init))
    return Response.json(calls.length === 1 ? status : { ...ready, detail: { chain: "bsc", ca } })
  })
  expect(calls.map((r) => [r.method, r.url])).toEqual([
    ["GET", "http://127.0.0.1:3766/market/status"],
    ["POST", "http://127.0.0.1:3766/market/lookup"],
  ])
  expect(calls[1].headers.get("Content-Type")).toBe("application/json")
  expect(await calls[1].json()).toEqual(asset)
  expect(result.quote.price).toBe(2)
  expect(result.detail).toBeNull()
})
test("legacy and disabled stop before POST, limited honours Retry-After, wrong chain fails", async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    Response.json({ ...status, enabled: false }),
  ]) {
    let count = 0
    expect(
      (
        await lookup(asset, undefined, async () => {
          count++
          return response
        })
      ).legacy,
    ).toBeTrue()
    expect(count).toBe(1)
  }
  const read = (response) =>
    lookup(asset, undefined, async (url) => (url.endsWith("status") ? Response.json(status) : response))
  expect(
    (await read(new Response(null, { status: 429, headers: { "Retry-After": "11" } }))).retryAfterMs,
  ).toBe(11000)
  expect((await read(Response.json({ ...ready, chain: "bsc" }))).quote).toBeUndefined()
  expect((await read(Response.json({ ...ready, quote: { chain: "bsc", price: 3 } }))).quote).toBeUndefined()
})
test("switch, hide, restore and close abort old watches even if responses arrive late", async () => {
  const pending = []
  const seen = []
  const watch = new MarketWatch(
    (data) => seen.push(data),
    (t, signal) => new Promise((resolve) => pending.push({ signal, resolve })),
  )
  const first = watch.start(asset)
  const second = watch.start({ ...asset, chain: "bsc" })
  expect(pending[0].signal.aborted).toBeTrue()
  watch.stop()
  expect(pending[1].signal.aborted).toBeTrue()
  const restored = watch.start(asset)
  pending[2].resolve(ready)
  pending[0].resolve({ state: "old" })
  pending[1].resolve({ state: "hidden" })
  await Promise.all([first, second, restored])
  watch.stop()
  expect(seen).toEqual([ready])
  expect(pending[2].signal.aborted).toBeTrue()
})

test("manual refresh respects local 429 cooldown and resumes after stop", async () => {
  let count = 0
  const watch = new MarketWatch(
    () => {},
    async () => {
      count++
      return { limited: true, retryAfterMs: 6000 }
    },
  )
  await watch.start(asset)
  await watch.start(asset, true)
  watch.stop()
  expect(count).toBe(1)
  await watch.start(asset)
  watch.stop()
  expect(count).toBe(2)
})
