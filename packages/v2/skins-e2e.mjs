import assert from "node:assert/strict"
import {join} from "node:path"

export async function checkSkins({db, ctx, page, run, wait, panelRequest, cdp, sessionId, origin}) {
  const errors = []
  const testImage="https://cdn.dexscreener.com/isolated/"
  // The side panel is a separate Chrome target, outside Playwright's page routing.
  const avatar='<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="18" fill="#182236"/><path d="M11 12h17l-3 3H8zm-3 5h17l3 3H11zm3 5h17l-3 3H8z" fill="#61f7c9"/></svg>'
  cdp.on("Target.receivedMessageFromTarget",event=>{
    if(event.sessionId!==sessionId)return
    const data=JSON.parse(event.message)
    if(data.method!=="Fetch.requestPaused")return
    const req=data.params.request
    if(req.headers.Referer)errors.push("侧栏头像携带来源")
    panelRequest("Fetch.fulfillRequest",{
      requestId:data.params.requestId,responseCode:req.url.endsWith("missing")?404:200,
      responseHeaders:[{name:"Content-Type",value:"image/svg+xml"}],
      body:req.url.endsWith("missing") ? "" : Buffer.from(avatar).toString("base64"),
    }).catch(error=>errors.push(error.message))
  })
  await panelRequest("Fetch.enable",{patterns:[{urlPattern:testImage+"*",resourceType:"Image"}]})
  await ctx.route(testImage+"**",route=>{
    if (route.request().headers().referer) errors.push("头像请求携带来源")
    if (route.request().url().endsWith("missing")) return route.abort()
    return route.fulfill({contentType:"image/svg+xml",body:avatar})
  })
  db.run("UPDATE quotes SET icon=? WHERE symbol='SOL'",[testImage+"sol"])
  db.run("UPDATE quotes SET icon=? WHERE symbol='金豆'",[testImage+"missing"])
  const copy=async()=>{
    const expected=await run('rows.querySelector(".address button").title')
    await panelRequest("Emulation.setFocusEmulationEnabled",{enabled:true})
    await ctx.grantPermissions(["clipboard-read"],{origin})
    await panelRequest("Runtime.evaluate",{expression:'rows.querySelector(".address .icon").click()',userGesture:true})
    await wait('!document.querySelector("#copy-feedback").hidden')
    await panelRequest("Emulation.setFocusEmulationEnabled",{enabled:false})
    await page.bringToFront()
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expected)
    assert(!await run('!!rows.querySelector("code")'))
    console.log("full CA clipboard and list preserved OK")
  }
  ctx.setDefaultTimeout(7500)
  ctx.on("weberror", event => errors.push(event.error().message))
  ctx.on("response", res => {
    if (res.status() >= 400 && !res.url().includes("/api/") && !res.url().endsWith("favicon.ico")) {
      errors.push(res.status()+" "+res.url())
    }
  })
  async function assertStyle(){
    function read(){
      const css=getComputedStyle(document.body)
      const card=getComputedStyle(document.querySelector("#rows, #view .card"))
      return JSON.stringify([css.backgroundColor,css.color,css.fontFamily,css.fontSize,
        css.getPropertyValue("--accent").trim(),card.backgroundColor,card.borderRadius])
    }
    assert.deepEqual(JSON.parse(await run("("+read.toString()+")()")),JSON.parse(await page.evaluate(read)))
    await wait('!!rows.querySelector(".chainLabel") && !!rows.querySelector(\'[aria-label="复制 CA"]\')')
    assert(await run('document.documentElement.scrollWidth<=innerWidth'))
  }
  async function checkPanel(skin) {
    await wait('document.documentElement.dataset.skin === "'+skin+'" && rows.children.length > 0')
    assert(await run('document.documentElement.scrollWidth<=innerWidth'))
    if (!Bun.env.OUT) return
    const surface = await run('document.querySelectorAll("nav button")[1].classList.contains("on")') ? "-signals.png" : "-panel.png"
    const image = await panelRequest("Page.captureScreenshot",{format:"png"})
    await Bun.write(join(Bun.env.OUT,skin+surface),Buffer.from(image.data,"base64"))
  }
  const expectSkin = (tab,skin) => tab.locator('html[data-skin="'+skin+'"]').waitFor()
  async function choose(tab,skin) {
    await tab.locator(".skin-picker summary").click()
    await tab.locator('[data-skin-choice="'+skin+'"]').click()
  }
  async function fit(tab,width,name) {
    await tab.setViewportSize({width,height:width<500 ? 844 : 960})
    const layout = await tab.evaluate(() => {
      const button = document.querySelector(".skin-picker summary")
      const box = button?.getBoundingClientRect()
      return {
        overflow:document.documentElement.scrollWidth - innerWidth,
        clipped:box && (box.left<0 || box.right>innerWidth),
      }
    })
    assert(layout.overflow<=0 && !layout.clipped, name+" "+width+" "+JSON.stringify(layout))
    if (Bun.env.OUT) await tab.screenshot({path:join(Bun.env.OUT,name+"-"+width+".png")})
  }
  await page.goto(origin+"/?skin=invalid")
  await page.locator("#digits").waitFor()
  await expectSkin(page,"cat")
  await fit(page,1440,"login")
  await fit(page,390,"login")
  await page.evaluate(() => sessionStorage.setItem("radar.login.skin","blue"))
  await page.goto(origin)
  await expectSkin(page,"blue")
  assert.equal(new URL(page.url()).searchParams.get("skin"),"blue")
  await page.goto(origin)
  await expectSkin(page,"cat")
  for (const skin of ["cat","blue","scope"]) {
    await page.goto(origin+"/site/cat.html")
    if (skin !== "cat") {
      await page.locator(".skin-picker summary").click()
      await page.locator('.skin-list a[href="'+skin+'.html"]').click()
    }
    await checkPanel(skin)
    await page.locator(".navbtn").waitFor()
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim())
    assert.equal(accent,{cat:"#ff7527",scope:"#afff69",blue:"#1262f6"}[skin])
    assert.equal(await run('getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()'), accent)
    for (const width of [320,390,768,1440]) await fit(page,width,skin+"-site")
    await page.locator(".skin-picker summary").click()
    assert.equal(await page.locator(".skin-list a").count(),3)
    await page.keyboard.press("Escape")
    await page.locator(".navbtn").click()
    if (skin === "cat") await page.locator('[data-do="login:u1"]').click()
    await page.locator("#view .stat").first().waitFor()
    await expectSkin(page,skin)
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--accent").trim()), accent)
    await assertStyle()
    await fit(page,1440,skin+"-desk")
    await fit(page,390,skin+"-desk")
    await page.locator(".skin-picker summary").click()
    await fit(page,390,skin+"-picker")
    const menu = await page.locator(".skin-list").boundingBox()
    assert(menu.x >= 0 && menu.x+menu.width <= 390)
    await page.keyboard.press("Escape")
    await page.reload()
    await page.locator("#view .stat").first().waitFor()
    await expectSkin(page,skin)
    console.log("site → desk", skin)
  }
  assert.equal(db.query("SELECT count(*) n FROM prefs").get().n,0)
  await wait('!!rows.querySelector(".tokenPhoto.loaded")')
  await wait('!rows.querySelector(\'.tokenPhoto[src$="missing"]\')')
  await copy()
  await choose(page,"blue")
  await expectSkin(page,"blue")
  await page.goto(origin+"/?skin=scope")
  await page.locator("#view .stat").first().waitFor()
  await expectSkin(page,"blue")
  await checkPanel("blue")
  await run(`document.querySelector(".skin-picker summary").click();
    document.querySelector('[data-skin-choice="scope"]').click()`)
  await checkPanel("scope")
  await expectSkin(page,"scope")
  await page.setViewportSize({width:1440,height:960})
  await page.locator('[data-do="page:1"]').click()
  await page.locator("#view .address").first().waitFor()
  await fit(page,1440,"scope-feed")
  await run('document.querySelectorAll("nav button")[1].click()')
  await wait('document.querySelectorAll("nav button")[1].classList.contains("on") && !!rows.querySelector(".address")')
  assert(await run('rows.querySelector(".address button").title.length>=32 && rows.querySelector(".row").innerText.includes("市值")'))
  if(Bun.env.OUT){
    const image=await panelRequest("Page.captureScreenshot",{format:"png"})
    await Bun.write(join(Bun.env.OUT,"scope-signals.png"),Buffer.from(image.data,"base64"))
  }
  await copy()
  for (const skin of ["dark","light","cat","auto"]) {
    await choose(page,skin)
    const active=skin==="auto"?"scope":skin
    await expectSkin(page,active)
    await checkPanel(active)
    await assertStyle()
    await fit(page,1440,skin+"-feed")
  }
  await checkPanel("scope")
  await page.goto(origin)
  await page.locator("#view .stat").first().waitFor()
  await expectSkin(page,"cat")
  await checkPanel("cat")
  console.log("extension ↔ desk persisted preferences")
  await page.bringToFront()
  await page.goto(origin+"/site/blue.html")
  await page.locator('a[data-entry][href^="/admin"]').click()
  await page.getByText("以管理员 ops 登录").click()
  await page.locator(".stats").waitFor()
  await expectSkin(page,"blue")
  for (const skin of ["cat","scope","blue"]) {
    await choose(page,skin)
    await expectSkin(page,skin)
    for (const width of [320,390,1440]) await fit(page,width,skin+"-admin")
    await page.reload()
    await page.locator(".stats").waitFor()
    await expectSkin(page,skin)
  }
  assert.equal(JSON.parse(db.query("SELECT data FROM prefs WHERE user_id='u1'").get().data).theme,"auto")
  assert.deepEqual(errors,[])
  console.log("admin independent, 320–1440, no page errors")
}

