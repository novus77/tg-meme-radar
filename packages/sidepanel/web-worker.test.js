import { expect, test } from "bun:test"
import { canConfigure, frameBatch, freshEvents, hostSite, matchesFrame, preferenceReply } from "./web-worker.js"
import manifest from "./manifest.json"

const id = "a".repeat(32)
const origin = "chrome-extension://" + id
const host = {
  id,
  tab: { id: 1, windowId: 9 },
  frameId: 0,
  documentId: "top",
  documentLifecycle: "active",
  origin: "https://debot.ai",
  url: "https://debot.ai/token/sol/example",
}
const child = { ...host, frameId: 3, documentId: "child", origin, url: origin + "/web-frame.html" }

test("only exact HTTPS top documents can subscribe", () => {
  const sites = manifest.content_scripts[0].matches.map((pattern) => {
    const url = pattern.slice(0, -1)
    return hostSite({ ...host, origin: new URL(url).origin, url }, id)
  })
  expect(sites).toEqual(["debot", "gmgn", "dex"])
  for (const change of [
    { frameId: 2 },
    { documentLifecycle: "cached" },
    { id: "other" },
    { documentId: "" },
    { url: "https://debot.ai.example/" },
    { origin: "http://debot.ai" },
  ])
    expect(hostSite({ ...host, ...change }, id)).toBeUndefined()
})

test("only the extension frame in the same window and tab can attempt pairing", () => {
  expect(manifest.web_accessible_resources).toEqual([
    { matches: manifest.content_scripts[0].matches, resources: ["web-frame.html"] },
  ])
  expect(matchesFrame(host, child, id)).toBe(true)
  for (const change of [
    { frameId: 0 },
    { id: "other" },
    { url: child.url + "?key=x" },
    { origin: host.origin },
    { tab: { id: 2, windowId: 9 } },
    { tab: { id: 1, windowId: 8 } },
  ])
    expect(matchesFrame(host, { ...child, ...change }, id)).toBe(false)
})

test("settings require a side panel outside a web tab", () => {
  const panel = { id, url: origin + "/side.html" }
  expect(canConfigure(panel, id)).toBe(true)
  for (const sender of [host, child, { ...panel, tab: host.tab }, { ...panel, id: "other" }])
    expect(canConfigure(sender, id)).toBe(false)
})

test("late quotes never introduce historical cards, revisions and retractions stay ordered", () => {
  const seen = new Map()
  const first = { eventId: "a", revision: 1, operation: "upsert", receivedAtMs: 100 }
  const quote = { ...first, revision: 2 }
  const retract = { ...first, revision: 3, operation: "retract" }
  expect(freshEvents(seen, { events: [quote, retract] }, 200)).toEqual([])
  expect(freshEvents(seen, { events: [first, first] }, 200)).toEqual([first])
  expect(freshEvents(seen, { events: [quote, first, retract, quote] }, 9000)).toEqual([quote, retract])
  expect(freshEvents(seen, { reset: true, events: [first] }, 9000)).toEqual([])
  expect(freshEvents(seen, { events: [first, quote] }, 9000)).toEqual([])
})

test("only explicit settings capability survives load and save", () => {
  const legacy = { version: 7, prefs: { enabled: true } }
  expect(preferenceReply(legacy)).toStrictEqual(legacy)
  expect(preferenceReply({ ...legacy, dockingV1: "true" })).toStrictEqual(legacy)
  const modern = { ...legacy, dockingV1: true }
  expect(preferenceReply({ ...modern, unrelated: 1 })).toStrictEqual(modern)
})

test("frame batches preserve legacy behavior and use the verified site", () => {
  const legacy = { prefs: {}, events: [] }
  expect(frameBatch(legacy, "gmgn")).toBe(legacy)
  const batch = { prefs: { docking: {} }, events: [] }
  const empty = { site: "dex", chain: null, anchor: null, avoid: [], bottom: false }
  expect(frameBatch(batch, "dex").context).toEqual(empty)
  const context = { ...empty, chain: "ethereum", bottom: true, anchor: { x: 10, y: 600, width: 320, height: 72 } }
  expect(frameBatch(batch, "debot", { ...context, extra: "ignore" })).toEqual({
    ...batch, context: { ...context, site: "debot" },
  })
})

