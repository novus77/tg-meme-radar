// Public market page, disposable Chrome profile and local simulated Telegram records only.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { once } = require("node:events")
const { spawn, execFileSync } = require("node:child_process")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")
const { createHash } = require("node:crypto")
const net = require("node:net")
const os = require("node:os")
const data = require("./live14-bcM4rd/report.json")
const shib = data.cases.find((x) => x.name === "shib").ca
async function run() {
  assert(process.argv.includes("--public"))
  const site = process.argv[4] || "debot"
  const urls = {
    debot: "https://debot.ai/token/eth/" + shib,
    gmgn: "https://gmgn.ai/eth/token/" + shib,
    dex: "https://dexscreener.com/ethereum/0xcf6daab95c476106eca715d48de4b13287ffdeaa",
  }
  assert(Object.hasOwn(urls,site))
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "debot-alert-"))
  const out = fs.mkdtempSync(path.join(__dirname, "discussion-" + site + "-"))
  console.log(out)
  const server = net.createServer().listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = server.address().port
  const local = "http://127.0.0.1:" + port
  const zip = process.argv[3] || execFileSync("bun", ["../sidepanel/package.js", temp]).toString().trim()
  const hash = createHash("sha256").update(fs.readFileSync(zip)).digest("hex")
  const ext = temp + "/extension"
  execFileSync("unzip", ["-q", zip, "-d", ext])
  const src = fs.readFileSync(ext + "/client.js", "utf8")
  fs.writeFileSync(ext + "/client.js", src.replaceAll("http://127.0.0.1:3766", local))
  const ctx = await chromium.launchPersistentContext(temp + "/profile", {
    headless: true,
    colorScheme: "dark",
    executablePath: process.env.TEST_CHROME,
    viewport: { width: 1500, height: 950 },
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
  })
  const p = ctx.pages()[0]
  let child
  try {
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"))
    const id = new URL(worker.url()).host
    await new Promise((resolve) => server.close(resolve))
    child = spawn("bun", ["acceptance/discussion-feed.ts", String(port)], {
      env: { PATH: process.env.PATH, RADAR_WEB_TOAST: "1", RADAR_EXTENSION_ID: id },
      stdio: ["pipe", "pipe", "inherit"],
    })
    const times = {}
    await new Promise((resolve, reject) => {
      require("node:readline")
        .createInterface({ input: child.stdout })
        .on("line", (line) => {
          if (line === "READY") resolve()
          if (line.startsWith("EVENT ")) {
            const [, ca, t] = line.split(" ")
            times[ca] = Number(t)
          }
        })
      child.on("exit", () => reject(Error("service exited")))
    })
    const prefs = async (body) => {
      const response = await fetch(local + "/alerts/preferences", {
        headers: { Origin: local, "Content-Type": "application/json" },
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
      })
      assert(response.ok)
      return response.json()
    }
    const saved = await prefs()
    saved.prefs.enabled = true
    saved.prefs.max = 3
    saved.prefs.seconds = 0
    saved.prefs.sites = [site]
    const current = await prefs(saved)
    const url = urls[site]
    const response = await p.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 })
    console.log("page", response.status(), await p.title())
    assert(response.ok(), "Public page unavailable")
    await p.waitForTimeout(4600)
    await p.keyboard.press("Escape")
    await p.waitForTimeout(350)
    const frame = p.frames().find((f) => f.url() === "chrome-extension://" + id + "/web-frame.html")
    assert(frame, "frame missing")
    assert.equal(await frame.locator("article").count(), 0)
    const report = { hash, status: response.status(), page: await p.title(), before: p.url(), times: [] }
    for (const n of [31, 32, 33]) {
      child.stdin.write(n + "\n")
      const ca = "0x" + n.toString(16).padStart(40, "0")
      await frame.locator('article button[title="' + ca + '"]').waitFor({ timeout: 6000 })
      report.times.push(Date.now() - times[ca])
    }
    assert.equal(p.url(), report.before)
    const cards = frame.locator("article")
    assert.equal(await cards.count(), 3)
    report.cards = await cards.allInnerTexts()
    report.placements = await cards.evaluateAll(nodes => nodes.map(card => ({
      background: card.dataset.color, fallback: !!card.querySelector(".fallback:not([hidden])"),
      width: card.offsetWidth, height: card.offsetHeight,
    })))
    await p.screenshot({ path: out + "/" + site + ".png" })
    await cards.first().locator(".detail").click({ timeout: 3500 })
    await cards.first().locator("aside").waitFor({ timeout: 2500 })
    await cards.first().locator(".close").click({ timeout: 3500 })
    assert.equal(await cards.count(), 2)
    assert.equal(p.url(), report.before)
    current.prefs.enabled = false
    await prefs(current)
    await p.waitForTimeout(2400)
    assert(!p.frames().includes(frame), "still active after disable")
    fs.writeFileSync(out + "/report.json", JSON.stringify(report, null, 2))
    console.log("PASS", report.times, report.page, hash)
  } catch (e) {
    await p.screenshot({ path: out + "/failure.png" }).catch(() => {})
    throw e
  } finally {
    child?.kill()
    await ctx.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
