module.exports = async ({ p, url, assert, act, ac, click, shown, esc, find }) => {
  const open = (name) => p.locator(".hot .row.clickable").filter({ hasText: name }).click()
  const sheet = find("#sheet")
  const hour = ac("tradePeriod", "h1")
  const poll = () => p.waitForResponse((r) => r.url().includes("detailCa="))
  await p.goto(url + "/radar?window=15")
  const first = poll()
  await open("SUNCAT")
  const query = new URL((await first).url()).searchParams
  assert.equal(query.get("detailChain"), "solana")
  assert.equal(query.get("window"), "15")
  assert.equal(query.get("chain"), "all")
  await sheet
    .getByText(/Pump.fun/)
    .first()
    .waitFor()
  await find(hour).press("Enter")
  await shown(hour + ".on")
  await poll()
  await shown(hour + ".on:focus")
  assert.match(await find(".score").innerText(), /15 分钟/)
  // Force a second page even when the synthetic store has fewer than 31 mentions.
  await p.route("**/focus/token?*", async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    await route.fulfill({ response, json: { ...json, total: 31 } })
  })
  await act("origins")
  await act("tokenHistory")
  await shown("#pop [data-a=origins]")
  const next = p.locator("#pop [data-page='1'] button")
  await next.click()
  await shown("#pop [data-page='0']")
  const top = () => sheet.evaluate((el) => el.scrollTop)
  const y = await top()
  assert(y > 0)
  await poll()
  await shown("#pop [data-page='0']")
  await click("#pop [data-a=origins]")
  await esc()
  assert.equal(await top(), y)
  await shown(hour + ".on")
  await esc()
  await open("FROGGY")
  assert.doesNotMatch(await sheet.innerText(), /Pump.fun/)
  await sheet.getByText(/Flap/).first().waitFor()
  await shown(ac("tradePeriod", "m5") + ".on")
  await find(ac("dataSources")).press("Enter")
  await shown("#pop[open]")
  assert.match(await find("#pop").innerText(), /本机读取/)
  await esc()
  await shown(ac("dataSources") + ":focus")
  await esc()
  console.log("PASS details keep selection and scroll")

  for (const theme of ["light", "dark"]) {
    await p.setViewportSize({ width: 1280, height: 900 })
    await act("appearance", theme)
    await open("SUNCAT")
    await shown(".tradeTable")
    assert.match(await sheet.innerText(), /68\.40%/)
    for (const width of [1560, 1280, 1020, 940, 820, 390, 360]) {
      await p.setViewportSize({ width, height: 844 })
      await click(hour)
      assert.match(await find(".tradeSummary").innerText(), /−\$3,265/)
      await click(ac("tradePeriod", "m5"))
      assert.match(await find(".tradeSummary").innerText(), /\+\$8,978/)
      assert(
        await sheet.evaluate((el) =>
          [el, ...el.querySelectorAll(".saleGrid,.tradeTable,.tradeSummary,.launchLine")].every(
            (node) => node.scrollWidth <= node.clientWidth + 1,
          ),
        ),
        theme + width,
      )
    }
    await esc()
  }
  // Hold A until after B is visible, then deliver the actual old snapshot.
  await p.setViewportSize({ width: 1280, height: 900 })
  const gate = Promise.withResolvers()
  const slow = "**/desk/snapshot?*detailCa=" + query.get("detailCa")
  await p.route(
    slow,
    async (route) => {
      const response = await route.fetch()
      await gate.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const late = p.waitForResponse(slow)
  await open("SUNCAT")
  await sheet.getByText("市场数据加载中…").waitFor()
  await esc()
  await open("FROGGY")
  await sheet.getByText(/Flap/).first().waitFor()
  gate.resolve()
  await (await late).finished()
  await poll()
  assert.match(await sheet.innerText(), /Flap/)
  assert.doesNotMatch(await sheet.innerText(), /Pump.fun/)
  await esc()

  const touch = await p
    .context()
    .browser()
    .newPage({ hasTouch: true, viewport: { width: 360, height: 800 } })
  touch.setDefaultTimeout(5500)
  await touch.goto(url + "/radar?window=15&chain=bsc&token=0x" + "e".padStart(40, "0"))
  await touch.locator(hour).tap()
  await touch.locator(hour + ".on").waitFor()
  assert.match(await touch.locator(".issue").innerText(), /Four.meme/)
  await touch.locator(ac("dataSources")).first().tap()
  await touch.locator("#pop[open]").waitFor()
  await touch.close()

  const pending = "0x" + "17".padStart(40, "0")
  const requests = []
  p.on("request", (r) => {
    if (r.url().includes("detailCa=")) requests.push(new URL(r.url()).searchParams.get("detailCa"))
  })
  await p.goto(url + "/radar?chain=bsc&token=" + pending)
  await shown(".tokenTitle")
  await p.waitForResponse((r) => r.url().includes("/desk/snapshot?"))
  assert(!requests.includes(pending))
  assert.equal(await p.locator(".tradeTable").count(), 0)
  const ca = "0x" + "c".padStart(40, "0")
  const deep = () => p.goto(url + "/radar?chain=ethereum&window=15&token=" + ca)
  let mode = "partial"
  await p.route("**/desk/snapshot?*", async (route) => {
    const params = new URL(route.request().url()).searchParams
    if (!params.has("detailCa")) return route.continue()
    if (mode === "strictLegacy") return route.fulfill({ status: 400, json: { error: "筛选参数无效" } })
    if (mode === "offline") return route.fulfill({ status: 503, json: { error: "同步中断" } })
    const response = await route.fetch()
    const json = await response.json()
    const d = json.detail
    if (!d) return route.fulfill({ response })
    json.quotes[ca].reason = "price_conflict"
    d.holders.data = 0
    d.sale = { ...d.sale, state: "limited", data: null }
    d.launch.state = "partial"
    d.launch.reason = "time_conflict"
    const reading = d.trades.m5
    reading.source = "dex"
    reading.state = "partial"
    Object.assign(reading.data, {
      scope: "pool",
      pair: "0x" + "a".repeat(40),
      buyUsd: null,
      sellUsd: null,
      netBuyUsd: null,
    })
    if (mode === "new") {
      d.holders.state = "stale"
      d.holders.fetchedAtMs = Date.now() - 120000
      reading.data.pair = "0x" + "b".repeat(40)
      reading.data.buys = 0
      reading.data.sells = null
      reading.data.buySharePct = null
    }
    if (mode === "legacy") delete json.detail
    if (mode === "wrong") d.chain = "bsc"
    await route.fulfill({ response, json })
  })
  await deep()
  await shown(".saleGrid")
  assert.match(await sheet.innerText(), /暂停报价/)
  assert.match(await sheet.innerText(), /来源差异/)
  assert.match(await sheet.innerText(), /来源限流/)
  assert.equal(await find(".saleGrid > div:last-child b").innerText(), "0")
  assert.match(await find("#tradeBody").innerText(), /0xaaa…aaaa/)
  assert.match(await find(".tradeSummary").innerText(), /净买入额 —/)
  mode = "new"
  await sheet.getByText(/0xbbb…bbbb/).waitFor()
  assert.doesNotMatch(await sheet.innerText(), /0xaaa/)
  assert.match(await sheet.innerText(), /已过期/)
  assert.equal(await find(".tradeTable tbody td").innerText(), "0")
  assert.equal(await find(".tradeTable tbody tr:last-child td").innerText(), "—")
  mode = "offline"
  await shown("#sheet .syncFailure")
  mode = "legacy"
  await sheet.getByText("暂无可用详情").waitFor()
  await shown(".score")
  mode = "wrong"
  await deep()
  await sheet.getByText("暂无可用详情").waitFor()
  assert.equal(await p.locator(".tradeTable").count(), 0)
  mode = "strictLegacy"
  await deep()
  await sheet.getByText("暂无可用详情").waitFor()
  await shown(".score")
  assert.equal(await p.locator("#sheet .syncFailure").count(), 0)
  console.log(
    "PASS detail themes, widths, zero, partial, stale, conflict, limit, paused quote, pool replacement, offline, legacy and chain mismatch",
  )
}
