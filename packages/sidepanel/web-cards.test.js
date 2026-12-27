import { expect, test } from "bun:test"
import { cardLayout, cardState } from "./web-cards.js"

const types = ["normal", "person", "joint"]
const prefs = {
  enabled: true, sites: ["desk"], types, size: "standard", position: "tr", safe: true,
  newest: "top", max: 3, seconds: 8, merge: true, sound: false,
}
const now = Date.now()
function event(id, fields = {}) {
  return {
    eventId: String(id), operation: "upsert", revision: 1, eligible: ["normal"],
    receivedAtMs: now, sentAtMs: now, chain: "bsc", ca: "0x" + "a".repeat(40),
    actor: "<img src=x>", group: "示例群", counts: { people: null, groups: 1, mentions: 1 },
    quote: null, ...fields,
  }
}
function batch(events, options = {}) {
  return { session: "A", reset: false, events, prefs: { ...prefs, ...options } }
}

test("seven intersections, delayed joint qualification and downgrade", () => {
  for (const mask of [1, 2, 3, 4, 5, 6, 7]) {
    const state = cardState()
    const selected = types.filter((_, i) => mask & (1 << i))
    state.update(batch([event(1, { eligible: types })], { types: selected }), now)
    expect(state.cards[0].rank).toBe(types.indexOf(selected.at(-1)))
  }
  const state = cardState()
  state.update(batch([event(1)], { types: ["joint"] }), now)
  expect(state.cards).toHaveLength(0)
  state.update(batch([event(1, { revision: 2, eligible: types })], { types: ["joint"] }), now + 10000)
  expect(state.cards[0].rank).toBe(2)
  state.update(batch([event(1, { revision: 3 })], { types: ["joint"] }), now + 10000)
  expect(state.cards).toHaveLength(0)
})

test("dedup, quote revision, upgrade, closure and fresh mention with merging disabled", () => {
  const state = cardState()
  const push = events => state.update(batch(events, { merge: false }), now)
  push([event(1), event(1), event(2)])
  expect(state.cards).toHaveLength(2)
  const card = state.cards.find(c => c.latest.eventId === "1")
  card.ring = false
  card.left = 1200
  push([event(1, { revision: 2, quote: { symbol: "ABC" } }), event(1)])
  expect(card.latest.quote.symbol).toBe("ABC")
  expect(card.events).toHaveLength(1)
  expect(card.left).toBe(1200)
  expect(card.ring).toBe(false)
  push([event(1, { revision: 3, eligible: types })])
  expect(card.ring).toBe(true)
  state.dismiss(card)
  push([event(1, { revision: 4 })])
  expect(state.cards).toHaveLength(1)
  push([event(3)])
  expect(state.cards).toHaveLength(2)
})

test("pending IDs resolve independently, EVM case folds within chain, withdrawal restores source", () => {
  const state = cardState()
  state.update(batch([event(1, { chain: null }), event(2, { chain: null }), event(3, { chain: "ethereum" })]), now)
  expect(state.cards).toHaveLength(3)
  state.update(batch([event(1, { revision: 2 }), event(2, {
    revision: 2, receivedAtMs: now + 1, ca: "0x" + "A".repeat(40), eligible: types,
  })]), now)
  expect(state.cards).toHaveLength(2)
  expect(state.cards[0].rank).toBe(2)
  state.update(batch([event(2, { revision: 3, operation: "retract" })]), now)
  expect(state.cards.find(c => c.latest.chain === "bsc").latest.eventId).toBe("1")
  state.update(batch([event(4, { chain: "solana", ca: "Aa" }), event(5, { chain: "solana", ca: "aa" })], { max: 4 }), now)
  expect(state.cards).toHaveLength(4)
})

