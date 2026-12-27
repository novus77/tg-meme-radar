import { exampleDetail } from "./fixtures/token-data/examples"
// Run only for browser acceptance. Both HTTP listeners and all SQLite files are isolated.
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { serveFeed } from "./feed"
import { openStore } from "./store"
import { options } from "./stats"

const folder = mkdtempSync(tmpdir() + "/meme-workbench-")
const bot = {
  id: 10001,
  username: "local_fixture_bot",
  can_read_all_group_messages: true,
  can_join_groups: true,
}
const db = openStore(folder + "/" + bot.id + ".sqlite")
const now = Math.floor(Date.now() / 1000)
const groups = ["SOL 研究社", "链上观察室", "Alpha 社区", "BSC 社区", "Meme <茶馆>", "新币讨论组"].map(
  (title, i) => ({ id: -1 - i, type: "supergroup", title }),
)
const symbols = [
  "SUNCAT",
  "FROGGY",
  "PANDU",
  "AXO",
  "WOOF",
  "PEAR",
  "MISO",
  "LILI",
  "OLIVE",
  "BOO",
  "SEALO",
  "WAVE",
  "<别名>",
  "待验证",
]
const addresses = symbols.map((_, i) =>
  i % 3 === 0
    ? String.fromCharCode(65 + i).repeat(i >= 9 ? 42 : 43) + "B"
    : "0x" + (10 + i).toString(16).padStart(40, "0"),
)
const member = (id: number, age: number, token: number, user: number, group: number, is_bot = false) => ({
  update_id: id,
  message: {
    chat: groups[group],
    message_id: id,
    date: now - age,
    from: { id: user, is_bot },
    text: addresses[token],
  },
})
db.ingest(
  groups.map((chat, i) => ({
    update_id: i,
    my_chat_member: { chat, new_chat_member: { status: "member" } },
  })),
  now - 8000,
)
groups.slice(0, 5).forEach((g) => db.toggle(g.id, true, now - 8000))
for (let i = 7950; i >= 0; i -= 30) db.ingest([], now - i)
const batch = symbols.flatMap((_, i) =>
  Array.from({ length: Math.max(1, 16 - i) }, (_, j) =>
    member(100 + i * 100 + j, 3 + 7 * i + j * 28, i, 4000 + (j % 10), j % Math.max(1, 5 - (i % 5))),
  ),
)
db.ingest(
  [
    ...batch,
    ...addresses.slice(0, 6).map((_, i) => member(3000 + i, 1100, i, 5000 + i, 0)),
    member(4010, 1, 0, 3000, 0, true),
    member(4011, 2, 1, 4501, 1),
  ],
  now,
)

let connected = true
let delayHot = false
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  development: false,
  async fetch(req) {
    const url = new URL(req.url)
    const time = Math.floor(Date.now() / 1000)
    if (url.pathname === "/state") {
      db.ingest([], time)
      return Response.json(
        connected
          ? { statsVersion: 2, phase: "接收中", bot, ...db.snapshot(), lastSync: time * 1000 }
          : { statsVersion: 2, phase: "未连接", groups: [], signals: [] },
      )
    }
    if (url.pathname === "/stats" && connected) {
      // Reproduce the v2 receiver that rejects ETH and a slow response crossing a monitor change.
      if (url.searchParams.has("chain")) return new Response(null, { status: 400 })
      const data = { bot: bot.id, ...db.stats(options(url)!) }
      if (url.searchParams.get("window") === "5") await Bun.sleep(450)
      if (url.searchParams.get("window") === "15" && delayHot) {
        delayHot = false
        await Bun.sleep(180)
      }
      data.recent = data.recent.slice(0, 12)
      return Response.json(data)
    }
    if (url.pathname !== "/action" || req.method !== "POST" || req.headers.get("origin") !== url.origin)
      return new Response(null, { status: 403 })
    const item = await req.json()
    if (item.type === "connect") connected = true
    if (item.type === "disconnect") connected = false
    if (item.type === "check") db.role(item.id, "member")
    if (item.type === "toggle") {
      db.toggle(item.id, item.enabled)
      delayHot = true
    }
    return Response.json({})
  },
})
serveFeed(
  Number(process.env.RADAR_FIXTURE_PORT ?? 3781),
  receiver.port!,
  folder,
  (tickers, time) => {
    for (const ticker of tickers) {
      const i = addresses.indexOf(ticker.ca)
      if (i < 0 || i === 13) continue
      const chain = (["solana", "bsc", "ethereum"] as const)[i % 3]
      ticker.identity = { ok: true, chain, status: "已确认" }
      ticker.quote = {
        chain,
        ok: true,
        matched: true,
        updated: time,
        quoteAtMs: time,
        market: "验收报价",
        status: "已确认",
        marketState: "fresh",
        price: "0.0024",
        cap: 2400000 - i * 10230,
        change: i % 2 ? 3.12 : -1.25,
        symbol: symbols[i],
        ...([2, 5].includes(i)
          ? { pair: "0x" + "a".repeat(40), created: now * 1000 - (i === 2 ? 24386 : 9451) * 1000 }
          : {}),
        ...([6, 10, 12].includes(i)
          ? {
              price: undefined,
              cap: undefined,
              change: undefined,
              marketState: "unavailable" as const,
              market:
                i === 6 ? "流动性不足 · 暂停报价" : i === 12 ? "双源价格分歧 · 暂停报价" : "等待主池报价",
            }
          : {}),
      }
    }
  },
  (asset) => exampleDetail(asset, addresses.indexOf(asset.ca), now * 1000),
)
