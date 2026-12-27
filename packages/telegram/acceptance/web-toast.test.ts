import { createToastApi } from "../web-toast-api"
import { test, expect } from "bun:test"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test.skipIf(!process.env.TEST_CHROME || !process.env.PLAYWRIGHT_CORE)(
  "packaged web alerts in isolated Chrome",
  async () => {
    expect(process.env.TEST_CHROME).toContain("Google Chrome for Testing")
    const dir = mkdtempSync(join(tmpdir(), "web-toast-"))
    const out = mkdtempSync(join(import.meta.dir, "web-toast-results-"))
    console.log(out)
    const key = crypto.randomUUID()
    let pulls = 0
    let offlineUntil = 0
    let api: ReturnType<typeof createToastApi> | undefined
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname
        if (path === "/" + key) {
          const input = (await req.json()) as {
            id?: string
            outageMs?: number
            events?: Parameters<ReturnType<typeof createToastApi>["publish"]>[0]
          }
          if (input.id) api = createToastApi(dir, new URL(req.url).origin, input.id)
          if (input.outageMs) offlineUntil = Date.now() + input.outageMs
          if (input.events) api?.publish(input.events)
          return Response.json(pulls)
        }
        if (path === "/sidepanel/status") return Response.json({ capabilities: { webToastV1: true }, connected: true })
        if (api && path.startsWith("/alerts/")) {
          if (path === "/alerts/pull" && req.method === "POST" && Date.now() < offlineUntil)
            return Response.json({ error: "isolated outage" }, { status: 503, headers: { "Retry-After": "10" } })
          const response = await api.route(req)
          if (!response.ok) console.error(path, req.method, req.headers.get("origin"), response.status)
          if (path === "/alerts/pull" && req.method === "POST" && response.ok) pulls++
          return response
        }
        return Response.json({ error: new URL(req.url).pathname }, { status: 404 })
      },
    })
    try {
      expect([3765, 3766]).not.toContain(server.port)
      const zip = process.env.RADAR_ACCEPTANCE_ZIP || buildCandidate(dir)
      const ext = join(dir, "isolated")
      expect(Bun.spawnSync(["unzip", "-q", zip, "-d", ext]).success).toBe(true)
      const changed: string[] = []
      for (const name of readdirSync(ext).filter((file) => /\.(js|json|html)$/.test(file))) {
        const file = Bun.file(join(ext, name))
        const source = await file.text()
        if (!/376[56]/.test(source)) continue
        changed.push(name)
        await Bun.write(file, source.replaceAll("3766", String(server.port)).replaceAll("3765", "1"))
      }
      expect(changed.length).toBeGreaterThan(0)
      await Bun.write(
        join(out, "candidate.json"),
        JSON.stringify(
          {
            sha256: new Bun.CryptoHasher("sha256").update(await Bun.file(zip).arrayBuffer()).digest("hex"),
            files: readdirSync(ext),
            manifest: await Bun.file(join(ext, "manifest.json")).json(),
            changed,
            port: server.port,
          },
          null,
          2,
        ),
      )
      const browser = Bun.spawn(["node", "acceptance/web-toast.cjs", ext, out, String(server.port), key], {
        stdout: "inherit",
        stderr: "inherit",
      })
      expect(await browser.exited).toBe(0)
    } finally {
      server.stop(true)
      rmSync(dir, { recursive: true, force: true })
    }
  },
  360_000,
)

function buildCandidate(dir: string) {
  const archive = Bun.spawnSync(["bun", "../sidepanel/package.js", dir])
  if (!archive.success) throw Error(archive.stderr.toString())
  return archive.stdout.toString().trim()
}
