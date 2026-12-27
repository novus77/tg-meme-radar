// Browser timing excludes upstream response time. Each cold run starts in a fresh browser context.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const url = "http://127.0.0.1:3782"
async function verify() {
  assert.equal((await (await fetch(url + "/desk/snapshot")).json()).account.username, "local_fixture_bot")
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  const cold = [],
    warm = []
  try {
    for (let i = 0; i < 30; i++) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
      p.setDefaultTimeout(5000)
      await p.goto(url + "/radar?window=15")
      const token = p.locator(".hot .row.clickable").filter({ hasText: "FROGGY" })
      await token.waitFor()
      for (const list of [cold, warm]) {
        const t = await token.evaluate(async (el) => {
          const start = performance.now()
          el.click()
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const sheet = document.querySelector("#sheet")
          if (!sheet?.getBoundingClientRect().height || !sheet.textContent.includes("FROGGY"))
            throw Error("drawer missing")
          return performance.now() - start
        })
        list.push(t)
        await p.locator("#sheet .launchLine").filter({ hasText: "Flap" }).waitFor()
        if (!i && process.argv[2]) {
          fs.mkdirSync(process.argv[2], { recursive: true })
          await p.screenshot({
            path: process.argv[2] + "/desk-" + (list === cold ? "light" : "dark") + ".png",
          })
        }
        await p.keyboard.press("Escape")
        await p.locator("#sheet").waitFor({ state: "hidden" })
        if (!i && list === cold) await p.locator("[data-a=appearance][data-id=dark]").first().click()
      }
      await p.close()
    }
    for (const list of [cold, warm]) {
      list.sort((a, b) => a - b)
      console.log(
        list === cold ? "cold" : "warm",
        list.length,
        "P50",
        list[14],
        "P95",
        list[28],
        "max",
        list[29],
      )
      assert(list[28] < 300)
    }
  } finally {
    await browser.close()
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
