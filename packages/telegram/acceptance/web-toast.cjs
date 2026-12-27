const { chromium } = require(process.env.PLAYWRIGHT_CORE)
const assert = require("node:assert/strict")
const { join } = require("node:path")
const fs = require("node:fs")
const ext = process.argv[2]
const out = process.argv[3]
const local = "http://127.0.0.1:" + process.argv[4]
const sites = ["debot.ai", "gmgn.ai", "dexscreener.com", "example.invalid"]
const html = `<!doctype html><meta charset=utf-8><style>body{height:200vh;background:#243244;color:white}
input{position:fixed;left:36%;top:48%}</style><input value="keep">
<script>window.hits=[];window.messages=[]
addEventListener("click",e=>hits.push([e.clientX,e.clientY]))
addEventListener("message",e=>messages.push(JSON.stringify(e.data)))</script>`

async function verify() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.TEST_CHROME,
    headless: true,
    viewport: { width: 1440, height: 950 },
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>;127.0.0.1:" + process.argv[4],
    ],
  })
  try {
    ctx.setDefaultTimeout(5000)
    await ctx.route(/^https?:/, (route) => {
      const url = new URL(route.request().url())
      if (url.origin === local) return route.continue()
      if (sites.includes(url.host) && route.request().isNavigationRequest())
        return route.fulfill({ contentType: "text/html", body: html })
      return route.abort()
    })
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"))
    // Observe the real frame acknowledgement without changing the bundle or
    // inferring delivery from DOM presence during the 650 ms visibility check.
    const delivered = await worker.evaluateHandle(() => {
      const accepted = new Set()
      chrome.runtime.onConnect.addListener(port => {
        if (port.name !== "toast-frame") return
        port.onMessage.addListener(message => {
          if (message.type === "delivered") for (const [key] of message.items) accepted.add(key)
        })
      })
      return accepted
    })
    const acknowledged = event => until(() => delivered.evaluate((set, key) => set.has(key), event.eventId), "visible card acknowledgement")
    const id = new URL(worker.url()).host
    const frameUrl = "chrome-extension://" + id + "/web-frame.html"
    const manifest = require(join(ext, "manifest.json"))
    assert.deepEqual(manifest.permissions.slice().sort(), ["sidePanel", "storage"])
    assert.deepEqual(
      manifest.content_scripts.flatMap((item) => item.matches).sort(),
      sites
        .slice(0, 3)
        .map((host) => "https://" + host + "/*")
        .sort(),
    )
    assert.deepEqual(
      manifest.web_accessible_resources.flatMap((item) => item.resources),
      ["web-frame.html"],
    )
    const control = (body) => request("/" + process.argv[5], body)
    async function request(path, body) {
      const response = await fetch(local + path, {
        method: body ? "POST" : "GET",
        headers: { origin: local, "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      assert(response.ok, path + " " + response.status)
      return response.json()
    }
    await control({ id })
    const prefs = "/alerts/preferences"
    async function save(patch) {
      const current = await request(prefs)
      return request(prefs, { version: current.version, prefs: { ...current.prefs, ...patch } })
    }
    await save({ enabled: true, sites: ["debot", "gmgn", "dex"], seconds: 0, merge: false, max: 2 })
    async function until(check, label, timeout = 9500) {
      const end = Date.now() + timeout
      do {
        const result = await check()
        if (result) return result
        await new Promise((resolve) => setTimeout(resolve, 45))
      } while (Date.now() < end)
      throw Error(
        label +
          " pulls=" +
          (await control({})) +
          " frames=" +
          ctx.pages().flatMap((p) => p.frames().map((f) => f.url())),
      )
    }
    const frame = (p) => p.frames().find((f) => f.url() === frameUrl)
    async function ready(p) {
      const start = await control({})
      await p.bringToFront()
      await until(async () => (await control({})) >= start + 2 && frame(p), "subscription")
      return frame(p)
    }
    let sequence = 0
    function signal(eligible = ["normal"]) {
      const n = ++sequence
      return {
        eventId: "fixture-" + n,
        revision: 1,
        receivedAtMs: Date.now(),
        sentAtMs: Date.now(),
        chain: "bsc",
        ca: "0x" + n.toString(16).padStart(40, "0"),
        eligible,
        operation: "upsert",
        actor: "T6成员" + n + "号",
        group: "隔离群",
        counts: { people: 2, groups: 1, mentions: 2 },
        quote: null,
      }
    }
    const publish = (...events) => control({ events })
    const page = ctx.pages()[0]
    const profiles = (await request(prefs)).prefs.docking
    assert(profiles, "V1.6 site profiles")
    await require("./web-docking.cjs")({ page, ready, until, signal, publish, save, profiles, out })
    if (process.env.DOCK_ONLY === "1") return
    const fixed = { ...profiles.debot, mode: "fixed", background: "native" }
    await save({ docking: { debot: fixed, gmgn: fixed } })
    await page.goto("https://debot.ai/token/example")
    await page.evaluate(() => {
      scrollTo(0, 300)
      document.querySelector("input").focus()
    })
    const first = await ready(page)
    const one = signal()
    await publish(one, one)
    const cards = first.locator("article")
    await cards.getByText(one.actor, { exact: false }).first().waitFor()
    assert.equal(await cards.count(), 1)
    assert.equal(ctx.pages().length, 1)
    assert.deepEqual(await page.evaluate(() => [document.activeElement.tagName, scrollY]), ["INPUT", 300])
    assert(
      !(await page.evaluate(() => /T6成员|隔离群/.test(document.documentElement.outerHTML + JSON.stringify(messages)))),
    )
    await page.evaluate(() => history.pushState({}, "", "/token/next"))
    const two = signal(["normal", "person"])
    await publish(two)
    await cards.nth(1).waitFor()
    await page.screenshot({ path: join(out, "debot.png") })
    const boxes = (await Promise.all([cards.first().boundingBox(), cards.last().boundingBox()])).sort(
      (a, b) => a.y - b.y,
    )
    const edge = boxes[0].y + boxes[0].height
    assert(boxes[1].y > edge + 2)
    assert(boxes[0].x + boxes[0].width < 1400)
    await page.mouse.click(boxes[0].x + 30, (edge + boxes[1].y) / 2)
    await page.mouse.click(1420, 80)
    assert.equal(await page.evaluate(() => hits.length), 2)
    await cards.filter({ hasText: one.actor }).getByRole("button", { name: /关闭/ }).first().click()
    await until(async () => (await cards.count()) === 1, "dismiss")
    assert.equal(await page.evaluate(() => hits.length), 2)
    const third = signal(["joint"])
    await publish({ ...one, revision: 2 }, third)
    await cards.filter({ hasText: third.actor }).waitFor()
    assert.equal(await cards.filter({ hasText: one.actor }).count(), 0)
    assert.match(await cards.filter({ hasText: third.actor }).innerText(), /多人共提/)
    console.log("PASS closed sidebar, SPA, focus, privacy, duplicate, gap, safe area, close")
    const retract = (e) => ({ ...e, revision: 3, operation: "retract" })
    await publish(retract(two), retract(third))
    await until(async () => (await cards.count()) === 0, "retract")
    const kinds = ["normal", "person", "joint"]
    const labels = ["普通讨论", "重点关注", "多人共提"]
    for (let mask = 1; mask <= 7; mask++) {
      const selected = kinds.filter((_, i) => mask & (1 << i))
      await save({ types: selected })
      const event = signal(kinds)
      await publish(event)
      const card = cards.filter({ hasText: event.actor })
      await card.waitFor()
      assert((await card.innerText()).includes(labels[kinds.indexOf(selected.at(-1))]))
      await publish(retract(event))
    }
    await until(async () => (await cards.count()) === 0, "types")
    console.log("PASS seven type selections")
    // The page can embed the public resource, but only the bound frame should see data.
    await page.evaluate(
      (url) =>
        new Promise((resolve) => {
          const child = document.createElement("iframe")
          child.onload = () => {
            child.contentWindow.postMessage({ type: "toast-bind", key: "fixture" }, "*")
            resolve()
          }
          child.src = url
          child.id = "unbound"
          document.body.append(child)
        }),
      frameUrl,
    )
    const unbound = page.frames().find((f) => f.url() === frameUrl && f !== first)
    assert(unbound)
    const restricted = signal(["person"])
    await save({ types: ["normal"] })
    const ordinary = signal()
    await publish(restricted, ordinary)
    await cards.filter({ hasText: ordinary.actor }).waitFor()
    assert.equal(await cards.count(), 1)
    assert.equal(await unbound.locator("article").count(), 0)
    await page.locator("#unbound").evaluate((el) => el.remove())
    await save({ types: kinds })
    await acknowledged(ordinary)
    const navigation = []
    for (const site of sites.slice(1, 3)) {
      const other = await ctx.newPage()
      await other.goto("https://" + site + "/token/mock")
      const front = await ready(other)
      await until(() => !frame(page), "hidden tab retained its frame")
      const fresh = signal()
      await publish(fresh)
      const card = front.locator("article")
      await card.filter({ hasText: fresh.actor }).waitFor()
      assert.equal(await card.count(), 1)
      await card.getByRole("button", { name: "查看详情" }).click()
      await card.locator("code").filter({ hasText: fresh.ca }).waitFor()
      assert.equal(ctx.pages().length, 2)
      await other.screenshot({ path: join(out, site + ".png") })
      await acknowledged(fresh)
      const back = await ready(page)
      await until(() => !frame(other), "previous frame")
      const next = signal()
      await publish(next)
      await back.locator("article").filter({ hasText: next.actor }).waitFor()
      const articles=back.locator("article")
      assert.equal(await articles.count(), 1, JSON.stringify({site,expected:next.actor,actual:await articles.allInnerTexts()}))
      await acknowledged(next)
      navigation.push(site)
      await other.close()
    }
    const outside = await ctx.newPage()
    await outside.goto("https://example.invalid/")
    await outside.bringToFront()
    await until(() => !frame(page), "unsupported tab")
    const idle = await control({})
    const missed = signal()
    const withdrawn = signal()
    await publish(missed, withdrawn, retract(withdrawn))
    await until(async () => (await control({})) >= idle + 2, "background polling stopped")
    assert(!frame(page))
    assert(!frame(outside))
    await outside.close()
    const returned = await ready(page)
    await returned.locator("article").filter({ hasText: missed.actor }).waitFor()
    assert.equal(await returned.locator("article").count(), 1)
    await acknowledged(missed)
    const away = await ctx.newPage()
    await away.goto("https://example.invalid/")
    await until(() => !frame(page), "second departure")
    await away.close()
    const resumed = await ready(page)
    assert.equal(await resumed.locator("article").count(), 0)
    const recovered = signal()
    await control({ outageMs: 9000, events: [recovered] })
    await resumed.locator("article").filter({ hasText: recovered.actor }).waitFor({ timeout: 17000 })
    assert(Date.now() - recovered.receivedAtMs > 9000)
    await publish(retract(recovered))
    await until(async () => (await resumed.locator("article").count()) === 0, "withdraw after recovery")
    console.log("PASS background pull, return, retract, no duplicate and 503 recovery")
    const marker = signal()
    await publish(marker)
    await resumed.locator("article").filter({ hasText: marker.actor }).waitFor()
    assert.equal(await resumed.locator("article").count(), 1)
    await page.setViewportSize({ width: 360, height: 650 })
    await resumed.locator("button.fold").waitFor()
    await page.screenshot({ path: join(out, "narrow.png") })
    await page.setViewportSize({ width: 1440, height: 950 })
    await save({ enabled: false })
    await until(() => !frame(page), "disabled")
    const before = await control({})
    await publish(signal())
    await new Promise((resolve) => setTimeout(resolve, 5500))
    const disabledPulls = (await control({})) - before
    assert(!frame(page))
    assert.equal(disabledPulls, 0, "disabled event polling")
    console.log("PASS navigation, narrow, disable", navigation, { disabledPulls })
    fs.writeFileSync(join(out, "navigation.json"), JSON.stringify({ navigation, disabledPulls }, null, 2))
    await save({ enabled: true })
    const restored = await ready(page)
    const live = signal()
    await publish(live)
    const visible = restored.locator("article")
    await visible.filter({ hasText: live.actor }).waitFor()
    assert.equal(await visible.count(), 1)
    await publish(retract(live))
    await until(async () => (await visible.count()) === 0, "reenable")
    const matrix = []
    const times = []
    const widths = { compact: 298, standard: 356, large: 420 }
    await page.mouse.move(700, 470)
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme })
      for (const [size, width] of Object.entries(widths)) {
        for (const position of ["tl", "tc", "tr", "bl", "bc", "br"]) {
          for (const newest of ["top", "bottom"]) {
            await save({ size, position, newest, safe: false })
            const older = signal()
            await new Promise((resolve) => setTimeout(resolve, 3))
            const latest = signal()
            await publish(older, latest)
            // Sample layout during animation frames, avoiding Playwright locator retry delays.
            const snapshot = await restored.waitForFunction((actor) => {
              const nodes = [...document.querySelector("#cards > div").shadowRoot.querySelectorAll("article")]
              if (!nodes.some((node) => node.innerText.includes(actor) && node.offsetWidth)) return false
              return {
                at: Date.now(),
                rows: nodes
                  .map((node) => {
                    const rect = node.getBoundingClientRect()
                    return {
                      x: rect.x,
                      y: rect.y,
                      width: rect.width,
                      bottom: rect.bottom,
                      text: node.innerText,
                      bg: getComputedStyle(node).backgroundColor,
                    }
                  })
                  .sort((a, b) => a.y - b.y),
              }
            }, latest.actor)
            const observation = await snapshot.jsonValue()
            await snapshot.dispose()
            const rows = observation.rows
            const elapsed = observation.at - latest.receivedAtMs
            const info = { size, position, newest, colorScheme, elapsed, olderMs: observation.at - older.receivedAtMs }
            const label = JSON.stringify(info)
            assert.equal(rows.length, 2, label)
            assert(rows[0].text.includes(newest === "top" ? latest.actor : older.actor), label)
            assert(rows[1].text.includes(newest === "top" ? older.actor : latest.actor), label)
            const x = { l: 12, c: (1440 - width) / 2, r: 1440 - 12 - width }[position[1]]
            assert(
              rows.every((row) => row.width === width && Math.abs(row.x - x) < 1),
              label,
            )
            // Debot reserves its 96 px trading strip even without a DOM marker.
            const bottom = 950 - 96 - 12
            assert(Math.abs(position[0] === "t" ? rows[0].y - 12 : rows[1].bottom - bottom) < 1, label)
            assert.equal(rows[0].bg === "rgb(255, 255, 255)", colorScheme === "light", label)
            matrix.push(info)
            times.push(elapsed, info.olderMs)
            fs.writeFileSync(join(out, "matrix.json"), JSON.stringify(matrix, null, 2))
            if (position === "bc" && newest === "bottom")
              await page.screenshot({ path: join(out, size + "-" + colorScheme + ".png") })
            await publish(retract(older), retract(latest))
          }
        }
      }
    }
    times.sort((a, b) => a - b)
    const latency = {
      samples: times.length,
      batches: matrix.length,
      p50: times[Math.ceil(times.length * 0.5) - 1],
      p95: times[Math.ceil(times.length * 0.95) - 1],
      max: times.at(-1),
    }
    console.log("PASS geometry", latency)
    fs.writeFileSync(join(out, "latency.json"), JSON.stringify(latency, null, 2))
    assert(latency.p95 <= 2000)
    async function countPulls() {
      const start = await control({})
      await new Promise((resolve) => setTimeout(resolve, 5000))
      return (await control({})) - start
    }
    const single = await countPulls()
    const tabs = await Promise.all(Array.from({ length: 9 }, () => ctx.newPage()))
    await Promise.all(tabs.map((tab, i) => tab.goto("https://debot.ai/token/" + i)))
    const active = await ready(page)
    const check = signal()
    await publish(check)
    await active.locator("article").filter({ hasText: check.actor }).waitFor()
    const ten = await countPulls()
    assert(tabs.every((tab) => !frame(tab)))
    assert(single > 0 && single <= 6 && ten > 0 && ten <= 6)
    fs.writeFileSync(join(out, "subscriptions.json"), JSON.stringify({ single, ten, seconds: 5 }))
    console.log("PASS single/ten tabs", single, ten)
  } finally {
    await ctx.close()
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
