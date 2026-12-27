// Use Chrome for Testing and an unpacked candidate. No browser request may reach the regular receiver.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")
const assert = require("node:assert/strict")
const path = require("node:path")
const fs = require("node:fs")
const ext = path.resolve(process.argv[2])
const out = path.resolve(process.argv[3])
const fixture = "http://127.0.0.1:3782"
async function verify() {
  assert.equal((await (await fetch(fixture + "/desk/snapshot")).json()).account.username, "local_fixture_bot")
  fs.mkdirSync(out, { recursive: true })
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.TEST_CHROME,
    headless: true,
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>",
    ],
  })
  try {
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 7000 }))
    const p = ctx.pages()[0]
    const errors = []
    p.on("pageerror", (e) => errors.push(e.message))
    p.setDefaultTimeout(5500)
    let mode = "normal"
    await ctx.route("http://127.0.0.1:3766/**", async (r) => {
      const url = new URL(r.request().url())
      if (mode === "outage") return r.fulfill({ status: 503, json: { error: "offline" } })
      if (r.request().method() !== "GET") return r.abort()
      const resp = await fetch(fixture + url.pathname + url.search)
      if (mode === "legacy" && url.pathname === "/sidepanel/status") {
        const status = await resp.json()
        delete status.capabilities
        return r.fulfill({ json: status })
      }
      return r.fulfill({
        status: resp.status,
        contentType: resp.headers.get("content-type") || "text/plain",
        body: Buffer.from(await resp.arrayBuffer()),
      })
    })
    await p.goto("chrome-extension://" + new URL(worker.url()).host + "/side.html")
    const click = (s) => p.locator(s).first().click()
    const wait = (s) => p.locator(s).first().waitFor()
    await wait("#pick")
    await click("[data-view=boards]")
    await wait("button[data-network=bsc]")
    await click("button[data-ca='0x000000000000000000000000000000000000000b']")
    await wait("#m5")
    assert.match(await p.innerText("main"), /72.48%/)
    for (const width of [320, 380, 480]) {
      await p.setViewportSize({ width, height: 955 })
      for (const i of [0, 1]) {
        const theme = await p.evaluate(() =>
          document.documentElement.classList.contains("light") ? "light" : "dark",
        )
        await p.evaluate(() => (document.querySelector("main").scrollTop = 0))
        assert(
          await p.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll("header,main,footer")].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        await p.screenshot({ path: path.join(out, "side-" + width + "-" + theme + ".png") })
        await click("#theme")
      }
    }
    for (const s of ["#scope", "#ranks"]) assert(!(await p.isVisible(s)))
    await click('#tokenWindows [data-time="60"]')
    await wait('#tokenWindows [data-time="60"][aria-pressed="true"]')
    await click("#h1")
    await p.locator("main").getByText("402", { exact: true }).first().waitFor()
    await click("#refresh")
    await wait('#h1[aria-pressed="true"]')
    await click("#lock")
    await wait('#lock[aria-pressed="true"]')
    await click("#lock")
    await click("[data-view=boards]")
    await click("#chain summary")
    await click('[data-chain="ethereum"]')
    await click('[data-network="ethereum"]')
    await wait("#m5")
    const link = new URL(await p.getAttribute("#workbench", "href"))
    assert.equal(link.searchParams.get("chain"), "ethereum")
    assert.match(await p.innerText("main"), /6,241|7,650/)
    await click("#back")
    await wait('[data-network="ethereum"]')
    await click('[data-view="activity"]')
    await wait("#content section")
    await click('[data-view="boards"]')
    mode = "outage"
    await click("#refresh")
    await p.locator("#status").filter({ hasText: "同步中断" }).waitFor()
    mode = "normal"
    await click("#refresh")
    await wait('[data-network="ethereum"]')
    mode = "legacy"
    await click("#refresh")
    await p.getByText("当前服务不支持 Ethereum").waitFor()
    assert.deepEqual(errors, [])
    console.log("PASS candidate, two themes, widths, Flap/ETH, hour, lock, activity, return, 503 and legacy")
  } finally {
    await ctx.close()
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
