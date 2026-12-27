// PLAYWRIGHT_CORE=/path/to/playwright-core node acceptance/eth-launch.cjs
// No HTTP server. Only the in-memory copy of token.js exposes its private renderer.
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
const scheduled = {
  kind: "scheduled",
  atMs: now - 720000,
  source: "doppler",
  proof: "contract",
  finality: "finalized",
  blockNumber: 21123456,
  blockHash: "0x" + "c".repeat(64),
  txHash: "0x" + "d".repeat(64),
}
const deployed = { ...scheduled, kind: "deployed", source: "rpc", proof: "receipt" }
const opened = { ...scheduled, kind: "opened", proof: "event" }
const empty = {
  phase: "unknown",
  basis: null,
  amountRaw: null,
  targetRaw: null,
  upperRaw: null,
  decimals: null,
  currency: null,
  ratioPct: null,
  protocol: null,
  instance: null,
}
const active = {
  phase: "active",
  basis: "minimumRaise",
  amountRaw: "15000000000000000000",
  targetRaw: "20000000000000000000",
  upperRaw: "40000000000000000000",
  decimals: 18,
  currency: "ETH",
  ratioPct: "75.00",
  protocol: "Doppler",
  instance: pair,
  snapshotBlock: 21123499,
  snapshotHash: "0x" + "e".repeat(64),
}
function eth(fields = {}, primary = scheduled, state = "ready", reason = null) {
  return {
    ...base,
    ethereumLaunch: reading({ ...active, ...fields, primary, timeline: [primary] }, primary.source, state, reason),
  }
}
const time = [/14:24:20/, /上海/, /21123456|21,123,456/]
const auction = [/拍卖中/, /约定开售/]
const terminal = { ratioPct: null }
const cases = [
  ["zeroTarget", eth({ targetRaw: "0", ratioPct: null }), [...auction, /—/], [], /\d%|最低目标已达/],
  [
    "six",
    eth({ amountRaw: "15000000", targetRaw: "20000000", upperRaw: "40000000", decimals: 6, currency: "USDC" }),
    [...auction, /75.00%/, /15 \/ 20 USDC/],
    [/40 USDC/],
  ],
  [
    "reorg",
    { ...base, ethereumLaunch: reading(null, "rpc", "missing", "reorg") },
    [/重组/],
    [],
    /75\.00%|已迁移|合约部署/,
  ],
  [
    "conflict",
    {
      ...base,
      ethereumLaunch: reading(
        {
          ...empty,
          primary: opened,
          timeline: [
            opened,
            {
              ...opened,
              source: "blockscout",
              proof: "index",
              atMs: now - 960000,
              txHash: undefined,
              blockHash: undefined,
              blockNumber: undefined,
            },
          ],
        },
        "doppler",
        "conflict",
        "time_conflict",
      ),
    },
    [/分歧|差异/, /开售时间/],
    [/14:24:20/, /14:20:20/, /blockscout/i],
  ],
  [
    "badHash",
    eth({ ...empty, snapshotHash: undefined }, { ...deployed, txHash: "invalid", blockHash: "invalid" }),
    [/合约部署/],
  ],
  ["created", eth(empty, { ...opened, kind: "created" }), [/平台创建/], time, /开售时间/],

  [
    "active",
    eth(),
    [...auction, /最低募集达成率/, /75\.00%/],
    [...time, /doppler/i, /15\s*(?:ETH)?\s*[÷\/]/, /20\s*ETH/, /40\s*ETH/],
  ],
  [
    "minimum",
    eth({ amountRaw: "20000000000000000000", ratioPct: "100.00" }),
    [...auction, /最低目标已达/],
    [/100(?:\.00)?%/],
    /已迁移|1[02]0(?:\.00)?%/,
  ],
  [
    "above",
    eth({ amountRaw: "24000000000000000000", ratioPct: "120.00" }),
    [...auction, /最低目标已达/],
    [/120(?:\.00)?%/],
    /已迁移|1[02]0(?:\.00)?%/,
  ],
  [
    "sell",
    eth({ amountRaw: "18000000000000000000", ratioPct: "90.00" }),
    [...auction, /90\.00%/],
    [],
    /已迁移|最低目标已达/,
  ],
  ["zero", eth({ amountRaw: "0", ratioPct: "0.00" }), [...auction, /0\.00%/]],
  ["tiny", eth({ amountRaw: "1", ratioPct: "0.00" }), [...auction, /<\s*0\.01%/]],
  [
    "future",
    eth({ ...terminal, amountRaw: "0", phase: "scheduled" }, { ...scheduled, atMs: now + 19420000 }),
    [/待开售/, /计划开售/],
    [/20:00:00/],
    /-\d+.*前/,
  ],
  ["ended", eth({ ...terminal, phase: "ended" }), [/已到期/, /待确认/], [], /已迁移/],
  ["unmet", eth({ ...terminal, phase: "unmet" }), [/未达标/], [], /已迁移/],
  ["refund", eth({ ...terminal, phase: "refunding" }), [/退款中/], [], /已迁移/],
  ["migrated", eth({ ...terminal, phase: "migrated" }, opened), [/已迁移/, /开售时间/], time],
  ["direct", eth({ ...empty, phase: "direct" }, deployed), [/直接建池/, /合约部署/, /不适用/], time, /开售时间/],
  [
    "pool",
    eth(empty, deployed, "partial", "unknown_protocol"),
    [/发行方式待确认/, /合约部署/],
    [...time, /RPC/i],
    /直接建池|已迁移|开售时间/,
  ],
  ["pending", eth(empty, { ...deployed, finality: "pending" }), [/合约部署/], [/待确认/]],
  [
    "poolTime",
    eth(empty, {
      kind: "poolCreated",
      atMs: scheduled.atMs,
      source: "dex",
      proof: "index",
      finality: "unknown",
      poolId: pair,
    }),
    [/池创建/],
    [/14:24:20/],
    /开售时间|已迁移/,
  ],
  ["stale", eth({}, scheduled, "stale", "limited"), [/过期/]],
  [
    "limited",
    { ...base, ethereumLaunch: reading(null, "rpc", "limited", "limited") },
    [/受限|限流/],
    [],
    /75\.00%|已迁移/,
  ],
  [
    "legacy",
    { ...base, launch: reading({ atMs: scheduled.atMs, evidence: "reference" }) },
    [/约/, /参考/, /不支持/],
    [],
    /拍卖中/,
  ],
  ...["Four.meme", "Flap", "Pump.fun"].map((platform, i) => [
    platform,
    {
      ...base,
      ...(i === 2 ? { chain: "solana", ca: "A".repeat(43) + "B" } : { chain: "bsc" }),
      sale: reading(
        {
          platform,
          stage: "active",
          progressBasis: "migration",
          progressPct: 68.4,
          estimate: false,
          currency: null,
          reserve: null,
          target: null,
        },
        ["four", "flap", "pump"][i],
      ),
    },
    [new RegExp(platform), /68\.40%/],
    [],
    /拍卖中|Doppler/,
  ]),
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
const output = path.join(__dirname, "eth-launch-results")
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
      body: assets[file] + (file === "/desk/token.js" ? "\nexport {renderTokenData}" : ""),
    })
  })
  await page.goto("https://qa.invalid/")
  const card = page.locator(side ? ".launch" : ".issue")
  const evidence = page.locator(side ? "#evidence" : "#pop")
  for (const theme of ["light", "dark"])
    for (const width of side ? [320, 380, 480] : [360, 1280]) {
      await page.setViewportSize({ width, height: 960 })
      for (const [name, detail, main, source = [], exclude] of cases) {
        const id = [side ? "side" : "desk", theme, width, name].join("-")
        await page.evaluate(
          async ({ side, detail, theme, pair }) => {
            document.documentElement.dataset.theme = theme
            const quote = { ok: true, pair, market: "dex" }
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
                    modal(title, body) {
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
          { side, detail, theme, pair },
        )
        const text = await card.innerText()
        const fail = main.filter((r) => !r.test(text)).map(String)
        if (exclude?.test(text)) fail.push("禁止 " + exclude)
        if (!text.includes("432") || !(await page.locator(".trades").innerText()).includes("500"))
          fail.push("持币/交易")
        const overflow = (el) =>
          [el, ...el.querySelectorAll("*")]
            .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className || n.tagName)
        const clipped = await card.evaluate(overflow)
        if (
          name === "active" &&
          (await card.evaluate((el) => {
            const button = el.querySelector(".ethMeta button,#ethWhen small")
            if (!button) return false
            const range = document.createRange()
            range.selectNodeContents(button.firstChild)
            return range.getClientRects().length > 2
          }))
        )
          fail.push("约定开售标签折行超过两行")
        const shot = async (node, suffix) =>
          node.screenshot({ path: path.join(output, id + suffix + ".png"), animations: "disabled" })
        if (name === "active" || (["above", "ended"].includes(name) && theme === "light" && width <= 360))
          await shot(card, "")
        await card
          .locator(side ? "#ethSource, #evidence > summary" : "[data-a=dataSources]")
          .first()
          .evaluate((el) => el.click())
        await evidence.waitFor({ state: "visible" })
        const proof = await evidence.innerText()
        const links = await evidence.locator("a").evaluateAll((nodes) => nodes.map((n) => n.href))
        if (links.some((url) => !/^https:\/\/etherscan\.io\/(tx|block)\/0x[a-fA-F0-9]{64}$/.test(url)))
          fail.push("异常链接")
        if (name === "active" && !links.includes("https://etherscan.io/tx/" + scheduled.txHash))
          fail.push("缺少交易链接")
        if (name === "badHash" && links.length) fail.push("无效哈希生成链接")
        fail.push(...source.filter((r) => !r.test(proof)).map((r) => "来源 " + r))
        clipped.push(...(await evidence.evaluate(overflow)))
        if (clipped.length) fail.push("溢出 " + clipped.join(","))
        if (name === "active" && theme === "light" && width <= 360) await shot(evidence, "-sources")
        results.push({ id, fail: [...fail, ...errors.splice(0)], text, proof, links })
      }
    }
  await page.close()
}
async function run() {
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  try {
    await Promise.all([suite(browser, false), suite(browser, true)])
    const failures = results.filter((r) => r.fail.length)
    const summary = {
      generated: new Date(),
      browser: browser.version(),
      scope: "合成快照 · 工作台与侧栏生产组件 · 隔离离线，不含服务、插件生命周期及公网",
      total: results.length,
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
