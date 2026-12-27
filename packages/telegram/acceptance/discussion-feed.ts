// Offline integration fixture. Only stdin can add test messages.
import { join } from "node:path"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { createInterface } from "node:readline"
import { serveFeed } from "../feed"
import { openStore } from "../store"
import { options } from "../stats"

const port = Number(Bun.argv[2])
if (!(port > 1024 && port < 65536) || [3765, 3766].includes(port)) throw Error("Choose a test port")
const folder = mkdtempSync(join(tmpdir(), "discussion-"))
const db = openStore(join(folder, "670001.sqlite"))
const bot = { id: 670001, username: "fixture_bot", can_join_groups: true, can_read_all_group_messages: true }
const chat = { id: -73, type: "supergroup", title: "研究小组 · 隔离验收" }
const now = () => Math.floor(Date.now() / 1000)
db.ingest([{ update_id: 1, my_chat_member: { chat, new_chat_member: { status: "member" } } }], now() - 30)
db.toggle(chat.id, true, now() - 25)
function inject(i: number) {
  const at = Date.now()
  const ca = "0x" + i.toString(16).padStart(40, "0")
  db.ingest(
    [
      {
        update_id: i,
        message: { chat, from: { id: 10000 + i, is_bot: false }, message_id: i, date: now(), text: ca },
      },
    ],
    now(),
  )
  console.log("EVENT", ca, at)
}
inject(2)
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === "/state") {
      db.ingest([], now())
      return Response.json({ bot, phase: "接收中", statsVersion: 2, ...db.snapshot(), lastSync: Date.now() })
    }
    if (url.pathname === "/stats") return Response.json({ bot: bot.id, ...db.stats(options(url)!) })
    return new Response(null, { status: 404 })
  },
})
serveFeed(
  port,
  receiver.port!,
  folder,
  (items, time) => {
    for (const t of items) {
      if (t.identity) continue
      t.identity = { chain: "bsc", ok: true, status: "已确认" }
      t.quote = {
        chain: "bsc",
        matched: true,
        ok: true,
        status: "已确认",
        market: "隔离报价",
        marketState: "fresh",
        quoteAtMs: time,
        updated: time,
        symbol: "DEMO" + parseInt(t.ca.slice(-6), 16),
        cap: 123456,
        change: 2.9,
      }
    }
  },
  () => null,
)
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "stop") db.toggle(chat.id, false, now())
  if (/^\d+$/.test(line)) inject(Number(line))
})
console.log("READY")