test("rolling window, stale events, reset, disabled and session transition", () => {
  const state = cardState()
  for (const offset of [0, 30000, 60000, 90001]) {
    state.update(batch([event(offset, { receivedAtMs: now + offset })], { seconds: 0 }), now + offset)
  }
  expect(state.cards.map(c => c.events.length)).toEqual([1, 3])
  state.update({ ...batch([event(6)]), reset: true }, now)
  expect(state.cards).toHaveLength(0)
  state.update(batch([event(7)]), now + 8001)
  expect(state.cards).toHaveLength(0)
  state.update(batch([event(8)]), now)
  state.update({ ...batch([event(8)]), session: "B" }, now)
  expect(state.cards).toHaveLength(1)
  state.update(batch([event(9)], { enabled: false }), now)
  expect(state.cards).toHaveLength(0)
})

test("100-event burst respects interaction, priority and capacity", () => {
  const state = cardState()
  state.update(batch([event(1)]), now)
  state.cards[0].expanded = true
  state.update(batch(Array.from({ length: 100 }, (_, i) => event(i + 2, {
    eligible: i === 0 ? types : ["normal"], receivedAtMs: now + i,
  })), { merge: false }), now)
  expect(state.cards.map(c => c.latest.eventId)).toEqual(["101", "2", "1"])
  state.cards.forEach(c => { c.hover = true })
  state.update(batch([event(102)], { merge: false }), now)
  expect(state.folded).toBe(1)
  expect(state.cards).toHaveLength(3)
})

// Optional isolated renderer coverage using the same PLAYWRIGHT_CORE / TEST_CHROME as market.mv3.cjs.
test.skipIf(!process.env.PLAYWRIGHT_CORE)("real DOM, positioning, transparency, details, expiry and cleanup", async () => {
  const { chromium } = require(process.env.PLAYWRIGHT_CORE)
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    page.setDefaultTimeout(2000)
    await page.clock.install({ time: new Date(now) })
    await page.setContent('<input autofocus><div id="cards" style="position:fixed;inset:0"></div>')
    await page.addScriptTag({ type: "module", content: await Bun.file(import.meta.dir + "/web-cards.js").text() + `
      const target = document.querySelector("#cards")
      window.addEventListener("toast-bounds", e => window.rects = e.detail)
      window.cards = mountCards(target, (chain, ca) => window.opened = [chain, ca])
      document.querySelector("input").focus()
    ` })
    await page.waitForFunction(() => window.cards)
    const update = data => page.evaluate(value => window.cards.update(value), data)
    const events = [event(1), event(2, { receivedAtMs: now + 1, chain: null, actor: "新成员" })]
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme })
      for (const [size, width] of Object.entries({ compact: 298, standard: 356, large: 420 })) {
        for (const position of ["tl", "tc", "tr", "bl", "bc", "br"]) {
          for (const newest of ["top", "bottom"]) {
            await update(batch(events, { size, position, newest, seconds: 0 }))
            const result = await page.evaluate(() => {
              const root = document.querySelector("#cards").firstChild.shadowRoot
              const items = Array.from(root.querySelectorAll("article")).sort((a, b) =>
                a.getBoundingClientRect().top - b.getBoundingClientRect().top)
              const rects = window.rects.slice().sort((a, b) => a.y - b.y)
              const first = rects[0]
              return {
                rects, actor: items[0].querySelector(".source").textContent,
                gap: document.elementFromPoint(first.x + 20, first.y + first.height + 4).tagName,
                focus: document.activeElement.tagName, images: root.querySelectorAll("img").length,
              }
            })
            expect(result.rects).toHaveLength(2)
            const first = result.rects[0]
            const last = result.rects[1]
            expect(first.width).toBe(width)
            expect(first.x).toBe({ l: 12, c: (840 - width) / 2, r: 828 - width }[position[1]])
            expect(position[0] === "t" ? first.y : last.y + last.height).toBe(position[0] === "t" ? 12 : 788)
            expect(result.actor.startsWith("新成员")).toBe(newest === "top")
            expect(result.gap).not.toBe("DIV")
            expect(result.focus).toBe("INPUT")
            expect(result.images).toBe(0)
          }
        }
      }
    }
    const pending = page.locator("article").filter({ hasText: "链待确认" })
    await pending.locator(".detail").click()
    expect(await pending.locator(".jump").isDisabled()).toBe(true)
    await page.keyboard.press("Escape")
    expect(await pending.locator("aside").isVisible()).toBe(false)
    const known = page.locator("article").filter({ hasText: "BSC" })
    await known.locator(".copy").click()
    expect(await known.locator("code").innerText()).toBe(event(1).ca)
    await known.locator(".jump").click()
    expect(await page.evaluate(() => window.opened)).toEqual(["bsc", event(1).ca])
    await page.setViewportSize({ width: 350, height: 600 })
    await page.locator(".fold").click()
    expect(await page.locator("article:visible").count()).toBe(1)
    await page.setViewportSize({ width: 1200, height: 800 })
    await update({ reset: true, events: [], prefs: { enabled: false } })
    expect(await page.evaluate(() => window.rects)).toEqual([])
    await update(batch([event(3)], { seconds: 5 }))
    await page.locator("article").hover()
    await page.clock.fastForward(5200)
    expect(await page.locator("article").count()).toBe(1)
    await page.mouse.move(30, 30)
    await page.clock.fastForward(5200)
    expect(await page.locator("article").count()).toBe(0)
    await page.evaluate(() => window.cards.destroy())
    expect(await page.evaluate(() => window.rects)).toEqual([])
  } finally {
    await browser.close()
  }
}, 30000)

