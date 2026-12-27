import { expect, test } from "bun:test"
import { marketRoute, type Lookup } from "./market-lookup"
import type { Asset } from "./token-data"

const origin = "http://127.0.0.1:3789"
const id = "a".repeat(32)
const extension = "chrome-extension://" + id
const ca = "0x" + "ab".repeat(20)
const token = { chain: "ethereum", ca } as const
const read: Lookup = (asset, now) => ({
  state: "ready",
  quote: { chain: asset.chain, ok: true, status: "ok", market: "ready", price: "1", updated: now, privateNote: "hidden" },
  detail: null,
})
function post(body: unknown, from = origin, type = "application/json") {
  return new Request(origin + "/market/lookup", {
    method: "POST", headers: { Origin: from, "Content-Type": type }, body: JSON.stringify(body),
  })
}

test("market is disabled without a reader and status is independent of Telegram", async () => {
  const route = marketRoute(origin, id, false)
  expect(await (await route(new Request(origin + "/market/status"))).json()).toEqual({
    version: 1, enabled: false, tokenDetail: false,
  })
  expect((await route(post(token))).status).toBe(503)
})

test("only a single validated asset from an authorized client can renew demand", async () => {
  const seen: Asset[] = []
  const route = marketRoute(origin, id, true, (asset, now) => {
    seen.push(asset)
    return read(asset, now)
  })
  for (const bad of [null, [token], {}, { ca }, { ...token, ca: "0xAA" }, { ...token, chain: "solana" },
    { ...token, chain: "base" }, { ...token, url: "https://example.org" }])
    expect((await route(post(bad))).status).toBe(400)
  for (const from of ["", "null", "https://debot.ai", origin + ".example.org", extension + "b"])
    expect((await route(post(token, from))).status).toBe(403)
  expect((await route(post(token, origin, "text/plain"))).status).toBe(415)
  expect((await route(new Request(origin + "/market/lookup"))).status).toBe(405)
  expect(seen).toEqual([])
  const res = await route(post({ ...token, ca: "0x" + "AB".repeat(20) }, extension))
  expect(res.status).toBe(200)
  expect(res.headers.get("Cache-Control")).toBe("no-store")
  expect(await res.json()).toMatchObject({ ...token, quote: { price: "1" }, detail: null, state: "ready" })
  const other = await route(post({ ca, chain: "bsc" }))
  expect(await other.text()).not.toContain("hidden")
  expect(seen).toEqual([token, { ca, chain: "bsc" }])
})

test("CORS preflight never queries a token and a full queue backs off", async () => {
  const route = marketRoute(origin, id, true, () => null)
  const check = (from: string) => route(new Request(origin + "/market/lookup", {
    method: "OPTIONS", headers: { Origin: from, "Access-Control-Request-Method": "POST" },
  }))
  expect((await check(extension)).headers.get("Access-Control-Allow-Origin")).toBe(extension)
  expect((await check("https://example.org")).status).toBe(403)
  const res = await route(post(token))
  expect(res.status).toBe(429)
  expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0)
})
