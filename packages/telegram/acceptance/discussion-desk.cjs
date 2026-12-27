const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core")
const net = require("node:net")
const { once } = require("node:events")
const { spawn } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const output = fs.mkdtempSync(path.join(__dirname, "discussion-results-"))
console.log(output)
async function run() {
  const server = net.createServer().listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  const times = {}
  const feed = spawn("bun", ["acceptance/discussion-feed.ts", String(port)], {
    env: { PATH: process.env.PATH, RADAR_WEB_TOAST: "1" },
    stdio: ["pipe", "pipe", "inherit"],
  })
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME })
  const p = await browser.newPage({ viewport: { width: 1350, height: 950 } })
  p.setDefaultTimeout(6500)
  const failures = []
  p.on("pageerror", (e) => {
    console.error(e)
    failures.push(e.message)
  })
  try {
    await new Promise((resolve, reject) => {
      require("node:readline")
        .createInterface({ input: feed.stdout })
        .on("line", (s) => {
          if (s === "READY") resolve()
          if (s.startsWith("EVENT ")) {
            const [, ca, time] = s.split(" ")
            times[ca] = Number(time)
          }
        })
      feed.on("exit", () => reject(Error("feed quit")))
    })
    await p.goto("http://127.0.0.1:" + port + "/#settings/1")
    await p.locator("[data-a=webToastSettings]").click()
    const form = p.locator("#alertPrefs")
    await form.getByText(/已载入/).waitFor()
    await form.locator("input[name=enabled]").check()
    await form.locator("input[value=desk]").check()
    await form.locator("label:has(input[name=platform][value=gmgn])").click()
    await form.locator("label:has(input[name=background][value=token])").click()
    await form.locator("#save").click()
    await form.getByText("已保存", { exact: true }).waitFor()
    await form.locator("#burst").click()
    const profile = await (await fetch("http://127.0.0.1:" + port + "/alerts/preferences", {
      headers: { Origin: "http://127.0.0.1:" + port },
    })).json()
    assert.equal(profile.prefs.docking.gmgn.background, "token")
    assert.equal(profile.prefs.docking.debot.background, "panel")
    assert(!profile.prefs.sites.includes("gmgn"))
    await p.screenshot({ path: output + "/settings.png" })
    await p.keyboard.press("Escape")
    await p.locator("button.brand").click()
    await p.locator("#discussionAlerts").waitFor({ state: "attached" })
    await p.waitForTimeout(1700)
    const cards = p.locator("#discussionAlerts article")
    assert.equal(await cards.count(), 0, "historical replay")
    const latencies = []
    for (let i = 3; i < 3 + Number(process.env.COUNT || 100); i++) {
      const ca = "0x" + i.toString(16).padStart(40, "0")
      feed.stdin.write(i + "\n")
      const button = p.locator('#discussionAlerts button[title="' + ca + '"]')
      await button.waitFor()
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      latencies.push(Date.now() - times[ca])
      assert.equal(await button.count(), 1)
      if (i === 5) await p.screenshot({ path: output + "/cards.png" })
      if (i % 10 === 0) console.log(i, latencies.at(-1))
    }
    feed.stdin.write("stop\n")
    await p.waitForTimeout(2600)
    assert.equal(await cards.count(), 0, "group stopped")
    assert.deepEqual(failures, [])
    const sorted = latencies.slice().sort((a, b) => a - b)
    const report = {
      count: latencies.length,
      p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
      p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
      max: sorted.at(-1),
      latencies,
    }
    console.log(report.count, report.p50, report.p95, report.max)
    fs.writeFileSync(output + "/report.json", JSON.stringify(report))
  } catch (e) {
    await p.screenshot({ path: output + "/failure.png" })
    console.error((await p.locator("body").innerText()).slice(0, 220))
    throw e
  } finally {
    feed.kill()
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