test("equal timestamps preserve latest source across quote updates", () => {
  const state = cardState()
  state.update(batch([event(1), event(2)]), now)
  state.update(batch([event(2, { revision: 2, quote: { symbol: "AAA" } })]), now)
  expect(state.cards[0].latest.eventId).toBe("2")
  expect(state.cards[0].latest.quote.symbol).toBe("AAA")
  state.update({ reset: true })
  expect(state.cards).toHaveLength(0)
})

const profile = { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" }
const context = {
  site: "gmgn", chain: "bsc", anchor: { x: 400, y: 80, width: 329, height: 70 }, avoid: [], bottom: false,
}

test("trade footers stay outside fallback cards, bottom anchors and folded reminders", () => {
  for (const site of ["gmgn", "debot"]) {
    const settings = { ...prefs, position: "bc", docking: { [site]: profile } }
    const place = (height, anchor = null) => cardLayout(1200, height, settings, { site, anchor, avoid: [], bottom: true })
    expect(place(800)).toMatchObject({ edge: 692, bottom: true, width: 268 })
    expect(place(800, { ...context.anchor, y: 720 })).toMatchObject({ edge: 704, width: 268 })
    expect(place(150)).toMatchObject({ pill: true })
    expect(place(120)).toBeUndefined()
  }
  expect(cardLayout(1200, 800, { ...prefs, position: "bc" }, { site: "dex", avoid: [] }).edge).toBe(788)
})

test("docking prioritizes selected size, checks obstacles, clamps height and falls back safely", () => {
  const place = (options = {}, change = {}, width = 1200) => cardLayout(width, 800,
    { ...prefs, docking: { gmgn: { ...profile, ...options } } }, { ...context, ...change })
  expect(place()).toMatchObject({ x: 124, edge: 80, width: 268, unit: 70 })
  expect(place({ side: "auto", gap: 12 })).toMatchObject({ x: 741 })
  expect(place({ side: "right", gap: 4 })).toMatchObject({ x: 733 })
  const avoid = [{ x: 0, y: 60, width: 110, height: 240 }]
  expect(place({ width: "match" }, { avoid })).toMatchObject({ x: 737, width: 329 })
  expect(place({ width: "match" }, { avoid }, 990)).toMatchObject({ x: 124, width: 268 })
  expect(place({}, { anchor: { ...context.anchor, height: 220 }, bottom: true })).toMatchObject({ edge: 300, unit: 76 })
  expect(place({}, { anchor: { ...context.anchor, height: 40 } }).unit).toBe(56)
  expect(place({}, { anchor: null })).toMatchObject({ x: 12, edge: 12 })
  for (const site of ["gmgn", "debot"]) {
    const settings = { ...prefs, docking: { [site]: profile } }
    const native = { x: 634, y: site === "gmgn" ? 16 : 31, width: 365, height: 77 }
    const fallback = cardLayout(1633, 840, settings, { site, anchor: null, avoid: [] })
    expect(fallback.x + fallback.width).toBeLessThanOrEqual(native.x - 8)
    const slot = cardLayout(1633, 840, settings, { site, anchor: native, avoid: [native] })
    expect(slot).toMatchObject({ x: 358, edge: native.y, width: 268 })
  }
  expect(place({}, { anchor: { ...context.anchor, x: 50 } }, 450).pill).toBe(true)
  expect(place({}, { avoid: [{ x: 0, y: 0, width: 1200, height: 800 }] })).toBeUndefined()
})

test.skipIf(!process.env.PLAYWRIGHT_CORE)("docking in iframe coordinates and scaled local preview", async () => {
  const { chromium } = require(process.env.PLAYWRIGHT_CORE)
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, headless: true })
  try {
    for (const preview of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
      page.setDefaultTimeout(2000)
      await page.clock.install({ time: new Date(now) })
      await page.setContent('<input autofocus><div id="cards" ' + (preview ? 'data-preview style="position:relative;width:1200px;height:800px;transform:scale(.5);transform-origin:0 0"' : '') + '></div>')
      await page.addScriptTag({ type: "module", content: await Bun.file(import.meta.dir + "/web-cards.js").text() + `
        window.addEventListener("toast-bounds", e => window.rects = e.detail)
        window.cards = mountCards(document.querySelector("#cards"), (...args) => window.opened = args)
      ` })
      await page.waitForFunction(() => window.cards)
      const site = preview ? "debot" : "gmgn"
      const update = (events = [], options = {}, change = {}) => page.evaluate(data => window.cards.update(data), {
        ...batch(events, { docking: { [site]: { ...profile, ...options } } }), context: { ...context, site, ...change },
      })
      const actor = "名字很长".repeat(20)
      const quote = { symbol: "TOKEN".repeat(10), observedAtMs: now, cap: 126000 }
      await update([event(1, { chain: "solana", actor, quote })])
      const el = page.locator("article")
      const rect = () => el.evaluate(node => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight])
      expect(await rect()).toEqual([124, 80, 268, 70])
      expect(await el.locator(".chain").innerText()).toBe("SOL")
      expect(await el.locator("strong").innerText()).toBe("1 次")
      expect(await el.locator(".avatar").evaluate(node => [node.offsetWidth, node.offsetHeight])).toEqual([35, 35])
      expect(await el.locator(".avatar img").isVisible()).toBe(false)
      expect(await el.locator(".avatar").innerText()).toContain("T")
      expect(await el.locator(".copy").innerText()).toBe("0xaa…aaaa")
      expect(await el.locator(".line").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      expect(await el.locator(".quote").isVisible()).toBe(false)
      expect(await page.evaluate(() => window.rects?.length)).toBe(preview ? undefined : 1)
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme })
        for (const chain of ["bsc", "solana", "ethereum", null]) {
          await update([], {}, { chain })
          expect(await el.getAttribute("data-color")).toBe(chain)
          expect(await el.locator(".chain").innerText()).toBe("SOL")
          expect(await el.evaluate(node => getComputedStyle(node).backgroundImage !== "none")).toBe(!!chain)
        }
      }
      await update([], { background: "token", width: "match" })
      expect(await rect()).toEqual([63, 80, 329, 70])
      expect(await el.getAttribute("data-color")).toBe("solana")
      expect(await el.locator(".quote").innerText()).toBe("约 $126K")
      await el.locator(".detail").hover()
      await update([], { background: "native", side: "right" })
      expect(await el.getAttribute("data-color")).toBeNull()
      expect(await rect()).toEqual([63, 80, 329, 70])
      await el.locator(".detail").click()
      expect(await el.locator("aside").innerText()).toContain(actor)
      expect(await el.locator(".jump").isDisabled()).toBe(preview)
      if (!preview) {
        await el.locator(".jump").click()
        expect(await page.evaluate(() => window.opened)).toEqual(["solana", event(1).ca])
      }
      await page.keyboard.press("Escape")
      await page.mouse.move(0, 0)
      await page.locator("input").focus()
      await update([], { side: "right" }, { bottom: true, anchor: { ...context.anchor, height: 100 } })
      expect(await rect()).toEqual([737, 104, 268, 76])
      await update([], {}, { anchor: null })
      expect(await el.locator(".fallback").isVisible()).toBe(true)
      expect((await rect()).slice(2)).toEqual([268, 70])
      expect(await el.locator("footer").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await update([], {}, { avoid: [{ x: 0, y: 0, width: 1200, height: 800 }] })
      expect(await el.isVisible()).toBe(false)
      await update([event(2, { chain: null }), event(3), event(4, { chain: "ethereum" })])
      expect(await page.locator("article:visible").count()).toBe(3)
      expect(await page.locator(".fold").innerText()).toBe("另有 1 条")
      const second = page.locator("article:visible").filter({ hasText: "BSC" })
      await second.hover()
      const before = await second.boundingBox()
      await update([], { background: "token" }, { chain: "ethereum" })
      for (const item of await page.locator("article:visible").all()) {
        const chain = await item.locator(".chain").innerText()
        expect(await item.getAttribute("data-color")).toBe({ BSC: "bsc", ETH: "ethereum", "链待确认": null }[chain])
      }
      expect(await second.boundingBox()).toEqual(before)
      expect(await page.locator("article:visible").count()).toBe(3)
      await page.mouse.move(0, 0)
      await update([], {}, { anchor: { ...context.anchor, x: 100, width: 1000 } })
      expect(await page.locator(".fold").innerText()).toBe("◎ 4 条讨论")
      await page.close()
    }
  } finally {
    await browser.close()
  }
}, 30000)

