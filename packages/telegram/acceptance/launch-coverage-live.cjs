// From packages/telegram: PLAYWRIGHT_CORE=... TEST_CHROME=... node acceptance/launch-coverage-live.cjs
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const net = require("node:net")
const crypto = require("node:crypto")
const { spawn, execFileSync } = require("node:child_process")
const { once } = require("node:events")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")

assert(process.argv.includes("--public"))
const out = fs.mkdtempSync(path.join(__dirname, "live14-"))
console.log(out)
const fixture = path.join(__dirname, "../fixtures/token-data/coverage")
const rows = fs
  .readFileSync(fixture + "/live.jsonl", "utf8")
  .trim()
  .split("\n")
  .map((x) => JSON.parse(x))
const pilot = require("../launch-adapters/dbc-replay.json")
const cases = []
function fresh(chain, protocol, fallback, name) {
  const chainId = chain === "solana" ? "CT_501" : "56"
  const url =
    "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/pulse/rank/list/ai"
  const file = out + "/" + chain + ".json"
  if (!fs.existsSync(file)) {
    const result = require("node:child_process").spawnSync("curl", [
      "-sS",
      "--max-time",
      "9",
      "-H",
      "Content-Type: application/json",
      "-d",
      JSON.stringify({ chainId, rankType: 10, limit: 100 }),
      url,
    ])
    fs.writeFileSync(file, result.stdout)
  }
  const data = fs.readFileSync(file, "utf8")
  const candidates = data.startsWith("{") ? JSON.parse(data).data || [] : []
  const row = candidates
    .filter(
      (x) =>
        x.protocol === protocol &&
        x.chainId === chainId &&
        (chain === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[a-fA-F0-9]{40}$/).test(
          x.contractAddress,
        ),
    )
    .sort((a, b) => Number(b.progress) - Number(a.progress))[0]
  cases.push({ chain, ca: row?.contractAddress || fallback, name, created: row?.createTime })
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
    const zip = path.resolve(__dirname, "../../../dist/Meme雷达-Chrome侧栏-V1.4.0.zip")
    assert.equal(
      crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex"),
      "f005cdb91346c3c87c060dd081b4125f4ec9c0660cfbcf6ded8d956ea609a2a1",
    )
    const ext = folder + "/ext"
    execFileSync("unzip", ["-q", zip, "-d", ext])
    const manifest = JSON.parse(fs.readFileSync(ext + "/manifest.json"))
    assert.equal(manifest.manifest_version, 3)
    assert.deepEqual(manifest.permissions, ["sidePanel", "storage"])
    assert.deepEqual(manifest.host_permissions, [
      "https://debot.ai/*",
      "https://gmgn.ai/*",
      "https://dexscreener.com/*",
      "http://127.0.0.1/*",
    ])
    console.log(
      new Date().toISOString(),
      base,
      manifest.version,
      fs.readdirSync(ext),
      crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex"),
    )
    for (const file of fs.readdirSync(ext).filter((name) => /\.(js|html)$/.test(name))) {
      const src = fs.readFileSync(path.join(ext, file), "utf8")
      fs.writeFileSync(path.join(ext, file), src.replaceAll("http://127.0.0.1:3766", base))
    }
    ctx = await chromium.launchPersistentContext(path.join(folder, "profile"), {
      executablePath: process.env.TEST_CHROME || chromium.executablePath(),
      headless: true,
      args: [
        "--disable-extensions-except=" + ext,
        "--load-extension=" + ext,
        "--proxy-server=http://127.0.0.1:1",
        "--proxy-bypass-list=127.0.0.1",
      ],
    })
    ctx.setDefaultTimeout(8000)
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"))
    const id = new URL(worker.url()).host
    const extension = "chrome-extension://" + id
    console.log(ctx.browser()?.version(), extension)
    await new Promise((resolve) => reserve.close(resolve))
    feed = spawn("bun", [path.join(__dirname, "launch-coverage-feed.ts"), String(port), folder, "--public"], {
      cwd: folder,
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
        HOME: folder,
        RADAR_MARKET_LOOKUP: "1",
        RADAR_EXTENSION_ID: id,
        RADAR_TOKEN_DETAILS: "1",
        RADAR_ETH_TIME: "1",
        RADAR_LAUNCH_PROGRESS_V1: "1",
        RADAR_LAUNCH_ADAPTERS: "pump,four,flap,meteora-dbc-v1",
        RADAR_LAUNCH_PILOT: "1",
      },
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
    if (process.env.RECHECK) {
      const prior = JSON.parse(fs.readFileSync(path.resolve(process.env.RECHECK, "report.json")))
      cases.push(...prior.cases.filter((x) => (process.env.ONLY || "flap,shib").split(",").includes(x.name)))
    } else {
      fresh("solana", 1001, rows[0].ca, "pump")
      fresh("bsc", 2002, rows[10].ca, "flap")
      cases.push({ chain: "ethereum", ca: "0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce", name: "shib" })
      fresh("bsc", 2001, rows[5].ca, "four")
      cases.push({ chain: "solana", ca: pilot[0].keys[0], name: "dbc" })
      cases.push({ chain: "solana", ca: rows[0].ca, name: "mayhem" })
      cases.push({ chain: "bsc", ca: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82", name: "cake" })
    }
    const status = await (await fetch(base + "/market/status")).json()
    assert(status.capabilities.launchProgressV1 && status.capabilities.ethereumLaunchV1)
    await side.setViewportSize({ width: 380, height: 1030 })
    await side.goto(extension + "/side.html")
    const report = { base, status, cases, errors, results: [] }
    fs.writeFileSync(out + "/report.json", JSON.stringify(report))
    const all = [desk, side]
    const records = [[], []]
    for (const [i, page] of all.entries())
      page.on("response", async (r) => {
        if (r.url() !== base + "/market/lookup" || r.request().method() !== "POST") return
        const data = await r.json().catch(() => null)
        if (!data) return
        const req = r.request().postDataJSON()
        if (data.chain !== req.chain || data.ca !== req.ca) errors.push([req, data.error || "identity"])
        records[i].push(data)
        fs.appendFileSync(out + "/responses.jsonl", JSON.stringify({ i, data }) + "\n")
      })
    for (const sample of cases) {
      if (process.env.ONLY && !process.env.ONLY.split(",").includes(sample.name)) continue
      const { chain, ca, name } = sample
      console.log("START", name, ca, sample.created)
      const start = Date.now()
      if (process.env.FOLLOW) {
        const tab = await ctx.newPage()
        const code = { solana: "sol", bsc: "bsc", ethereum: "eth" }[chain]
        await tab.route("https://debot.ai/**", (route) =>
          route.fulfill({ contentType: "text/html", body: "<html></html>" }),
        )
        await tab.bringToFront()
        await tab.goto("https://debot.ai/token/" + code + "/" + ca)
        await side.waitForRequest(
          (r) => r.url() === base + "/market/lookup" && r.method() === "POST" && r.postDataJSON().ca === ca,
        )
      } else {
        await side.click("#manual")
        await side.selectOption("#network", chain)
        await side.fill("#ca", ca)
        await side.click("#picker .primary")
      }
      const link = base + "/radar?chain=" + chain + "&window=15&token=" + ca
      await desk.goto(link)
      assert.equal(await side.getAttribute("#workbench", "href"), link)
      const current = () =>
        records.map((list) => list.filter((x) => x.ca === ca && x.chain === chain && x.asOfMs >= start))
      const project = (x) => [
        x.quote?.price,
        x.quote?.quoteAtMs,
        x.detail?.holders,
        x.detail?.trades,
        x.detail?.launchProgress,
        x.detail?.ethereumLaunch,
      ]
      let pair
      for (let i = 0; i < (process.env.RECHECK ? 76 : 32); i++) {
        await desk.waitForTimeout(750)
        const [a, b] = current()
        const one = a.at(-1),
          two = b.at(-1)
        if (!one?.detail || !two?.detail || JSON.stringify(project(one)) !== JSON.stringify(project(two)))
          continue
        const p = one.detail.launchProgress
        if (
          p?.state === "loading" ||
          one.detail.holders.state === "loading" ||
          one.detail.ethereumLaunch?.state === "loading"
        )
          continue
        pair = [one, two]
        if (name === "shib" && one.detail.ethereumLaunch?.data?.primary?.kind !== "deployed") continue
        if (
          process.env.RECHECK &&
          name === "flap" &&
          new Set(a.map((x) => x.detail?.launchProgress?.data?.snapshot?.height).filter(Boolean)).size < 3
        )
          continue
        if (one.quote?.price || Date.now() - start > 11000) break
      }
      await desk.waitForTimeout(350)
      const text = await Promise.all([desk.locator("#sheet").innerText(), side.locator("main").innerText()])
      const latest = current().map((a) => a.at(-1))
      const hit = pair?.[0] || latest[0]
      const p = hit?.detail?.launchProgress
      const result = { name, ms: Date.now() - start, matched: !!pair, pair, latest, text }
      report.results.push(result)
      fs.writeFileSync(out + "/report.json", JSON.stringify(report, null, 2))
      console.log(
        name,
        result.ms,
        !!pair,
        hit?.state,
        hit?.reason,
        hit?.quote?.price,
        p?.state,
        p?.data?.protocol,
        p?.data?.ratioPct,
        p?.reason,
        hit?.detail?.ethereumLaunch?.data?.primary?.kind,
      )
      for (const [i, page] of all.entries())
        await page.screenshot({ path: out + "/" + name + (i ? "-side" : "-desk") + ".png" })
    }
    const end = await (await fetch(base + "/desk/snapshot")).json()
    assert.equal(end.bot, null)
    assert.deepEqual(end.events, [])
    assert.deepEqual(end.quotes, {})
    assert.deepEqual(errors, [])
    console.log("clean", report.results.length)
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
