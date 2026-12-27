import { expect, test } from "bun:test"
import { previewBatch } from "./web-settings.js"

test("preview is local, follows filters and uses distinct event IDs for the same CA", () => {
  const prefs = { enabled: false, types: ["person"] }
  const first = previewBatch(prefs, 0, "show")
  const next = previewBatch(prefs, first.cursor, "again")
  const burst = previewBatch(prefs, next.cursor, "burst")
  expect(prefs.enabled).toBe(false)
  expect(first.prefs.enabled).toBe(true)
  expect(first.events[0].ca).toBe(next.events[0].ca)
  expect(new Set(burst.events.map(item => item.ca)).size).toBe(5)
  const events = [...first.events, ...next.events, ...burst.events]
  expect(new Set(events.map(item => item.eventId)).size).toBe(events.length)
  expect(events.every(item => item.eligible.join() === "person")).toBe(true)
})

test("panel chain changes update context without replaying a token or advancing the cursor", () => {
  const prefs = { types: ["joint"] }
  expect(previewBatch(prefs, 0, "show")).not.toHaveProperty("context")
  for (const site of ["gmgn", "debot"]) {
    const context = { site, chain: "bsc", anchor: { x: 375, y: 32, width: 329, height: 70 }, avoid: [], bottom: false }
    const first = previewBatch(prefs, 0, "show", 1, context)
    expect(first.events[0].chain).toBe("ethereum")
    expect(first.context).toEqual(context)
    for (const chain of ["solana", "ethereum", null]) {
      const update = previewBatch(prefs, first.cursor, "context", 1, { ...context, chain })
      expect(update.events).toEqual([])
      expect(update.cursor).toBe(first.cursor)
      expect(update.context).toEqual({ ...context, chain })
    }
  }
})