test("site profiles stay clear of native notices and the order panel across viewport sizes", () => {
  for (const site of ["debot", "gmgn"])
    for (const width of [480, 760, 1024, 1280, 1440, 1920])
      for (const side of ["left", "right", "auto"])
        for (const size of ["compact", "match"])
          for (const gap of [4, 8, 12])
            for (const bottom of [false, true]) {
              const anchor = { x: (width - 329) / 2, y: bottom ? 716 : 14, width: 329, height: 70 }
              const panel = { x: width - 240, y: 0, width: 240, height: 800 }
              const docking = { [site]: { ...profile, side, width: size, gap } }
              const slot = cardLayout(width, 800, { ...prefs, docking }, { site, anchor, avoid: [panel], bottom })
              if (!slot || slot.pill) {
                expect(width).toBeLessThan(1024)
                continue
              }
              expect(slot.x).toBeGreaterThanOrEqual(0)
              expect(slot.x + slot.width).toBeLessThanOrEqual(panel.x)
              expect(Math.max(anchor.x - slot.x - slot.width, slot.x - anchor.x - anchor.width)).toBe(gap)
              expect(slot.edge).toBe(bottom ? 704 : 14)
              expect(slot.unit).toBe(70)
            }
})

test("only extension catch-up allows a fresh 30-second window", () => {
  const state = cardState()
  state.update(batch([event(1)]), now + 9000)
  expect(state.cards).toHaveLength(0)
  state.update({ ...batch([event(2)]), catchUp: true }, now + 30000)
  expect(state.cards[0].left).toBe(8000)
  state.update({ ...batch([event(3)], { merge: false }), catchUp: true }, now + 30001)
  expect(state.cards).toHaveLength(1)
})
