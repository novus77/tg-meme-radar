import assert from "node:assert/strict"

const { chromium } = await import(Bun.env.PLAYWRIGHT_CORE)
const browser = await chromium.launch({
  executablePath: Bun.env.TEST_CHROME,
  args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
})
try {
  for (const width of [1440, 390]) await exercise(width)
} finally {
  await browser.close()
}

async function exercise(width) {
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width, height: 850 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  const origin = "http://127.0.0.1"
  const botUrl = "https://t.me/fixture_bot"
  const quota = { plan: "free", used: 0, limit: 3, remaining: 3 }
  const user = { id: "u", name: "测试", role: "user", accessVersion: "a", bot: true, market: true, quota }
  const item = { id: "s", chat_id: "c", name: "超长中文群名称".repeat(12), visibility: "private", allowed: true, verified: true, enabled: false, version: 4 }
  const devices = [{ id: "web", current: true, kind: "web" }, { id: "ext", kind: "extension", deviceName: "测试插件" }]
  const prefs = { chain: "all", window: 15, theme: "light" }
  const requests = []
  let logged = false
  let attempts = 0
  let conflict = true
  let intent
  const files = { "/assets/token.js":"token.js", "/assets/skins.js":"skins.js", "/assets/skins.css":"skins.css",
    "/assets/palette.css":"site/palette.css", "/assets/cat.webp":"site/cat.webp", "/assets/reception.js":"reception.js", "/assets/reception.css":"reception.css", "/": "desk.html", "/assets/desk.js": "desk.js", "/assets/desk.css": "desk.css" }

  // Serve every response in memory. No network fallback, even for the Bot link.
  await page.context().route("**/*", async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) {
      errors.push("external request")
      return route.abort()
    }
    if (files[url.pathname]) return route.fulfill({ path: import.meta.dir + "/web/" + files[url.pathname] })
    const path = url.pathname.slice(7)
    const method = req.method()
    const body = req.postDataJSON()
    const send = (json, status = 200, headers = {}) => route.fulfill({ json, status, headers })
    if (["POST","PUT"].includes(method) && !req.headers()["idempotency-key"]) errors.push("missing key")
    if (url.href.includes("01234567")) errors.push("code in URL")
    if (path === "/config") return send({ demo: false, botUrl })
    if (path === "/auth/code/exchange") {
      if (body.code !== "01234567" || body.target !== "web" || !body.deviceName) errors.push("wrong code payload")
      attempts++
      if (attempts === 1) return send({code:"CODE_INVALID"},422)
      if (attempts === 2) return send({code:"RATE_LIMITED"},429,{"Retry-After":"1"})
      if (attempts === 3) return route.abort()
      logged = true
      return route.abort()
    }
    if (!logged) return send({ code: "SESSION_EXPIRED" },401)
    if (path === "/me") return send(user)
    if (path === "/sources") return send({ items: [item,{...item,id:"s"}], quota, accessVersion: user.accessVersion })
    if (path === "/preferences") {
      if (method === "PATCH") Object.assign(prefs,body.prefs)
      return send({ prefs, version: 1 })
    }
    if (path === "/watchlists") return send({items:[]})
    if (path === "/signals") return send({ accessVersion:user.accessVersion, events:item.enabled ?
      [{ sourceId:"s",symbol:"TEST",at:Date.now(),sourceName:item.name,ca:"abc" }] : [] })
    if (path === "/group-intents") {
      requests.push(body.mode)
      intent = { intentId:"test",state:"pending",expiresAt:Date.now()+60000,botUrl:botUrl+"?start=test",nextAction:"open_bot" }
      return send(intent)
    }
    if (path === "/group-intents/test") {
      if (method === "DELETE") intent.state = "cancelled"
      return send(intent)
    }
    if (path === "/sources/s/monitor" && method === "PUT") {
      if (body.version !== item.version || body.enabled === item.enabled) errors.push("wrong monitor payload")
      item.version++
      if (conflict) {
        conflict = false
        return send({code:"VERSION_CONFLICT"},409)
      }
      item.enabled = body.enabled
      quota.used = item.enabled ? 3 : 2
      quota.remaining = 3 - quota.used
      user.accessVersion += "b"
      return send(item)
    }
    if (path === "/sources/s/verify") return send({ verified:false, state:"pending_challenge" })
    if (path === "/devices") return send({ items: devices })
    if (path === "/devices/ext" && method === "DELETE") {
      devices.pop()
      return send({})
    }
    errors.push(method+" "+path)
    return send({},404)
  })

  const by = action => page.locator('[data-do="'+action+'"]').first()
  const click = action => by(action).click()
  const see = value => page.getByText(value,{exact:false}).first().waitFor()
  const fit = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.goto(origin)
  const pin = page.locator("#digits")
  const submit = page.locator("#confirm")
  await pin.focus()
  await page.keyboard.insertText("0123 4567")
  assert(await page.locator(".digits:focus-within .cursor").isVisible())
  await pin.press("Backspace")
  assert(await submit.isDisabled())
  await pin.press("7")
  assert.equal(await pin.inputValue(),"01234567")
  await fit()
  await click("appearance")
  await pin.press("Enter")
  await see("绑定码无效")
  await pin.fill("01234567")
  await submit.click()
  await see("频繁")
  assert(await submit.isDisabled())
  await submit.click()
  await see("连接中断")
  assert.equal(await pin.inputValue(),"01234567")
  await pin.press("Enter")
  await see("个人监控额度")
  assert.equal(attempts,4)
  assert.equal(await page.locator("#digits").count(),0)
  assert.equal(await page.getByRole("switch").count(),1)
  assert(!/模拟|演示/.test(await page.locator("body").innerText()))
  await fit()
  await page.locator("#groupQuery").focus()
  await page.keyboard.press("Tab")
  assert(await by("filter:0").evaluate(button => button.matches(":focus-visible") && getComputedStyle(button).outlineStyle !== "none"))
  await click("theme")
  await page.locator("body.dark").waitFor()
  await page.locator("#groupQuery").fill("不存在")
  await see("没有匹配")
  await page.locator("#groupQuery").fill("中文")
  await click("filter:1")
  await see("没有匹配")
  await click("filter:0")
  await click("add")
  await click("pick:reuse")
  await by("cancel").waitFor()
  assert.equal(await page.locator('a[href*="start=test"]').count(),1)
  await click("cancel")
  await click("add")
  await click("pick:invite")
  await by("cancel").waitFor()
  Object.assign(intent,{state:"failed",reason:"BOT_UNAVAILABLE",nextAction:"retry"})
  await click("retry")
  await see("普通成员身份不符合")
  await click("dismiss")
  Object.assign(item,{ allowed:false, verified:false, nextAction:"verify", pauseReason:"MEMBER_EXPIRED" })
  await click("retry")
  await see("身份已过期")
  await click("verify:s")
  await page.locator(".item").filter({ hasText:"/verify" }).waitFor()
  Object.assign(item,{ allowed:true, verified:true, nextAction:"enable", pauseReason:null })
  await click("retry")
  await click("monitor:s:1")
  await see("状态已变化")
  await click("monitor:s:1")
  await see("TEST")
  await click("add")
  await see("额度已满")
  assert.deepEqual(requests,["reuse","invite"])
  await fit()
  await click("monitor:s:0")
  await see("还可添加 1 个群")
  if (width < 800) await click("menu")
  await click("page:4")
  await click("tab:2")
  await see("当前设备")
  await fit()
  page.once("dialog", dialog=>dialog.dismiss())
  await click("remove:ext")
  assert.equal(devices.length,2)
  page.once("dialog", dialog=>dialog.accept())
  await click("remove:ext")
  await by("remove:ext").waitFor({state:"detached"})
  assert(logged)
  logged = false
  await click("retry")
  await pin.waitFor()
  assert.equal(await page.locator("#view").count(),0)
  assert.deepEqual(errors,[])
  await page.close()
  console.log("通过",width,"绑定码、会话恢复、群聊、监控版本、额度、设备、主题与清屏")
}
