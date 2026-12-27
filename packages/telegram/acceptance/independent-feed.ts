// Child of independent-market.cjs. Never use the default storage or listener arguments.
import assert from "node:assert/strict"
import { appendFileSync, existsSync } from "node:fs"
import { serveFeed } from "../feed"
import { exampleDetail } from "../fixtures/token-data/examples"

const port = Number(Bun.argv[2])
const folder = Bun.argv[3]
assert(port > 1024 && port !== 3765 && port !== 3766 && folder)
assert.match(process.env.RADAR_EXTENSION_ID ?? "", /^[a-p]{32}$/)
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/") return new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
    if (new URL(req.url).pathname !== "/state") return new Response(null, { status: 404 })
    if (existsSync(folder + "/offline")) return new Response(null, { status: 503 })
    return Response.json({ statsVersion: 2, phase: "未连接", groups: [], signals: [] })
  },
})
const time = Date.now()
serveFeed(
  port,
  receiver.port!,
  folder,
  (items) => assert.equal(items.length, 0),
  () => null,
  (asset) => {
    appendFileSync(folder + "/calls", JSON.stringify(asset) + "\n")
    const index = { solana: 0, bsc: 1, ethereum: 2 }[asset.chain]
    return {
      state: "ready",
      quote: {
        chain: asset.chain,
        ok: true,
        matched: true,
        updated: time,
        quoteAtMs: time,
        market: "隔离报价",
        status: "已确认",
        marketState: "fresh",
        price: ["1.234", "2.345", "3.456"][index],
        cap: 2400 + index,
        change: 3.12,
        symbol: ["ISOL", "IBSC", "IETH"][index],
        pair: asset.chain === "solana" ? "B".repeat(44) : "0x" + String(index).repeat(40),
      },
      detail: exampleDetail(asset, index, time),
    }
  },
)
console.log("READY " + receiver.url.origin)
