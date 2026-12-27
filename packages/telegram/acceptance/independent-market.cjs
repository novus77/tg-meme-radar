// From packages/telegram: PLAYWRIGHT_CORE=... TEST_CHROME=... node acceptance/independent-market.cjs
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const net = require("node:net")
const crypto = require("node:crypto")
const { spawn, execFileSync } = require("node:child_process")
const { once } = require("node:events")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")

const evm = "0x" + "ab".repeat(20)
const cases = [
  { chain: "ethereum", ca: evm, price: "3.456", holders: 6241, buys: [41, 416] },
  { chain: "bsc", ca: evm, price: "2.345", holders: 1286, buys: [84, 402] },
  { chain: "solana", ca: "A".repeat(43) + "B", price: "1.234", holders: 934, buys: [126, 824] },
]

async function origins(page, base, extension, other, folder) {
  const url = base + "/market/lookup"
  const body = JSON.stringify({ chain: "ethereum", ca: evm })
  const status = await fetch(base + "/market/status")
  assert.equal(status.status, 200, "GET /market/status")
  assert.deepEqual(await status.json(), { version: 1, enabled: true, tokenDetail: true })
  for (const origin of [extension, other, "chrome-extension://" + "b".repeat(32)]) {
    const pre = await fetch(url, {
      method: "OPTIONS",
      headers: { origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    })
    if (origin === extension) {
      assert(pre.ok)
      assert.equal(pre.headers.get("access-control-allow-origin"), extension)
      continue
    }
    assert.equal(pre.status, 403)
    const denied = await fetch(url, { method: "POST", headers: { origin, "Content-Type": "application/json" }, body })
    assert.equal(denied.status, 403)
  }
  await page.goto(other)
  const blocked = await page.evaluate(async ({ url, body }) =>
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body })
      .then(() => false, () => true), { url, body })
  assert(blocked)
  assert(!fs.existsSync(folder + "/calls"), "rejected request reached lookup")
  console.log("PASS status, extension preflight, foreign webpage and untrusted extension denied, zero lookups")
}

async function view(page, base, origin, sample, open) {
  const response = page.waitForResponse((r) => r.url() === base + "/market/lookup" &&
    r.request().method() === "POST" && r.request().postDataJSON().chain === sample.chain)
  const [res] = await Promise.all([response, open()])
  assert.equal(res.status(), 200)
  assert.equal(await res.request().headerValue("origin"), origin)
  assert.deepEqual(res.request().postDataJSON(), { chain: sample.chain, ca: sample.ca })
  assert.equal(res.headers()["cache-control"], "no-store")
  const data = await res.json()
  assert.equal(data.version, 1)
  assert.equal(data.state, "ready")
  assert.equal(data.ca, sample.ca)
  assert.equal(data.chain, sample.chain)
  assert.equal(data.quote.chain, sample.chain)
  assert.equal(data.quote.price, sample.price)
  assert.equal(data.detail.ca, sample.ca)
  assert.equal(data.detail.chain, sample.chain)
  assert.equal(data.detail.holders.data, sample.holders)
  assert(data.quote.quoteAtMs > 0)
  assert.equal(data.detail.holders.fetchedAtMs, data.quote.quoteAtMs)
  const root = page.locator(origin === base ? "#sheet" : "main")
  await root.getByText("$" + sample.price, { exact: true }).first().waitFor()
  await root.getByText(sample.holders.toLocaleString("en-US"), { exact: true }).first().waitFor()
  await root.getByText("$" + data.quote.cap.toLocaleString("en-US"), { exact: true }).first().waitFor()
  const rows = root.locator("table:visible tbody tr").filter({ hasText: /买入|卖出/ })
  await rows.getByText(String(sample.buys[0]), { exact: true }).first().waitFor()
  const m5 = await rows.locator("td:not(:first-child)").allInnerTexts()
  assert.equal(m5.length, 4)
  await root.locator(origin === base ? '[data-a="tradePeriod"][data-id="h1"]' : "#h1").click()
  await rows.getByText(String(sample.buys[1]), { exact: true }).first().waitFor()
  const h1 = await rows.locator("td:not(:first-child)").allInnerTexts()
  assert.equal(h1.length, 4)
  assert([...m5, ...h1].every((value) => /[0-9]/.test(value)))
  const notice = sample.chain === "solana" ? /接收(服务)?中断|同步中断/ : /机器人未连接/
  await root.filter({ hasText: notice }).waitFor().catch(async (error) => {
    console.error((await root.innerText()).slice(0, 160))
    throw error
  })
  const text = await root.innerText()
  for (const label of ["有效提及", "参与账号", "覆盖群聊"]) {
    assert.match(text, new RegExp(label + "\\s*—"))
  }
  assert.doesNotMatch(text, /暂无群聊提及|有效提及\s*0\b|\b0 次有效提及/)
  return { quote: data.quote, detail: data.detail, m5, h1 }
}

