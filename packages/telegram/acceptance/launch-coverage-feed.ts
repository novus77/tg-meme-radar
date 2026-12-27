// Child of launch-coverage-live.cjs. Never use the default storage or listener arguments.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { serveFeed } from "../feed"
assert(Bun.argv.includes("--public"))

const port = Number(Bun.argv[2])
const folder = Bun.argv[3]
assert(port > 1024 && port !== 3765 && port !== 3766 && folder)
assert.match(process.env.RADAR_EXTENSION_ID ?? "", /^[a-p]{32}$/)
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/")
      return new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
    if (new URL(req.url).pathname !== "/state") return new Response(null, { status: 404 })
    if (existsSync(folder + "/offline")) return new Response(null, { status: 503 })
    return Response.json({ statsVersion: 2, phase: "未连接", groups: [], signals: [] })
  },
})
serveFeed(port, receiver.port!, folder)
console.log("READY " + receiver.url.origin)