export async function checkGuestSkins({db,page,ctx,wait,run,panelRequest,origin}) {
  const failures=[]
  await page.setViewportSize({width:1084,height:760})
  await run('digits.value="123";digits.dispatchEvent(new Event("input"))')
  for (const skin of ["blue","scope","cat"]) {
    await page.goto(origin+"/?skin="+skin)
    await page.locator("#digits").fill("5678")
    await page.bringToFront()
    await Bun.sleep(1900)
    const actual=await run("document.documentElement.dataset.skin")
    if(actual!==skin) failures.push(skin+" → "+actual)
    assert.equal(await run("digits.value"),"123")
  }
  assert.deepEqual(failures,[],"未绑定时不能固定显示默认皮肤")
  const match=async skin=>{
    await page.locator('html[data-skin="'+skin+'"]').waitFor({timeout:5500})
    await wait('document.documentElement.dataset.skin==="'+skin+'"')
    assert.equal(await page.locator("#digits").inputValue(),"5678")
    assert.equal(await run("digits.value"),"123")
  }
  await page.locator('[data-do="appearance"]').click()
  await match("dark")
  for (const skin of ["light","scope","blue","cat","dark","auto"]) {
    await run('document.querySelector(".skin-picker summary").click();document.querySelector(\'[data-skin-choice="'+skin+'"]\').click()')
    await match(skin==="auto"?"cat":skin)
    if(Bun.env.OUT) {
      await page.screenshot({path:join(Bun.env.OUT,skin+"-guest.png")})
      const image=await panelRequest("Page.captureScreenshot",{format:"png"})
      await Bun.write(join(Bun.env.OUT,skin+"-unbound.png"),Buffer.from(image.data,"base64"))
    }
  }
  await page.locator('.skin-picker summary').click()
  await page.locator('[data-skin-choice="scope"]').click()
  await match("scope")
  assert.equal(db.query("SELECT count(*) n FROM prefs").get().n,0)
  assert.equal(db.query("SELECT count(*) n FROM sessions").get().n,0)
  const other=await ctx.newPage()
  await other.goto("about:blank")
  await other.bringToFront()
  await wait("document.documentElement.dataset.skin==='cat'")
  await other.close()
  await page.bringToFront()
  await match("scope")
  console.log("guest two-way skins, no account writes, input and tab isolation OK")
}