test.skipIf(!process.env.PLAYWRIGHT_CORE)("host measures only visible site structures and invalidates old anchors", async () => {
  const { chromium } = require(process.env.PLAYWRIGHT_CORE)
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, headless: true })
  try {
    const source = await Bun.file(new URL("./web-host.js", import.meta.url)).text()
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<body></body>" }))
    for (const site of ["gmgn", "debot"]) {
      await page.goto("http://127.0.0.1/")
      await page.setContent(`
        <style>div {position:fixed;left:450px;top:20px;width:320px;height:70px}</style>
        <div role="alert">unrelated</div>
        <div data-native-toast style="display:none">hidden</div>
        <div data-native-toast style="top:110px">private</div>
        <div data-native-toast>private</div>
        <div data-trade-panel style="left:950px;height:500px">private</div>`)
      await page.evaluate(({ site, source }) => {
        const messages = []
        const port = {
          onMessage: { addListener: (listener) => { window.receive = listener } },
          onDisconnect: { addListener() {} },
          postMessage: (message) => {
            if (message.type === "context") messages.push(message.context)
          },
        }
        window.samples = messages
        window.panel = new URL("https://" + site + ".ai/trenches?chain=bsc")
        const runtime = { id: "test", connect: () => port, getURL: () => location.origin + "/frame" }
        new Function("chrome", "location", source)({ runtime }, window.panel)
        window.receive({ type: "mount", key: "local" })
      }, { source, site })
      const latest = () => page.evaluate(() => window.samples.at(-1))
      await page.waitForFunction(() => window.samples.at(-1)?.anchor)
      const top = { x: 450, y: 20, width: 320, height: 70 }
      expect(await latest()).toEqual({
        chain: "bsc", anchor: top, bottom: false,
        avoid: [{ x: 950, y: 20, width: 250, height: 500 }, { ...top, y: 110 }, top],
      })
      await page.locator("[data-native-toast]").evaluateAll((nodes) => nodes.forEach((node) => node.remove()))
      await page.waitForFunction(() => window.samples.at(-1).avoid.length === 1)
      expect((await latest()).anchor).toBeNull()
      await page.evaluate(() => {
        document.body.insertAdjacentHTML("beforeend",
          '<aside style="position:fixed;top:31px;left:418px;width:364px;height:77px"><img><button>×</button></aside>')
      })
      await page.waitForFunction(() => window.samples.at(-1).anchor?.y === 31)
      await page.locator("aside").evaluate(node => node.style.top = "16px")
      await page.waitForFunction(() => window.samples.at(-1).anchor?.y === 16)
      await page.locator("aside").evaluate(node => node.remove())
      await page.waitForFunction(() => !window.samples.at(-1).anchor)
      await page.setViewportSize({ width: 1100, height: 800 })
      await page.waitForFunction(() => !window.samples.at(-1).anchor)
      await page.evaluate((site) => {
        window.panel.pathname = site === "gmgn" ? "/sol/token/example" : "/token/sol/example"
        window.panel.search = ""
        document.body.insertAdjacentHTML("beforeend", '<section data-placement="bottom"><div data-native-toast style="top:700px"></div><div data-native-toast style="top:600px"></div></section>')
      }, site)
      await page.waitForFunction(() => window.samples.at(-1).bottom)
      expect((await latest()).chain).toBe("solana")
      expect((await latest()).anchor.y).toBe(700)
      await page.evaluate(() => {
        document.querySelector("section").remove()
        window.panel.search = "?chain=eth"
      })
      await page.waitForFunction(() => window.samples.at(-1).chain === null)
      expect((await latest()).anchor).toBeNull()
      await page.evaluate(() => { window.panel.pathname = "/trenches" })
      await page.waitForFunction(() => window.samples.at(-1).chain === "ethereum")
      await page.evaluate(() => window.receive({ type: "remove" }))
      await page.setViewportSize({ width: 1200, height: 800 })
    }
  } finally {
    await browser.close()
  }
}, 15000)

test("background delivery waits for a frame, expires, coalesces and doesn't repeat after switching", async () => {
  const { deliveryQueue } = await import("./web-worker.js")
  const queue = deliveryQueue()
  const first = { eventId: "a", revision: 1, operation: "upsert", receivedAtMs: 100 }
  const quote = { ...first, revision: 2 }
  queue.add([first, quote, { ...first, eventId: "b" }, { ...quote, eventId: "b", operation: "retract" }], 100)
  expect(queue.read(30100)).toEqual([quote])
  queue.ack([quote])
  expect(queue.read(30100)).toEqual([])
  queue.add([{ ...first, eventId: "c" }], 30101)
  expect(queue.read(30101)).toEqual([])
  queue.add([first], 101)
  queue.clear()
  expect(queue.read(102)).toEqual([])
})
