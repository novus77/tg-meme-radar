import assert from "node:assert/strict"
import {issue} from "./auth.js"
import {issueCode} from "./device.js"
import {receiver} from "./polling.js"

export async function checkReception({db,config,ctx,worker,page,wait,run,capture,origin,setUnavailable}) {
  Object.assign(config,{origin,polling:true})
  let status = 200
  const poll = await receiver(db, config, async method => {
    if (method === "getMe") return {id:1,is_bot:true,username:"test_bot",can_read_all_group_messages:true}
    if (method === "getWebhookInfo") return {url:""}
    assert.equal(method, "getUpdates")
    if (status !== 200) throw Object.assign(Error("fixture"), {status})
    return []
  })
  await ctx.route("https://**/*", route => route.fulfill({contentType:"text/html",body:"<!doctype html><title>local</title>"}))
  const ops = issue({db,config,now:Date.now()},{id:"ops",role:"admin"},"admin")
  const cookie = ops.headers.get("Set-Cookie").split(";")[0].split("=")
  await ctx.addCookies([{name:cookie[0],value:cookie[1],url:origin}])
  const admin = await ctx.newPage()
  await admin.goto(origin + "/admin")
  const host = await ctx.newPage()
  await host.goto("https://gmgn.ai/")
  await page.bringToFront()
  await page.goto(origin)
  await page.locator("#digits").fill(issueCode({db,user:{id:"u1"},config,now:Date.now()},"web"))
  await page.locator("#confirm").click()
  async function check(state,badge,opsCheck = true) {
    const started = Date.now()
    const selector = '.reception[data-state="' + state + '"]'
    await Promise.all([
      wait('!!document.querySelector(' + JSON.stringify(selector + ':not([hidden])') + ')'),
      page.locator(selector).waitFor({timeout:6500}),
    ])
    assert.equal(await page.locator(selector).innerText().then(s=>s.split("\n")[0]),await run('document.querySelector("#reception").firstChild.textContent'))
    assert(await run("document.documentElement.scrollWidth <= innerWidth"))
    if (opsCheck) {
      await admin.bringToFront()
      await admin.locator(selector).waitFor({timeout:10500})
      await page.bringToFront()
    }
    const read = () => worker.evaluate(()=>chrome.action.getBadgeText({}))
    for (let i=0;i<40 && await read()!==badge;i++) await Bun.sleep(100)
    assert.equal(await read(),badge)
    console.log(state, Date.now()-started, "ms including checks",badge || "no badge")
  }
  await check("connecting","",false)
  await poll()
  await check("online","")
  const evidence = Bun.env.RECEPTION_EVIDENCE
  if (evidence) await capture(evidence+"/侧栏正常.png")
  status = 503
  await assert.rejects(poll(),{status})
  await Bun.sleep(3200)
  await check("online","",false)
  assert.doesNotMatch(await page.locator(".reception").innerText(),/连续失败/)
  assert.equal(await run('document.querySelector("#reception").textContent.includes("连续失败")'),false)
  status = 200
  await poll()
  await Bun.sleep(2000)
  await check("online","",false)
  const start = Date.now()
  status = 429
  await assert.rejects(poll(),{status})
  await check("retrying","!",false)
  status = 503
  await assert.rejects(poll(),{status})
  await check("interrupted","!")
  while (Date.now() - start < 60000) {
    await Bun.sleep(Math.min(2000,60000-(Date.now()-start)))
    await assert.rejects(poll(),{status})
  }
  await check("interrupted","!",false)
  if (evidence) {
    const failures = "连续失败 " + config.reception.failures + " 次"
    await page.getByText(failures,{exact:false}).waitFor({timeout:4500})
    await wait('document.querySelector("#reception").textContent.includes("' + failures + '")')
    await page.screenshot({path:evidence+"/工作台收信中断.png"})
    await capture(evidence+"/侧栏收信中断.png")
  }
  console.log("simulated Telegram outage",Date.now()-start,"ms",config.reception.failures,"failures")
  status = 200
  await poll()
  await check("recovered","")
  if (evidence) await capture(evidence+"/侧栏收信恢复.png")
  await poll()
  await page.locator('.reception[data-state="online"]').waitFor({timeout:13000})
  await check("online","")
  await poll()
  setUnavailable(true)
  await check("unavailable","!")
  if (evidence) await page.screenshot({path:evidence+"/雷达服务不可用.png"})
  assert.equal(await run("rows.children.length"),0)
  assert.equal(await page.locator("#view").count(),0)
  assert.match(await worker.evaluate(()=>chrome.action.getTitle({})),/雷达服务/)
  setUnavailable(false)
  await poll()
  await check("online","")
  await wait('document.body.innerText.includes("陆遥") && rows.children.length>0')
  assert.equal(await page.locator("#view").count(),1)
  console.log("local service 503 and session recovery OK")
  status = 409
  await assert.rejects(poll(),{status})
  await check("stopped","!")
  assert.match(await admin.locator(".reception").innerText(),/冲突/)
  assert.doesNotMatch(await page.locator(".reception").innerText(),/冲突|fixture/)
  if (evidence) {
    await admin.bringToFront()
    await admin.locator(".reception").screenshot({path:evidence+"/管理员提示.png"})
  }
  await host.close()
  await Bun.sleep(500)
  assert.equal(await worker.evaluate(()=>chrome.action.getBadgeText({})),"")
  console.log("operator guidance and badge cleanup OK")
}
