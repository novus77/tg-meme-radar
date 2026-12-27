// PLAYWRIGHT_CORE=/path/to/playwright-core node acceptance/launch-coverage-ui.cjs
// No HTTP server. Synthetic snapshots, isolated browser.
const fs = require("node:fs")
const path = require("node:path")
const { createHash } = require("node:crypto")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")
const now = Date.parse("2026-12-16T06:36:20Z")
const ca = "0x" + "a".repeat(40)
const pair = "0x" + "b".repeat(40)
const reading = (data, source = "binance", state = "ready", reason = null) => ({
  data,
  source,
  state,
  reason,
  fetchedAtMs: now,
  sourceAtMs: now,
})
const trade = reading({
  scope: "token",
  pair: null,
  buys: 15,
  sells: 5,
  buyUsd: "400",
  sellUsd: "100",
  totalUsd: "500",
  netBuyUsd: "300",
  buySharePct: 75,
})
const base = {
  chain: "ethereum",
  ca,
  sale: reading(null, null, "unsupported"),
  launch: reading(null, null, "missing"),
  holders: reading(432),
  trades: { m5: trade, h1: trade },
}
const legacy = {
  ...base,
  chain: "bsc",
  sale: reading(
    {
      platform: "Four.meme",
      stage: "active",
      progressBasis: "migration",
      progressPct: 68.4,
      estimate: false,
      currency: null,
      reserve: null,
      target: null,
    },
    "four",
  ),
}
const token = { id: ca, symbol: "TEST", decimals: 6 }
const sold = {
  basis: "sold",
  numeratorRaw: "6000000000000",
  denominatorRaw: "10000000000000",
  upperRaw: null,
  unit: token,
  ratioPct: "60.00",
  verification: "verified",
}
const funds = {
  basis: "migration",
  numeratorRaw: "8000000000000000000",
  denominatorRaw: "20000000000000000000",
  upperRaw: null,
  unit: { id: "native:bsc", symbol: "BNB", decimals: 18 },
  ratioPct: "40.00",
  verification: "verified",
}
const auction = {
  ...funds,
  basis: "minimumRaise",
  numeratorRaw: "24000000000000000000",
  upperRaw: "40000000000000000000",
  unit: { id: "native:ethereum", symbol: "ETH", decimals: 18 },
  ratioPct: "120.00",
}
const mint = "A".repeat(43) + "B"
const pump = {
  protocol: "Pump.fun",
  unit: { id: mint, symbol: "TEST", decimals: 9 },
  numeratorRaw: "5000000000000000",
  denominatorRaw: "8000000000000000",
  ratioPct: "62.50",
}
const flap = {
  protocol: "Flap",
  basis: "protocolRatio",
  numeratorRaw: "8124",
  denominatorRaw: "10000",
  unit: { id: "fixed", symbol: "ratio", decimals: 4 },
  ratioPct: "81.24",
}
const empty = { basis: null, numeratorRaw: null, denominatorRaw: null, unit: null, ratioPct: null }
const snap = {
  height: 77892153,
  hash: "0x" + "c".repeat(64),
  tx: "0x" + "d".repeat(64),
  observedAtMs: now - 3000,
  finality: "finalized",
}
function fixture(p, reason = null, state = "ready") {
  const protocol = p.protocol ?? "Four.meme"
  const source = { "Pump.fun": "pump", "Four.meme": "four", Flap: "flap", Doppler: "doppler" }[protocol]
  const chain = source === "pump" ? "solana" : source === "doppler" ? "ethereum" : "bsc"
  const address = chain === "solana" ? mint : ca
  const snapshot =
    chain === "solana"
      ? { height: 389507612, tx: "4".repeat(88), observedAtMs: now - 3000, finality: "finalized" }
      : snap
  const data = {
    ...sold,
    assetKey: chain + ":" + address,
    protocol,
    version: "v2.7",
    instance: address,
    phase: "active",
    snapshot,
    expiresAtMs: now + 42000,
    revision: 7,
    ...p,
  }
  return {
    ...(source === "four" ? legacy : base),
    chain,
    ca: address,
    launchProgress: { ...reading(data, source, state, reason), sourceAtMs: data.snapshot?.observedAtMs ?? null },
  }
}
const cases = [
  [
    "dual",
    fixture({ secondary: funds }),
    /Four\.meme.*发行中.*已售代币占比.*60\.00%.*迁移目标进度.*40\.00%.*BNB.*实时/,
    ["60.00%", "40.00%"],
  ],
  [
    "amountOnly",
    fixture({ secondary: { ...funds, basis: null, ratioPct: null } }),
    /60\.00%.*8\s*\/\s*20 BNB/,
    ["60.00%"],
    /迁移目标进度/,
  ],
  ["noPool", fixture(pump, "no_pool"), /Pump\.fun.*发行中.*已售代币占比.*62\.50%.*实时/, ["62.50%"]],
  [
    "sell",
    fixture({ ...pump, revision: 8, numeratorRaw: "4360000000000000", ratioPct: "54.50" }),
    /Pump\.fun.*54\.50%/,
    ["54.50%"],
  ],
  ["zero", fixture({ numeratorRaw: "0", ratioPct: "0.00" }), /发行中.*0\.00%/, ["0.00%"]],
  ["tiny", fixture({ numeratorRaw: "1", ratioPct: "<0.01" }), /<0\.01%/, ["<0.01%"]],
  ["near", fixture({ numeratorRaw: "9999900000000", ratioPct: "99.99" }), /99\.99%/, ["99.99%"]],
  ["flap", fixture(flap), /Flap.*协议进度.*81\.24%/, ["81.24%"], /还差/],
  [
    "conflict",
    fixture({ ...flap, referencePct: "72.48" }, "progress_conflict", "conflict"),
    /81\.24%.*平台参考.*72\.48%.*待复核/,
    ["81.24%", "72.48%"],
  ],
  [
    "goal",
    fixture({ ...funds, numeratorRaw: funds.denominatorRaw, ratioPct: "100.00", phase: "goalReached" }),
    /等待迁移.*迁移目标进度.*100\.00%/,
    ["100.00%"],
  ],
  [
    "above",
    fixture({ ...auction, protocol: "Doppler" }),
    /拍卖中.*最低募集达成率.*120\.00%.*最低目标已达/,
    ["120.00%"],
    /已结束/,
  ],
  ["delay", fixture({ snapshot: { ...snap, observedAtMs: now - 31000 } }), /60\.00%.*延迟/, ["60.00%"]],
  [
    "stale",
    fixture({ snapshot: { ...snap, observedAtMs: now - 58000 }, expiresAtMs: now - 13000 }, "limited", "stale"),
    /上次.*过期/,
    ["60.00%"],
    /实时/,
  ],
  [
    "clockExpiry",
    fixture({ snapshot: { ...snap, observedAtMs: now - 46000 }, expiresAtMs: now - 1000 }),
    /上次.*过期/,
    ["60.00%"],
  ],
  [
    "unknown",
    fixture(
      { ...empty, protocol: null, phase: "unknown", verification: "none", snapshot: null },
      "unknown_protocol",
      "partial",
    ),
    /已发现主池.*发行方式待确认/,
  ],
  [
    "missing",
    fixture({ denominatorRaw: null, ratioPct: null, verification: "none" }, "no_target", "partial"),
    /待核验/,
  ],
  ["badTarget", fixture({ denominatorRaw: "0", ratioPct: null }, "no_target", "partial"), /待核验/],
  [
    "badUnit",
    fixture({ ...funds, unit: null, ratioPct: null, verification: "none" }, "unit_mismatch", "partial"),
    /单位|待核验/,
  ],
  ["missingQuoteUnit", fixture({}, "unit_mismatch", "partial"), /60\.00%.*单位/, ["60.00%"]],
  ["badTx", fixture({ snapshot: { ...snap, tx: "https://qa.invalid/fake" } }), /60\.00%/, ["60.00%"]],
  ["wrongKey", fixture({ assetKey: "ethereum:" + ca }), /待确认|冲突/],
  ["withdraw", { ...legacy, launchProgress: reading(null, "four", "limited", "limited") }, /限流|受限/],
  ...["reorg", "unsupported_version", "identity_conflict"].map((reason) => [
    reason,
    fixture({}, reason, "conflict"),
    /重组|版本|冲突|待确认/,
  ]),
  ...Object.entries({
    migrated: /已迁移.*不适用/,
    direct: /直接建池.*不适用/,
    scheduled: /待开售/,
    ended: /已到期.*待确认/,
    unmet: /未达标/,
    refunding: /退款中/,
  }).map(([phase, label]) => [
    phase,
    fixture({ ...empty, phase, protocol: phase === "direct" ? "Flap" : phase === "migrated" ? "Pump.fun" : "Doppler" }),
    label,
  ]),
  ["legacy", legacy, /Four\.meme.*68\.40%/, ["68.40%"]],
]
const assets = Object.fromEntries(
  [
    "desk/token.js",
    "desk/ui.js",
    "numbers.js",
    "desk/style.css",
    "sidepanel/detail.js",
    "sidepanel/client.js",
    "sidepanel/target.js",
    "sidepanel/side.css",
  ].map((name) => [
    "/" + name,
    fs.readFileSync(path.resolve(__dirname, name.startsWith("sidepanel/") ? "../.." : "..", name), "utf8"),
  ]),
)
const output = fs.mkdtempSync(path.join(__dirname, "launch-coverage-ui-"))
const results = []
async function suite(browser, side) {
  const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" })
  page.setDefaultTimeout(2500)
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.clock.setFixedTime(now)
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url())
    const file = url.pathname
    if (url.origin !== "https://qa.invalid") return route.abort()
    if (file === "/")
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="' +
          (side ? "/sidepanel/side.css" : "/desk/style.css") +
          '"><body>' +
          (side
            ? '<main><div id="content"></div></main>'
            : '<div hidden id="appearance"></div><div hidden id="choices"></div><aside id="sheet"></aside><dialog id="pop"></dialog>'),
      })
    if (!Object.hasOwn(assets, file)) return route.abort()
    return route.fulfill({
      contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
      body: assets[file],
    })
  })
  await page.goto("https://qa.invalid/")
  const card = page.locator(side ? ".launch" : ".issue")
  const evidence = page.locator(side ? "#evidence" : "#pop")
  for (const theme of ["light", "dark"])
    for (const width of side ? [320, 380, 480] : [360, 1280]) {
      await page.setViewportSize({ width, height: 960 })
      for (const [name, detail, main, expected = [], exclude] of cases) {
        const id = [side ? "side" : "desk", theme, width, name].join("-")
        await page.evaluate(
          async ({ side, detail, theme, pair }) => {
            document.documentElement.dataset.theme = theme
            const quote = pair ? { ok: true, pair, market: "dex", chain: detail.chain } : null
            if (side) {
              const panel = await import("/sidepanel/detail.js")
              document.querySelector("#content").onclick = (e) => {
                const target = e.target.closest("[data-proof]")
                if (target) document.getElementById(target.dataset.proof).showModal()
              }
              document.querySelector("#content").innerHTML = panel.detailHtml(detail, "m5", Date.now(), quote)
              return
            }
            const desk = await import("/desk/token.js")
            document.documentElement.dataset.theme = theme
            const pop = document.querySelector("#pop")
            pop.close()
            pop.innerHTML = ""
            const sheet = document.querySelector("#sheet")
            const data = desk.renderTokenData(detail, "m5", quote)
            sheet.innerHTML =
              '<div class="sheetBody"><div data-part="issue">' +
              data.issue +
              '</div><div data-part="trade">' +
              data.trade +
              "</div></div>"
            sheet.onclick = (e) => {
              const button = e.target.closest("[data-a]")
              if (button)
                desk.tokenAction(
                  {
                    asset: { quote, data: detail, period: "m5", parts: {} },
                    modal(title, body, scope, cls) {
                      pop.className = cls || ""
                      pop.innerHTML =
                        '<div class="bar dialogHead"><h2>' +
                        title +
                        '</h2></div><div class="modalBody">' +
                        body +
                        "</div>"
                      pop.showModal()
                    },
                  },
                  button.dataset.a,
                  button.dataset.id,
                  button,
                )
            }
          },
          { side, detail, theme, pair: name === "noPool" ? null : pair },
        )
        const text = (await card.innerText()).replace(/\s+/g, " ")
        const fail = []
        const badge = await page.evaluate(
          async ({ side, detail, pair }) => {
            const ui = side ? await import("/sidepanel/detail.js") : await import("/desk/token.js")
            const asset = { ...detail, quote: { chain: detail.chain, launchProgress: detail.launchProgress, pair } }
            const box = document.createElement("div")
            box.innerHTML = side ? ui.boardProgress(asset, Date.now()) : ui.launchBadge(asset, Date.now())
            return box.textContent.trim()
          },
          { side, detail, pair: name === "noPool" ? null : pair },
        )
        if (name !== "legacy" && String(badge.match(/<?\d+(?:\.\d+)?%/g) || []) !== String(expected.slice(0, 1)))
          fail.push("列表比例 " + badge)
        if (["stale", "clockExpiry"].includes(name) && !/上次.*过期/.test(badge)) fail.push("列表过期状态")
        if (name === "above" && (await card.locator("progress").first().getAttribute("value")) !== "100")
          fail.push("超募进度条")
        if (name === "sell") {
          const accepted = await page.evaluate(
            async ({ side, detail, previous }) => {
              const ui = side ? await import("/sidepanel/detail.js") : await import("/desk/token.js")
              const accept = (before, next) =>
                side ? ui.currentDetail(detail, before, next) : ui.acceptDetail({ ...detail, data: before }, next)
              const other = structuredClone(detail)
              other.launchProgress.data.instance = "different"
              return (
                accept(previous, detail) === detail &&
                accept(detail, previous) === detail &&
                accept(detail, other) === detail &&
                !accept(detail, { ...detail, ca: "B".repeat(44) }) &&
                !accept(detail, { ...detail, chain: "ethereum" })
              )
            },
            { side, detail, previous: fixture(pump, "no_pool") },
          )
          if (!accepted) fail.push("回落或旧修订、跨实例、跨资产隔离")
        }
        if (!main.test(text)) fail.push(String(main))
        if (exclude?.test(text) || (name !== "migrated" && text.includes("已迁移"))) fail.push("错误阶段或标识")
        const percentages = text.match(/<?\d+(?:\.\d+)?%/g) || []
        if (String(percentages) !== String(expected)) fail.push("百分比 " + percentages)
        if (!text.includes("432") || !(await page.locator(".trades").innerText()).includes("500"))
          fail.push("持币/交易")
        const overflow = (el) =>
          [el, ...el.querySelectorAll("*")]
            .filter(
              (n) =>
                n.clientWidth &&
                (n.scrollWidth > n.clientWidth + 2 ||
                  (n.matches("button,summary") &&
                    n.innerText.trim().length >= 4 &&
                    n.clientWidth < parseFloat(getComputedStyle(n).fontSize) * 2)),
            )
            .map((n) => n.id || n.className || n.tagName)
        const shot = (node, suffix = "") =>
          node.screenshot({ path: path.join(output, id + suffix + ".png"), animations: "disabled" })
        const clipped = await card.evaluate(overflow)
        const scheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
        if (scheme !== theme) fail.push("主题 " + scheme)
        if (name === "dual" || (width <= 360 && ["above", "stale", "withdraw", "legacy"].includes(name)))
          await shot(card)
        const calculations = []
        const reading = detail.launchProgress
        const data = reading?.data
        const buttons = card.locator(side ? "#ethRate,#secondaryRate" : "[data-a=saleInfo]")
        if (data && expected.length) {
          const metrics = name === "dual" ? [data, data.secondary] : [data]
          if ((await buttons.count()) < metrics.length) fail.push("缺少指标按钮")
          for (const [index, m] of metrics.entries()) {
            if (index >= (await buttons.count())) break
            await buttons.nth(index).click()
            const modal = page.locator("dialog[open]")
            const math = await modal.innerText()
            calculations.push(math)
            if (
              ![m.numeratorRaw, m.denominatorRaw, m.unit.symbol, m.ratioPct + "%", m.upperRaw && "40 ETH"]
                .filter(Boolean)
                .every((v) => math.includes(v))
            )
              fail.push("计算依据 " + index)
            clipped.push(...(await modal.evaluate(overflow)))
            if (name === "dual" && width <= 360) await shot(modal, "-calc" + index)
            await page.keyboard.press("Escape")
            await modal.waitFor({ state: "hidden" })
          }
        }
        const source = card.locator(side ? "#ethSource, #evidence > summary" : "[data-a=dataSources]").first()
        await source.click()
        await evidence.waitFor({ state: "visible" })
        const proof = await evidence.innerText()
        const links = await evidence.locator("a").evaluateAll((nodes) => nodes.map((n) => n.href))
        if (data && expected.length) {
          const s = data.snapshot
          if (!proof.includes("修订号 " + data.revision)) fail.push("来源修订号")
          const time = new Date(s.observedAtMs + 8 * 3600000).toISOString().slice(11, 19)
          for (const value of [
            detail.ca,
            data.protocol,
            data.version,
            String(s.height),
            time,
            "14:36:20",
            "上海",
            "主网",
          ]) {
            if (!proof.replaceAll(",", "").includes(value)) fail.push("来源 " + value)
          }
          const host = { solana: "solscan.io", bsc: "bscscan.com", ethereum: "etherscan.io" }[detail.chain]
          const link = "https://" + host + "/tx/" + s.tx
          if (name === "badTx" ? links.length : !links.includes(link) || links.some((url) => url !== link))
            fail.push("交易链接")
        }
        clipped.push(...(await evidence.evaluate(overflow)))
        if (clipped.length) fail.push("溢出 " + clipped.join(","))
        if (name === "dual") await shot(evidence, "-source")
        if (side && name === "legacy") await source.click()
        else await page.keyboard.press("Escape")
        if (await page.locator("dialog[open],details#evidence[open]").count()) fail.push("弹窗未关闭")
        results.push({ id, fail: [...fail, ...errors.splice(0)], text, proof, links, calculations, percentages, badge })
      }
    }
  await page.close()
}
async function run() {
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_CHROME })
  try {
    await Promise.all([suite(browser, false), suite(browser, true)])
    const pairs = new Map()
    for (const result of results) {
      const name = result.id.split("-").at(-1)
      const phase = result.text.match(/拍卖中|发行中|等待迁移|待开售|退款中|已到期|未达标|已迁移|直接建池/)
      const quality = result.text.match(/已过期|延迟|待复核|实时(?=\s*·)/)
      const key = JSON.stringify([result.percentages, phase?.[0], quality?.[0]])
      if (pairs.has(name) && pairs.get(name) !== key) result.fail.push("同快照比例、阶段或时效不一致")
      pairs.set(name, key)
    }
    const failures = results.filter((r) => r.fail.length)
    const summary = {
      generated: new Date(),
      browser: browser.version(),
      scope: "合成快照 · 工作台与侧栏生产组件 · 隔离离线，不含服务、插件生命周期及公网",
      total: results.length,
      snapshots: cases.length,
      inputs: cases.map(([name, detail]) => ({ name, detail })),
      failed: failures.length,
      hashes: Object.fromEntries(
        Object.entries(assets).map(([file, body]) => [file, createHash("sha256").update(body).digest("hex")]),
      ),
    }
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify({ ...summary, results }, null, 2))
    console.log(summary.total, "cases", summary.failed, "failed", output)
    console.log(
      [
        ...new Set(failures.map((r) => r.id.split("-")[0] + " " + r.id.split("-").at(-1) + " " + r.fail.join(" "))),
      ].join("\n"),
    )
    if (failures.length) process.exitCode = 1
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
