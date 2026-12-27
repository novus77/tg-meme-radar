const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")

async function verify() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.TEST_CHROME,
    headless: true,
    timezoneId: "Asia/Shanghai",
    args: [
      "--disable-extensions-except=" + __dirname,
      "--load-extension=" + __dirname,
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>",
    ],
  })
  try {
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 7000 }))
    const p = ctx.pages()[0]
    p.setDefaultTimeout(5000)
    const errors = []
    p.on("pageerror", (e) => errors.push(e.message))
    const asset = { chain: "ethereum", ca: "0x" + "a".repeat(40) }
    const bsc = { ...asset, chain: "bsc" }
    const empty = { data: null, state: "missing" }
    const now = Date.now()
    const detail = {
      ...bsc,
      sale: empty,
      launch: empty,
      holders: empty,
      trades: { m5: empty, h1: empty },
      launchProgress: {
        state: "ready",
        source: "four",
        fetchedAtMs: now,
        data: {
          assetKey: "bsc:" + asset.ca,
          protocol: "Four.meme",
          version: "v2",
          instance: asset.ca,
          phase: "active",
          basis: "sold",
          numeratorRaw: "6",
          denominatorRaw: "10",
          unit: { id: asset.ca, symbol: "枚", decimals: 0 },
          ratioPct: "60.00",
          verification: "verified",
          snapshot: { height: 123, observedAtMs: now, finality: "pending" },
          revision: 1,
          secondary: {
            basis: "migration",
            numeratorRaw: "8",
            denominatorRaw: "20",
            unit: { id: "native", symbol: "BNB", decimals: 0 },
            ratioPct: "40.00",
            verification: "verified",
          },
        },
      },
    }
    const posts = []
    let mode = "disconnected"
    await ctx.route("**/*", async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.protocol === "chrome-extension:") return route.continue()
      if (url.origin !== "http://127.0.0.1:3766") return route.abort()
      const reply = (json, status = 200) => route.fulfill({ json, status })
      const base = {
        version: 1,
        phase: "接收中",
        connected: mode !== "disconnected",
        session: "fixture",
        asOf: 1234,
      }
      if (url.pathname === "/market/status")
        return mode === "old"
          ? reply({}, 404)
          : reply({ version: 1, enabled: true, tokenDetail: mode === "progress" })
      if (url.pathname === "/market/lookup") {
        if (mode === "progress" && req.postDataJSON().chain === "bsc")
          return reply({
            ...bsc,
            version: 1,
            state: "partial",
            reason: "no_pool",
            detail,
            asOfMs: Date.now(),
          })
        posts.push([req.headers().origin, req.method(), req.headers()["content-type"], req.postDataJSON()])
        return reply({
          ...asset,
          version: 1,
          ...(mode === "gap"
            ? {
                state: "partial",
                reason: "upstream",
                quote: { chain: asset.chain, market: "双源价格分歧 · 暂停报价", quoteAtMs: null },
              }
            : { state: "ready", quote: { chain: asset.chain, price: 2, quoteAtMs: 1234000 } }),
          detail: null,
          asOfMs: 1234000,
        })
      }
      if (mode === "offline") return reply({ error: "接收中断" }, 503)
      if (url.pathname === "/sidepanel/status") return reply({ ...base, capabilities: { panelV2: true } })
      const mentions = mode === "first" ? 1 : 0
      return reply({
        ...base,
        groupCount: 1,
        coverage: mode === "online" ? "gap" : "complete",
        windowComplete: mode !== "gap",
        token: {
          ...asset,
          status: mentions ? "ranked" : "no_mentions",
          mentions,
          groups: mentions,
          accounts: mentions,
          origins: mentions ? [{ name: "隔离样本群", mentions }] : [],
          quote: { price: 9 },
        },
      })
    })
    await p.goto("chrome-extension://" + new URL(worker.url()).host + "/side.html")
    await p.click("#manual")
    await p.selectOption("#network", asset.chain)
    await p.fill("#ca", asset.ca)
    await p.click("#picker .primary")
    const shown = (text) => p.locator("main").filter({ hasText: text }).waitFor()
    await shown("机器人未连接")
    await shown("$2")
    assert.deepEqual(posts[0], [
      "chrome-extension://" + new URL(worker.url()).host,
      "POST",
      "application/json",
      asset,
    ])
    await shown("公开 CA")
    const counts = async () => (await p.locator(".chatScore .grid b").allTextContents()).slice(0, 3)
    assert.deepEqual(await counts(), ["—", "—", "—"])
    mode = "gap"
    await p.click("#refresh")
    await shown("仅统计已收到的信号")
    await shown("双源价格分歧")
    assert.deepEqual(await counts(), ["—", "—", "—"])
    assert.equal(await p.innerText(".market .bar small"), "双源价格分歧 · 暂停报价")
    mode = "online"
    await p.click("#refresh")
    await shown("近 15 分钟暂无群聊提及")
    assert.deepEqual(await counts(), ["0", "0", "0"])
    mode = "first"
    await shown("隔离样本群")
    assert.deepEqual(await counts(), ["1", "1", "1"])
    mode = "offline"
    await p.click("#refresh")
    await shown("接收中断")
    await shown("$2")
    assert.doesNotMatch(await p.innerText("main"), /隔离样本群/)
    assert.deepEqual(await counts(), ["—", "—", "—"])
    await p.click("#lock")
    await p.waitForSelector('#lock[aria-pressed="true"]')
    await p.click('[data-view="boards"]')
    await p.waitForSelector("#retry")
    const before = posts.length
    await p.waitForTimeout(2300)
    assert.equal(posts.length, before)
    await p.click('[data-view="token"]')
    await shown("$2")
    assert(posts.length > before)
    mode = "old"
    await p.click("#refresh")
    await shown("请升级")
    await shown("$9")
    mode = "progress"
    p.on("dialog", (dialog) => dialog.accept())
    const pick = async (chain) => {
      await p.click("#manual")
      await p.selectOption("#network", chain)
      await p.fill("#ca", asset.ca)
      await p.click("#picker .primary")
    }
    await pick("bsc")
    await shown("60.00%")
    await p.click("#h1")
    await p.click("#tokenWindows [data-time='5']")
    await shown("40.00%")
    for (const width of [320, 380, 480]) {
      await p.setViewportSize({ width, height: 760 })
      for (const theme of ["light", "dark"]) {
        if ((await p.getAttribute("html", "data-theme")) !== theme) await p.click("#theme")
        assert(await p.locator(".coverage").evaluate((el) => el.scrollWidth <= el.clientWidth))
        for (const [id, text] of [
          ["ethRate", "已售量"],
          ["secondaryRate", "迁移目标"],
          ["ethSource", bsc.ca],
        ]) {
          await p.click("#" + id)
          const popup = p.locator(".ethIssue dialog[open]")
          await popup.filter({ hasText: text }).waitFor()
          assert(await popup.evaluate((el) => el.scrollWidth <= el.clientWidth))
          await popup.locator("form button").click()
          await popup.waitFor({ state: "hidden" })
        }
      }
    }
    await pick("ethereum")
    await shown("$2")
    assert.equal(await p.locator(".coverage, .ethIssue dialog[open]").count(), 0)
    console.log("PASS dual goals, evidence, 320/380/480 light/dark, same address chain switch")
    assert.deepEqual(errors, [])
    console.log(
      "PASS isolated MV3 JSON POST, disconnected, coverage, live first mention fixture, 503, legacy",
    )
  } finally {
    await ctx.close()
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