async function verify() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "radar-independent-"))
  const reserve = net.createServer()
  const errors = []
  let ctx
  let feed
  try {
    reserve.listen(0, "127.0.0.1")
    await once(reserve, "listening")
    const port = reserve.address().port
    assert(port > 1024 && ![3765, 3766].includes(port))
    const base = "http://127.0.0.1:" + port
    const zip = execFileSync("bun", ["../sidepanel/package.js", folder], { cwd: path.resolve(__dirname, "..") }).toString().trim()
    const ext = zip.slice(0, -4)
    const manifest = JSON.parse(fs.readFileSync(ext + "/manifest.json"))
    assert.equal(manifest.manifest_version, 3)
    assert.deepEqual(manifest.permissions, ["sidePanel", "storage"])
    assert.deepEqual(manifest.host_permissions, ["https://debot.ai/*", "https://gmgn.ai/*", "https://dexscreener.com/*", "http://127.0.0.1/*"])
    console.log(new Date().toISOString(), base, manifest.version, fs.readdirSync(ext), crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex"))
    for (const file of fs.readdirSync(ext).filter((name) => /\.(js|html)$/.test(name))) {
      const src = fs.readFileSync(path.join(ext, file), "utf8")
      fs.writeFileSync(path.join(ext, file), src.replaceAll("http://127.0.0.1:3766", base))
    }
    ctx = await chromium.launchPersistentContext(path.join(folder, "profile"), {
      executablePath: process.env.TEST_CHROME || chromium.executablePath(),
      headless: true,
      args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext,
        "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=127.0.0.1"],
    })
    ctx.setDefaultTimeout(8000)
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker")
    const id = new URL(worker.url()).host
    const extension = "chrome-extension://" + id
    console.log(ctx.browser()?.version(), extension)
    await new Promise((resolve) => reserve.close(resolve))
    feed = spawn("bun", [path.join(__dirname, "independent-feed.ts"), String(port), folder], {
      cwd: folder, stdio: ["ignore", "pipe", "inherit"],
      env: { PATH: process.env.PATH, HOME: folder, RADAR_MARKET_LOOKUP: "1", RADAR_EXTENSION_ID: id, RADAR_TOKEN_DETAILS: "1" },
    })
    const lines = require("node:readline").createInterface({ input: feed.stdout })
    const other = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("feed startup timeout")), 8000)
      lines.on("line", (line) => {
        if (!line.startsWith("READY ")) return
        clearTimeout(timer)
        resolve(line.slice(6))
      })
      lines.on("close", () => {
        clearTimeout(timer)
        reject(Error("feed exited"))
      })
    })
    assert.match(other, /^http:\/\/127\.0\.0\.1:\d+$/)
    await ctx.route("**/*", (r) => {
      const url = new URL(r.request().url())
      if ([base, other].includes(url.origin) || url.protocol === "chrome-extension:") return r.continue()
      return r.abort()
    })
    const side = ctx.pages()[0]
    const desk = await ctx.newPage()
    for (const page of [side, desk]) page.on("pageerror", (e) => errors.push(e.message))
    await desk.goto(base + "/radar")
    await origins(side, base, extension, other, folder)
    await side.setViewportSize({ width: 380, height: 950 })
    const before = await (await fetch(base + "/desk/snapshot")).json()
    assert.equal(before.bot, null)
    assert.equal(before.board, null)
    assert.equal(before.focus, null)
    assert.deepEqual(before.events, [])
    assert.deepEqual(before.quotes, {})
    await side.goto(extension + "/side.html")
    for (const sample of cases) {
      const offline = sample.chain === "solana"
      if (offline) {
        for (let i = 0; i < 20; i++) {
          await desk.reload()
          await desk.locator("#sheet").getByText("$2.345", { exact: true }).first().waitFor()
        }
        assert.deepEqual(await (await fetch(base + "/desk/snapshot")).json(), before)
        console.log("PASS 20 deep-link reloads, unchanged empty snapshot")
        fs.writeFileSync(folder + "/offline", "1")
      }
      const expected = offline ? 503 : 200
      const deadline = Date.now() + 5000
      while (true) {
        const status = await fetch(base + "/sidepanel/status")
        assert.equal((await status.json()).connected, false)
        if (status.status === expected) break
        assert(Date.now() < deadline, "receiver did not switch to " + expected)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await side.click("#manual")
      await side.selectOption("#network", sample.chain)
      await side.fill("#ca", sample.ca)
      const status = side.waitForResponse(base + "/sidepanel/status")
      const a = await view(side, base, extension, sample, () => side.click("#picker .primary"))
      assert.equal((await status).status(), expected)
      const link = await side.getAttribute("#workbench", "href")
      assert.equal(link, base + "/radar?chain=" + sample.chain + "&window=15&token=" + sample.ca)
      const b = await view(desk, base, base, sample, () => desk.goto(link))
      assert.deepEqual(a, b)
      console.log("PASS", offline ? "503" : "no Bot", sample.chain, sample.ca.slice(0, 6), a.quote.quoteAtMs, sample.price, sample.holders, sample.buys)
    }
    const times = await desk.evaluate(async (ca) => {
      const times = []
      for (let i = 0; i < 30; i++) {
        const start = performance.now()
        const response = await fetch("/market/lookup", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chain: "solana", ca }),
        })
        if (!response.ok || (await response.json()).ca !== ca) throw Error("fixture replay failed")
        times.push(performance.now() - start)
      }
      return times.sort((a, b) => a - b)
    }, cases[2].ca)
    console.log("30 isolated HTTP reads, fixture P95 ms", times[28])
    assert(times[28] <= 200)
    await desk.close()
    // Only the tab URL comes from Debot. No external page or provider is contacted.
    const tab = await ctx.newPage()
    await tab.route("https://debot.ai/**", (route) => route.fulfill({ contentType: "text/html", body: "<html></html>" }))
    await tab.bringToFront()
    await tab.goto("https://debot.ai/token/eth/" + evm + "?ref=private-test")
    await side.getByText("$3.456", { exact: true }).first().waitFor()
    await side.click("#lock")
    await side.locator('#lock[aria-pressed="true"]').waitFor()
    await tab.bringToFront()
    await tab.goto("https://debot.ai/token/bsc/" + evm)
    const locked = await side.waitForRequest((r) => r.url() === base + "/market/lookup")
    assert.deepEqual(locked.postDataJSON(), { chain: "ethereum", ca: evm })
    await side.click("#lock")
    await side.getByText("$2.345", { exact: true }).first().waitFor()
    await tab.bringToFront()
    await tab.goto("https://debot.ai/token/sol/" + cases[2].ca)
    await side.getByText("$1.234", { exact: true }).first().waitFor()
    const stored = JSON.stringify(await side.evaluate(() => chrome.storage.local.get(null)))
    assert(cases.every((sample) => !stored.includes(sample.ca)))
    assert(!fs.readFileSync(folder + "/calls", "utf8").includes("private-test"))
    console.log("PASS Debot ETH → locked → BSC → SOL")
    assert.deepEqual(errors, [])
    assert(!fs.readdirSync(folder).some((name) => name.includes(".sqlite")))
  } finally {
    if (reserve.listening) reserve.close()
    if (feed && feed.exitCode === null && feed.kill()) await once(feed, "exit")
    await ctx?.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
