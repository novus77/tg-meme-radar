// Tests the packaged content script, worker, iframe and local API together.
// Native platform notices are structural fixtures. No real site requests.
const assert = require("node:assert/strict")
const { join } = require("node:path")
const fs = require("node:fs")
module.exports = async function verifyDock({ page, ready, until, signal, publish, save, profiles, out }) {
  const results = []
  for (const site of ["gmgn", "debot"]) {
    await page.setViewportSize({ width: 1470, height: 756 })
    await page.emulateMedia({ colorScheme: "dark" })
    const profile = profiles[site]
    await page.goto(site === "gmgn" ? "https://gmgn.ai/?chain=bsc" : "https://debot.ai/token/bsc/mock")
    const screenshot = join(__dirname, "../../../docs/讨论弹窗/GMGN战壕原图.png")
    await page.evaluate(
      (png) => {
        if (png)
          document.body.style.background =
            "url(data:image/png;base64," + png + ") 0 -87px/1470px auto no-repeat"
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div data-sonner-toaster><div data-sonner-toast style="position:fixed;left:570px;top:14px;width:329px;height:70px"></div></div><div data-trade-panel style="position:fixed;right:0;width:253px;top:0;bottom:0"></div>',
        )
        document.querySelector("input").style.opacity = "0"
        document.querySelector("input").focus()
      },
      site === "gmgn" ? fs.readFileSync(screenshot).toString("base64") : null,
    )
    const frame = await ready(page)
    const event = {
      ...signal(["normal", "joint"]),
      actor: "阿屿",
      chain: "ethereum",
      quote: { symbol: "SHIB", cap: 185500, observedAtMs: Date.now() },
    }
    const card = frame.locator("article").first()
    const position = async (x, width, y = 14, height = 70) => {
      const box = await until(
        async () => {
          const rect = await card.boundingBox({ timeout: 1200 })
          return (
            rect &&
            Math.abs(rect.x - x) <= 2 &&
            Math.abs(rect.y - y) <= 2 &&
            Math.abs(rect.width - width) <= 2 &&
            Math.abs(rect.height - height) <= 2 &&
            rect
          )
        },
        site + " layout " + [x, width, y, height].join(","),
      )
      results.push({ site, box })
    }
    const color = () => card.evaluate((el) => getComputedStyle(el).background)
    const apply = (patch) => save({ docking: { ...profiles, [site]: { ...profile, ...patch } } })
    await publish(event)
    await card.waitFor()
    try {
      await position(294, 268)
      assert.equal(await frame.locator("article").count(), 1)
      assert.equal(await page.evaluate(() => document.activeElement.tagName), "INPUT")
      assert.equal(await card.locator(".copy").getAttribute("title"), event.ca)
      assert.match(await card.innerText(), /ETH/)
      const gold = await color()
      assert.equal(await card.getAttribute("data-color"), "bsc")
      await page.screenshot({ path: join(out, site + "-dock.png") })
      await page.evaluate(() => history.pushState({}, "", "/?chain=sol"))
      await until(async () => (await color()) !== gold, "panel repaint with no new message")
      const sol = await color()
      assert.equal(await card.getAttribute("data-color"), "solana")
      await page.screenshot({ path: join(out, site + "-sol.png") })
      assert.equal(await card.locator(".copy").getAttribute("title"), event.ca)
      assert.match(await card.innerText(), /ETH/)
      await position(294, 268)
      await apply({ background: "token", side: "right", gap: 12 })
      await position(911, 268)
      const eth = await color()
      assert.equal(await card.getAttribute("data-color"), "ethereum")
      assert.equal(new Set([gold, sol, eth]).size, 3)
      await page.screenshot({ path: join(out, site + "-right.png") })
      await apply({ width: "match", gap: 4 })
      await position(237, 329)
      // An absent native notification invalidates its rectangle. Verify the
      // safe fallback and reacquisition separately on this same card.
      await page.locator("[data-sonner-toast]").evaluate((el) => el.remove())
      await position(12, 268, 12)
      assert(await card.locator(".fallback").isVisible())
      assert.equal(await frame.locator("article").count(), 1)
      await page.locator("[data-sonner-toaster]").evaluate((root) => {
        const toast = document.createElement("div")
        toast.setAttribute("data-sonner-toast", "")
        toast.style.cssText = "position:fixed;left:570px;top:14px;width:329px;height:70px"
        root.append(toast)
      })
      await position(237, 329)
      assert.equal(await card.locator(".copy").getAttribute("title"), event.ca)
      await page.mouse.click(568, 40)
      assert.equal(await page.evaluate(() => hits.length), 1)
      await card.locator(".detail").click()
      await card.locator("aside").waitFor()
      assert.equal(await page.evaluate(() => hits.length), 1)
      await card.locator(".close").click()
      await until(async () => (await frame.locator("article").count()) === 0, "close")
      await page.mouse.move(1, 1)
      await page.evaluate(() => history.pushState({}, "", "/?chain=bsc"))
      await page.waitForTimeout(500)
      assert.equal(await frame.locator("article").count(), 0)
      await save({ docking: profiles })
      console.log("PASS packaged docking", site)
    } catch (error) {
      console.error(site, await card.boundingBox(), await card.innerText(), await color())
      await page.screenshot({ path: join(out, site + "-error.png") })
      throw error
    }
  }
  await page.setViewportSize({ width: 1440, height: 950 })
  await page.emulateMedia({ colorScheme: "light" })
  fs.writeFileSync(join(out, "docking.json"), JSON.stringify(results, null, 2))
}
