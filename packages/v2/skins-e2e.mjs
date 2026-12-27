import assert from "node:assert/strict"
import {join} from "node:path"

export async function checkSkins({db, ctx, page, run, wait, panelRequest, origin}) {
  const errors = []
  ctx.setDefaultTimeout(7500)
  ctx.on("weberror", event => errors.push(event.error().message))
  ctx.on("response", res => {
    if (res.status() >= 400 && !res.url().includes("/api/") && !res.url().endsWith("favicon.ico")) {
      errors.push(res.status()+" "+res.url())
    }
  })
  async function checkPanel(skin) {
    await wait('document.documentElement.dataset.skin === "'+skin+'" && rows.children.length > 0')
    assert(await run('document.documentElement.scrollWidth<=innerWidth'))
    if (!Bun.env.OUT) return
    const image = await panelRequest("Page.captureScreenshot",{format:"png"})
    await Bun.write(join(Bun.env.OUT,skin+"-panel.png"),Buffer.from(image.data,"base64"))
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
  for (const skin of ["dark","light","cat","auto"]) {
    await choose(page,skin)
    await expectSkin(page,skin === "auto" ? "scope" : skin)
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
