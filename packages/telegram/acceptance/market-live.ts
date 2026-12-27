// Opt-in: real public providers, synthetic Telegram events and an isolated SQLite store.
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { Database } from "bun:sqlite"
import { serveFeed } from "../feed"
import { openStore } from "../store"
import { options } from "../stats"

if (!Bun.argv.includes("--public")) throw Error("Pass --public to query public RPC and market providers")
const port = Number(Bun.argv[2])
assert(port > 1024 && port !== 3765 && port !== 3766)
const origin = "http://127.0.0.1:" + port
const folder = mkdtempSync(tmpdir() + "/market-live-")
const now = () => Math.floor(Date.now() / 1000)
const bot = { id: 8810, username: "sample_bot", can_join_groups: true, can_read_all_group_messages: true }
const chat = { id: -55, type: "supergroup", title: "sample" }
const db = openStore(folder + "/" + bot.id + ".sqlite")
db.ingest([{ update_id: 1, my_chat_member: { chat, new_chat_member: { status: "member" } } }], now() - 4000)
db.toggle(chat.id, true, now() - 3999)
for (let i = 3960; i >= 0; i -= 30) db.ingest([], now() - i)
let online = false
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    if (!online) return new Response(null, { status: 503 })
    const url = new URL(req.url)
    if (url.pathname === "/state") {
      db.ingest([], now())
      return Response.json({ statsVersion: 2, phase: "接收中", bot, ...db.snapshot(), lastSync: now()*1000 })
    }
    if (url.pathname === "/stats") return Response.json({ bot: bot.id, ...db.stats(options(url)!) })
    return new Response(null, { status: 404 })
  },
})
process.env.RADAR_MARKET_LOOKUP = "1"
const verifyTime = Bun.argv.includes("--eth-time")
if (verifyTime) process.env.RADAR_ETH_TIME = "1"
serveFeed(port, receiver.port!, folder)
const thin = Bun.argv.includes("--thin")
const samples = [
  { chain: "ethereum", ca: "0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce" },
  { chain: "bsc", ca: thin ? "0x7f00a37e437b5d619600d628136237c56129ffff" : "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82" },
  { chain: "solana", ca: thin ? "3am367MzKizMvZNeHTTjrdup2BUGSCYtU7K2sJXTpump" : "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
]
const get = async (path: string) => (await fetch(origin + path)).json()
async function query(asset: typeof samples[number]) {
  const r = await fetch(origin + "/market/lookup", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(asset),
  })
  assert.equal(r.status, 200)
  const data = await r.json()
  assert.equal(data.ca, asset.ca)
  assert.equal(data.chain, asset.chain)
  return data
}
const start = performance.now()
const found = await Promise.all(samples.map(async asset => {
  for (let i = 0; i < 16; i++) {
    const result = await query(asset)
    if ((result.quote?.price && result.detail?.holders.state !== "loading") || i === 15) {
      console.log(asset.chain, result.state, result.quote?.symbol, result.reason, result.quote?.market,
        result.detail?.holders.state, Math.round(performance.now() - start), "ms")
      if (thin && result.quote?.reason === "low_liquidity") return !result.quote.price && result.state === "partial"
      return !!result.quote?.price
    }
    await Bun.sleep(1500)
  }
}))
if (verifyTime) {
  assert.equal((await get("/market/status")).capabilities.ethereumLaunchV1,true)
  for (let i=0;i<45;i++) {
    const reading = (await query(samples[0])).detail?.ethereumLaunch
    if (reading?.data?.primary?.kind === "deployed") {
      console.log("SHIB before signal", JSON.stringify(reading))
      assert.equal(reading.data.primary.atMs,1596220363000)
      assert.equal(reading.data.phase,"unknown")
      break
    }
    if (i===44) throw Error("Missing SHIB deployment: " + JSON.stringify(reading))
    await Bun.sleep(1000)
  }
}
const times = []
for (let i = 0; i < 30; i++) {
  const begin = performance.now()
  await query(samples[0])
  times.push(performance.now() - begin)
}
console.log("cache p95 ms", times.sort((a,b) => a-b)[28].toFixed(2))
online = true
await Bun.sleep(1700)
const desk = "/desk/snapshot?window=15&chain=all"
const asset = samples[0]
const panel = "/sidepanel/snapshot?view=token&panel=2&chain=ethereum&window=15&ca=" + asset.ca
const before = await get(desk)
assert.equal(before.bot, bot.id)
assert.deepEqual(before.events, [])
assert.deepEqual(before.quotes, {})
assert.deepEqual(before.board.boards.hot, [])
assert.equal((await get(panel)).token.mentions, 0)
const history = new Database(folder + "/" + bot.id + ".market.sqlite", { readonly: true })
const count = () => history.query("SELECT captured_at_ms FROM market_baseline").all()
assert.deepEqual(count(), [])
console.log("before injected message: no events, rank or baseline")
await Bun.sleep(1100)
const sent = now()
db.ingest([{ update_id: 2, message: {
  chat, message_id: 2, date: sent, from: { id: 8, is_bot: false }, text: asset.ca,
} }], sent)
for (let i = 0; i < 25; i++) {
  await Bun.sleep(1000)
  await query(asset)
  const d = await get(desk)
  const s = await get(panel)
  if (s.token?.status !== "ranked" || !count().length) continue
  assert.equal(s.token.mentions, 1)
  assert.equal(d.events.length, 1)
  assert.equal(d.events[0].at, sent)
  assert.equal(d.events[0].chain, asset.chain)
  assert.equal(d.events[0].ca, asset.ca)
  assert.equal(d.board.boards.hot.length, 1)
  assert.equal(s.token.quote.price, d.quotes[asset.ca].price)
  assert.equal(history.query("SELECT 1 FROM market_baseline WHERE captured_at_ms < ?").get(sent * 1000), null)
  if (verifyTime) {
    const rows = await Promise.all([
      get(desk+"&detailChain=ethereum&detailCa="+asset.ca),
      get(panel+"&detail=1"),
      query(asset)
    ])
    for (const row of rows) {
      assert.equal(row.detail?.ethereumLaunch?.data?.primary?.atMs,1596220363000)
      assert.deepEqual(row.detail.ethereumLaunch.data.primary,rows[0].detail.ethereumLaunch.data.primary)
      assert.equal(row.detail.ethereumLaunch.data.ratioPct,null)
      assert.equal(row.detail.sale.data,null)
    }
    console.log("verified matching SHIB deployment on all 3 endpoints")
  }
  console.log("after injected message: 1 event, 1 rank, matching quote, baseline after message")
  process.exit(found.every(Boolean) ? 0 : 2)
}
throw Error("first signal or fresh baseline missing")
