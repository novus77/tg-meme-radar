// UI acceptance runs solely against desk-fixture.ts, in a fresh browser context per suite.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const chromium = require(process.env.PLAYWRIGHT_CORE || "playwright-core").chromium
const url = "http://127.0.0.1:3781"

async function run() {
  const snapshot = await (await fetch(url + "/desk/snapshot")).json()
  assert.equal(snapshot.account?.username, "local_fixture_bot", "请先启动独立的 desk-fixture.ts")
  assert.equal(snapshot.bot, 10001)
  const output = fs.mkdtempSync(path.join(os.tmpdir(), "meme-desk-screens-"))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  try {
    for (const suite of [
      require("./token-data.cjs"),
      require("./sizes.cjs"),
      require("./links.cjs"),
      require("./flow.cjs"),
    ]) {
      const p = await browser.newPage({ viewport: { width: 1020, height: 955 }, reducedMotion: "reduce" })
      const errors = []
      p.setDefaultTimeout(5500)
      p.on("pageerror", (e) => errors.push(e.message))
      const find = (s) => p.locator(s).first()
      const click = async (s) => find(s).click()
      const ac = (a, id) => '[data-a="' + a + '"]' + (id === undefined ? "" : '[data-id="' + id + '"]')
      const act = async (a, id) => click(ac(a, id))
      const nav = async (n) => {
        await click("#nav " + ac("nav", n))
        await find("#view." + n + ":not([aria-busy=true])").waitFor()
      }
      const shot = async (name) => p.screenshot({ path: path.join(output, name + ".png") })
      const select = async (key, v) => {
        await click('[data-select="' + key + '"]')
        await click('#choices [role=option][value="' + v + '"]')
      }
      const shown = (s) => find(s).waitFor({ state: "visible" })
      const esc = () => p.keyboard.press("Escape")
      await p.goto(url)
      await shown(".homeTools")
      await suite({ p, url, assert, act, ac, nav, shot, find, click, select, shown, esc })
      assert.deepEqual(errors, [])
      await p.close()
    }
    console.log("Screenshots", output)
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