// Optional isolated browser coverage, using the same Playwright path as acceptance scripts.
test.skipIf(!process.env.PLAYWRIGHT_CORE)("settings in a CSP dialog, conflict recovery and offline preview", async () => {
  const { chromium } = require(process.env.PLAYWRIGHT_CORE)
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME })
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 900 } })
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname
      if (["/web-settings.js", "/web-cards.js"].includes(path))
        return route.fulfill({ contentType: "text/javascript", body: await Bun.file(import.meta.dir + path).text() })
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'" },
        body: '<dialog><div id="root"></div></dialog>',
      })
    })
    await page.goto("https://preview.invalid/")
    await page.evaluate(async () => {
      const { mountSettings } = await import("/web-settings.js")
      const root = document.querySelector("#root")
      root.style.width = "420px"
      document.querySelector("dialog").showModal()
      const prefs = {
        enabled: false, sites: ["debot"], types: ["joint"], size: "compact", position: "br",
        safe: true, newest: "bottom", max: 2, seconds: 0, merge: true, sound: false,
      }
      let version = 2
      const panel = mountSettings(root, {
        load: async () => ({ version, prefs }),
        save: async settings => {
          if ("docking" in settings.prefs || settings.version !== version || !settings.prefs.enabled) throw Error("wrong payload")
          if (version++ === 2) return { error: "409" }
          return { version, prefs: settings.prefs }
        },
      })
      root.addEventListener("upgrade", () => {
        panel.destroy()
        root.style.width = "246px"
        const fixed = { mode: "fixed", background: "native", gap: 4, width: "match", side: "auto" }
        const current = { ...prefs, max: 4, docking: { gmgn: fixed, debot: fixed } }
        mountSettings(root, {
          load: async () => ({ version, prefs: current, dockingV1: true }),
          save: async settings => {
            root.dataset.payload = JSON.stringify(settings)
            return { version: ++version, prefs: settings.prefs, dockingV1: true }
          },
        })
      })
      root.addEventListener("offline", () => {
        panel.destroy()
        root.style.width = "270px"
        mountSettings(root, { load: async () => { throw Error("offline") } })
      })
    })
    const byId = id => page.locator("#" + id)
    await page.locator("article").first().waitFor({ timeout: 3000 })
    expect(await byId("docking").isVisible()).toBe(false)
    expect(await byId("simulation").isVisible()).toBe(false)
    expect(await page.locator("article").first().evaluate(el => el.offsetWidth)).toBe(298)
    expect(await page.locator("article").first().textContent()).toContain("演示 ·")
    await byId("again").click()
    expect(await page.locator("article").count()).toBe(1)
    await page.locator('[value="joint"]').click()
    expect(await page.getByRole("alert").textContent()).toContain("至少")
    for (const selection of [1, 3, 2, 6, 7, 5, 4]) {
      const types = page.locator('input[name="types"]')
      for (const index of [0, 1, 2]) {
        if (selection & (1 << index)) await types.nth(index).check()
      }
      for (const index of [0, 1, 2]) {
        if (!(selection & (1 << index))) await types.nth(index).uncheck()
      }
      expect(await page.locator("article").first().textContent()).toContain(
        selection & 1 ? "普通讨论" : selection & 2 ? "重点关注" : "多人共提",
      )
    }
    await page.locator('[name="enabled"]').click()
    await byId("save").click()
    expect(await byId("save").isDisabled()).toBe(true)
    expect(await byId("status").textContent()).toContain("重新载入")
    await byId("reload").click()
    await page.locator('[name="enabled"]').click()
    await byId("save").click()
    expect(await byId("status").textContent()).toBe("已保存")
    await byId("reset").click()
    await byId("cancel").click()
    expect(await page.locator('[name="enabled"]').isChecked()).toBe(true)
    await byId("root").dispatchEvent("offline")
    await byId("burst").click()
    await page.locator("article").first().waitFor({ timeout: 3000 })
    expect(await byId("save").isDisabled()).toBe(true)
    expect(await byId("root").evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true)
    await byId("root").dispatchEvent("upgrade")
    const choice = (key, value) => page.locator(`label:has(input[name="${key}"][value="${value}"])`)
    expect(await byId("follow").isVisible()).toBe(false)
    await byId("restore").click()
    const card = page.locator("article:visible").first()
    const alignment = async (left, gap, width) => {
      const native = await byId("native").boundingBox()
      const rect = await card.boundingBox()
      const scale = native.width / 329
      const distance = left ? native.x - rect.x - rect.width : rect.x - native.x - native.width
      expect(Math.abs(distance / scale - gap)).toBeLessThanOrEqual(2)
      expect(Math.abs((native.y - rect.y) / scale)).toBeLessThanOrEqual(2)
      expect(Math.abs(rect.width / scale - width)).toBeLessThanOrEqual(2)
    }
    await alignment(true, 8, 268)
    await choice("side", "right").click()
    await choice("gap", 12).click()
    await choice("background", "token").click()
    await choice("width", "match").click()
    await alignment(false, 12, 329)
    await choice("platform", "debot").click()
    expect(await byId("native").textContent()).toContain("Debot")
    expect(await byId("follow").isVisible()).toBe(false)
    await byId("restore").click()
    await byId("save").click()
    await alignment(true, 8, 268)
    const before = await card.boundingBox()
    for (const chain of ["solana", "ethereum", "", "bsc"]) {
      await byId("chain").selectOption(chain)
      expect(await card.getAttribute("data-color")).toBe(chain || null)
    }
    await page.locator('[name="missing"]').check()
    expect(await card.boundingBox()).toEqual(before)
    await page.locator('[name="missing"]').uncheck()
    const payload = await byId("root").evaluate(root => JSON.parse(root.dataset.payload))
    expect(payload.prefs.sites).toEqual(["debot"])
    expect(payload.prefs.max).toBe(4)
    expect(payload.prefs.docking).toEqual({
      gmgn: { mode: "follow", side: "right", width: "match", gap: 12, background: "token" },
      debot: { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" },
    })
    await choice("platform", "gmgn").click()
    await byId("restore").click()
    await byId("cancel").click()
    expect(await choice("gap", 12).locator("input").isChecked()).toBe(true)
    expect(await byId("native").textContent()).toContain("GMGN")
    await byId("burst").click()
    for (const chain of ["solana", "ethereum", "", "bsc"]) await byId("chain").selectOption(chain)
    const colors = await page.locator("article:visible").evaluateAll(items =>
      items.map(item => [item.querySelector(".chain").textContent, item.dataset.color]))
    expect(colors.length).toBeGreaterThan(1)
    for (const [label, color] of colors)
      expect(color).toBe({ ETH: "ethereum", BSC: "bsc", SOL: "solana" }[label])
    expect(new Set(colors.map(value => value[1])).size).toBe(3)
    await page.locator('[name="missing"]').check()
    expect(await byId("native").isVisible()).toBe(false)
    expect(await byId("root").evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true)
    await page.locator('[name="narrow"]').check()
    expect(await byId("stage").evaluate(el => el.offsetWidth)).toBe(480)
    expect(await byId("root").evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true)
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
}, 20000)
