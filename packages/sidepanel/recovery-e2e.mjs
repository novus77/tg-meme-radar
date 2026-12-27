import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { createToastApi } from "../telegram/web-toast-api.ts"

const { chromium } = await import(process.env.PLAYWRIGHT_CORE)
const dir = await mkdtemp("/tmp/radar-recovery-")
const extension = await Bun.file(import.meta.dir + "/manifest.json").json()
const bundle = dir + "/Meme雷达-Chrome侧栏-V" + extension.version
const origin = "http://127.0.0.1:3766"
const profile = { mode:"follow", side:"left", width:"compact", gap:8, background:"panel" }
const prefs = { enabled:true, sites:["gmgn","debot"], types:["normal"], size:"compact", position:"tr", safe:true,
  newest:"top", max:1, docking:{gmgn:profile,debot:profile}, seconds:0, merge:true, sound:false }
await Bun.write(dir + "/web-toast-preferences.json", JSON.stringify({version:1,prefs}))
assert.equal(Bun.spawnSync(["bun","package.js",dir], {cwd:import.meta.dir}).exitCode, 0)
const ctx = await chromium.launchPersistentContext("", {
  headless:!Bun.argv.includes("--windows"), executablePath:process.env.TEST_CHROME,
  args:["--disable-extensions-except="+bundle,"--load-extension="+bundle,"--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]
})
let server
try {
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker",{timeout:10000})
  const api = createToastApi(dir,origin,new URL(worker.url()).hostname)
  let offline = false
  let failures = 0
  server = Bun.serve({hostname:"127.0.0.1",port:3766,fetch(req) {
    if (offline) {
      failures++
      return new Response(null,{status:503})
    }
    return api.route(req)
  }})
  await ctx.route("https://**/*",route => route.fulfill({contentType:"text/html",body:"<!doctype html><title>local</title>"}))
  const gmgn = ctx.pages()[0]
  const debot = await ctx.newPage()
  await debot.goto("https://debot.ai/token/eth/test")
  await gmgn.goto("https://gmgn.ai/eth/token/test")
  const focus = page => worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({url})
    await chrome.tabs.update(tab.id,{active:true})
  },page.url())
  const frame = page => page.frames().find(item => item.url().endsWith("web-frame.html"))
  const mounted = async page => {
    for (let n=0;n<100;n++) {
      if (frame(page)) return frame(page).locator("article:visible")
      await Bun.sleep(100)
    }
    throw Error("Missing foreground frame on " + page.url())
  }
  function publish(symbol,age=0) {
    const now = Date.now()-age
    api.publish([{eventId:crypto.randomUUID(),revision:1,receivedAtMs:now,sentAtMs:now,chain:"ethereum",
      ca:"0x"+"a".repeat(40),eligible:["normal"],operation:"upsert",actor:"QA",group:"local",
      counts:{people:1,groups:1,mentions:1},quote:{symbol,cap:null,observedAtMs:now}}])
  }
  await focus(gmgn)
  const first = await mounted(gmgn)
  publish("SWITCH")
  await first.waitFor({timeout:5000})
  await focus(debot)
  const second = await mounted(debot)
  assert.match(await second.innerText({timeout:5000}),/SWITCH/)
  await Bun.sleep(1200)
  await focus(gmgn)
  const back = await mounted(gmgn)
  await Bun.sleep(1300)
  assert.equal(await back.count(),0)
  console.log("GMGN to Debot before confirmation, no duplicate on return OK")
  offline = true
  await Bun.sleep(2400)
  assert.ok(failures)
  publish("EXPIRED",31000)
  publish("RECOVER")
  offline = false
  assert.match(await back.innerText({timeout:9000}),/RECOVER/)
  await back.locator(".close").click()
  await focus(debot)
  const last = await mounted(debot)
  await Bun.sleep(1600)
  assert.equal(await last.count(),0)
  console.log("503 recovery, expiry and immediate dismissal OK")
  // Headless Chromium can report two focused windows simultaneously.
  if (Bun.argv.includes("--windows")) {
    const windows = await worker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url})
      const created = await chrome.windows.create({tabId:tab.id,focused:true})
      return [tab.windowId,created.id]
    },gmgn.url())
    const switchWindow = id => worker.evaluate(windowId => chrome.windows.update(windowId,{focused:true}),id)
    await switchWindow(windows[1])
    await Bun.sleep(1600)
    console.log("foreground",await worker.evaluate(async () => (await chrome.windows.getAll()).map(w => [w.id,w.focused])), windows)
    const front = await mounted(gmgn)
    publish("WINDOW")
    await front.waitFor({timeout:5000})
    await switchWindow(windows[0])
    console.log("transfer",await worker.evaluate(async () => (await chrome.windows.getAll()).map(w => [w.id,w.focused])))
    const recovered = await mounted(debot)
    assert.match(await recovered.innerText({timeout:5000}),/WINDOW/)
    await Bun.sleep(1300)
    await switchWindow(windows[1])
    const original = await mounted(gmgn)
    await Bun.sleep(1300)
    assert.equal(await original.count(),0)
    console.log("two Chrome windows: focus transfer, no duplicate on return OK")
  }
} finally {
  server?.stop(true)
  await ctx.close()
  await rm(dir,{recursive:true})
}
