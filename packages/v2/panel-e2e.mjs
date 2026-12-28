import {mkdtemp,rm} from "node:fs/promises"
import {build} from "./extension/build.js"
import {issueCode} from "./device.js"
import {openDb,seed,sample} from "./db.js"
import {createHandler} from "./server.js"
const {chromium}=await import(process.env.PLAYWRIGHT_CORE)
const manifest=await mkdtemp("/tmp/radar-panel-")
const db=openDb()
seed(db)
let count=0,ack=0,offline=false,unavailable=false
const trace=Bun.argv.includes("--trace-switch")?{batchAt:0}:null
const demo=Bun.argv.includes("--demo")
const marketLive=Bun.argv.includes("--market")
const config={demo,marketLive,codeSecret:crypto.randomUUID(),botUrl:"https://t.me/test_bot"}
const handler=createHandler(db,config)
const server=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req){
  if(unavailable && new URL(req.url).pathname.startsWith("/api/v2/"))
    return Response.json({error:"服务维护中"},{status:503})
  if(offline&&req.url.endsWith("/pull"))return new Response(null,{status:503})
  const response=await handler(req)
  if(!response.ok)console.log(new URL(req.url).pathname,response.status)
  if(req.url.endsWith("/pull")&&response.ok){
    count++
    if(trace&&(await response.clone().json()).events?.length)trace.batchAt=Date.now()
  }
  if(req.url.endsWith("/ack")&&response.ok)ack++
  return response
}})
await build(manifest,server.url.origin,demo)
if(Bun.argv.includes("--slow-frame")){
  // Delay the bind message only in this temporary, offline test installation.
  const path=manifest+"/web-host.js"
  const script=await Bun.file(path).text()
  const bind='if (child === frame) child.contentWindow.postMessage({ type: "toast-bind", key }, new URL(child.src).origin)'
  if(!script.includes(bind))throw Error("Missing reminder handshake")
  await Bun.write(path,script.replace(bind,"setTimeout(() => { "+bind+" }, 6800)"))
}
const ctx = await chromium.launchPersistentContext("",{headless:!Bun.argv.includes("--minimized"),executablePath:process.env.TEST_CHROME,args:["--disable-extensions-except="+manifest,"--load-extension="+manifest,"--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]})
try {
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:5000})
  config.extensionOrigin = worker.url().split("/background.js")[0]
  const page = ctx.pages()[0]
  const pageErrors = []
  page.on("pageerror", error => pageErrors.push(error.message))
  await page.goto(worker.url().replace("background.js","side.html"))
  console.log(await page.evaluate(async()=>{const w=await chrome.windows.getCurrent(); await chrome.sidePanel.open({windowId:w.id});return w.id}))
  await new Promise(r=>setTimeout(r,800))
  const cdp = await ctx.newCDPSession(page)
  const targets=(await cdp.send("Target.getTargets")).targetInfos
  console.log(worker.url(),ctx.browser()?.version())
  const mainId=(await cdp.send("Target.getTargetInfo")).targetInfo.targetId; const panel=targets.find(t=>t.targetId!==mainId && t.url.endsWith("side.html"))
  if (!panel) throw Error("panel missing")
  const {sessionId} = await cdp.send("Target.attachToTarget",{targetId:panel.targetId,flatten:false})
  let sequence=0
  const run = expression => panelRequest("Runtime.evaluate",{expression}).then(reply=>reply.result.value)
  async function panelRequest(method,params) {
    const id=++sequence
    const reply=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        cdp.off("Target.receivedMessageFromTarget",receive)
        reject(Error("CDP timeout"))
      },Bun.argv.includes("--renewal-soak")?12000:3000)
      function receive(event) {
        const data=JSON.parse(event.message)
        if(event.sessionId!==sessionId || data.id!==id)return
        clearTimeout(timer)
        cdp.off("Target.receivedMessageFromTarget",receive)
        if(data.result?.exceptionDetails || data.error)return reject(Error("panel evaluation failed"))
        resolve(data.result)
      }
      cdp.on("Target.receivedMessageFromTarget",receive)
    })
    const sent=cdp.send("Target.sendMessageToTarget",{sessionId,message:JSON.stringify({id,method,params})})
    return (await Promise.all([reply,sent]))[0]
  }
  async function wait(expression) {
    for(let i=0;i<60;i++){
      if(await run(expression))return
      await Bun.sleep(100)
    }
    throw Error("panel timeout: "+expression+" "+await run("document.body.innerText.slice(0,140)"))
  }
  async function bind(id,target="extension"){
    const code=issueCode({db,user:{id},config,now:Date.now()},target)
    await run(`digits.value="${code}"; digits.dispatchEvent(new Event("input")); document.querySelector("#confirm").click()`)
  }
  await wait("!login.hidden && !document.querySelector('#bot').hidden")
  if (pageErrors.length) throw Error("侧栏入口异常 "+pageErrors.join(", "))
  if(Bun.argv.includes("--skins")){
    const {checkGuestSkins}=await import("./skins-e2e.mjs")
    await checkGuestSkins({db,page,ctx,wait,run,panelRequest,origin:server.url.origin})
  }
  await run('digits.value="0123456";digits.dispatchEvent(new Event("input"))')
  await wait('digits.value==="0123 456" && document.querySelector("#confirm").disabled')
  if(!Bun.argv.includes("--platforms")){
    await bind("u1","web")
    await wait('document.body.innerText.includes("绑定码无效")')
  }else if(!demo||marketLive)throw Error("仅支持离线演示数据")
  if(demo)await run("enter.click()")
  else await bind("u1")
  await wait('document.body.innerText.includes("陆遥") && rows.children.length>0 && !digits.value')
  if(Bun.argv.includes("--minimized")) {
    await page.goto("about:blank")
    await run('document.querySelectorAll("nav button")[1].click()')
    await wait('rows.querySelector("button") && document.querySelectorAll("nav button")[1].classList.contains("on")')
    const {windowId} = await cdp.send("Browser.getWindowForTarget")
    const bounds = windowState => cdp.send("Browser.setWindowBounds",{windowId,bounds:{windowState}})
    await bounds("minimized")
    await wait("document.hidden")
    const start = count
    await Bun.sleep(34000)
    if(count-start<25 || ack || (await cdp.send("Browser.getWindowBounds",{windowId})).bounds.windowState!=="minimized") throw Error("background pull stalled")
    sample(db,141,Date.now())
    await Bun.sleep(2600)
    console.log("minimized without host",count-start,"pulls",ack,"ack")
    const restored = Date.now()
    await bounds("normal")
    await worker.evaluate(id=>chrome.windows.update(id,{focused:true}),windowId)
    await page.bringToFront()
    await wait('!document.hidden && rows.children.length && document.querySelectorAll("nav button")[1].classList.contains("on") && rows.innerText.includes("金豆")')
    console.log("panel restored",Date.now()-restored,"ms")
    await ctx.route("https://gmgn.ai/**",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>local</title>"}))
    await page.goto("https://gmgn.ai/")
    for(let i=0;i<80 && !ack;i++)await Bun.sleep(100)
    console.log("foreground",await page.evaluate(()=>[document.hidden,document.hasFocus()]),page.frames().length,await worker.evaluate(async()=> (await chrome.storage.session.get("resume")).resume?.pending.length))
    if(ack!==1)throw Error("missing confirmation")
    await page.reload()
    await Bun.sleep(3500)
    if(ack!==1 || await page.frames().find(f=>f.url().endsWith("web-frame.html"))?.locator("article:visible").count()!==0) throw Error("replay after restore")
    console.log("one catch-up, no duplicate after reload")
  } else if(marketLive){
    const {replay}=await import("./market-replay.mjs")
    await replay({db,config,page,run,origin:server.url.origin})
  }
  if(Bun.argv.includes("--slow-frame")){
    await page.route("https://**/*",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>isolated</title>"}))
    let mounts=0
    page.on("frameattached",()=>mounts++)
    await page.goto("https://debot.ai/?chain=sol")
    await Bun.sleep(1600)
    sample(db,0,Date.now())
    await Bun.sleep(10300)
    const title=await worker.evaluate(async()=>{
      const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true})
      return chrome.action.getTitle({tabId:tabs[0].id})
    })
    console.log(JSON.stringify({mounts,ack,count,title}))
    if(ack!==1||mounts!==1||title!=="打开 Meme 雷达")throw Error("Slow frame failed to recover")
  } else if(Bun.argv.includes("--renewal-soak")){
    const {panelSoak}=await import("./panel-soak.mjs")
    await panelSoak({db,config,ctx,page,run,trace,origin:server.url.origin,stats:()=>({count,ack})})
  } else if(Bun.argv.includes("--skins")){
    if (!demo || marketLive) throw Error("皮肤验证仅允许离线演示")
    const {checkSkins} = await import("./skins-e2e.mjs")
    await checkSkins({db, ctx, page, run, wait, panelRequest, cdp, sessionId, origin:server.url.origin})
  } else if(Bun.argv.includes("--monitoring")){
    const {checkMonitoring}=await import("./monitoring-e2e.mjs")
    await checkMonitoring({db,config,ctx,worker,page,wait,run,origin:server.url.origin,capture:async path=>{
      const image = await panelRequest("Page.captureScreenshot",{format:"png"})
      await Bun.write(path,Buffer.from(image.data,"base64"))
    }})
  } else if(Bun.argv.includes("--reception")){
    const {checkReception}=await import("./reception-e2e.mjs")
    const capture = async path => {
      const image = await panelRequest("Page.captureScreenshot",{format:"png"})
      await Bun.write(path,Buffer.from(image.data,"base64"))
    }
    await checkReception({db,config,ctx,worker,page,wait,run,capture,origin:server.url.origin,setUnavailable:value=>{unavailable=value}})
  } else if(Bun.argv.includes("--platforms")){
    const {fixedSites,docking}=await import("./docking-e2e.mjs")
    await fixedSites(ctx,db,server.url.origin)
    await docking(ctx,db)
  } else if(Bun.argv.includes("--docking")){
    db.query("INSERT OR REPLACE INTO prefs VALUES(?,2,?)").run("u1",JSON.stringify({seconds:30}))
    const {docking}=await import("./docking-e2e.mjs")
    await docking(ctx,db)
  } else if(!marketLive && !Bun.argv.includes("--minimized")){
  await run('document.querySelectorAll("nav button")[2].click()')
  await wait('devices.innerText.includes("当前") && usage.innerText.includes("/")')
  await run('settings.click()')
  db.run("INSERT OR REPLACE INTO prefs VALUES('u1',2,'{}')")
  await run('prefs.requestSubmit()')
  await wait('document.body.innerText.includes("偏好已更新") && !account.hidden && prefs.hidden')
  await run('settings.click();prefs.elements.theme.value="dark";prefs.elements.debot.checked=false;prefs.requestSubmit()')
  await wait('document.documentElement.className==="dark" && !account.hidden')
  await run('document.querySelectorAll("nav button")[1].click()')
  await wait('!feed.hidden && rows.querySelector("button") && document.documentElement.scrollWidth<=innerWidth')
  console.log("code, account, preferences, signals OK",await run("innerWidth"))
  await run('rows.querySelector("button").click()')
  await wait('rows.querySelector("code") !== null')
  db.run("UPDATE members SET valid=0 WHERE user_id='u1' AND chat_id='c1'")
  await wait('!rows.querySelector("code") && !source.querySelector("option[value=s1]") && rows.children.length')
  console.log("conflict and scope reset OK")
  await ctx.route("https://**/*",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>local</title>"}))
  const other=await ctx.newPage()
  await other.goto("https://debot.ai/")
  await Bun.sleep(1500)
  if(!count || other.frames().length!==1)throw Error("disabled site check failed")
  const host=await ctx.newPage()
  host.on("pageerror",e=>console.log(e.message))
  await host.goto("https://gmgn.ai/")

  // A disabled-only subscription backs off before a newly opened site can mount.
  for(let i=0;i<100 && host.frames().length===1;i++)await Bun.sleep(100)
  if(other.frames().length!==1)throw Error("disabled site mounted")
  if(host.frames().length===1)throw Error("subscription missing")
  const article = () => host.frames().find(f => f.url().endsWith("web-frame.html"))?.locator("article:visible")
  async function until(condition, label) {
    for (let i = 0; i < 120; i++) {
      if (await condition()) return
      await Bun.sleep(100)
    }
    throw Error(label)
  }
  await other.close()
  sample(db,141,Date.now())
  await until(async () => await article()?.count(), "first card missing")
  if (ack || !(await article().innerText()).includes("金豆")) throw Error("premature ack or wrong token")
  await host.goto("about:blank")
  await Bun.sleep(1100)
  if (ack) throw Error("ack after losing host")
  await host.goto("https://gmgn.ai/")
  await until(() => ack === 1, "unconfirmed card lost on navigation")
  if (!(await article()?.innerText())?.includes("金豆")) throw Error("card missing after reconnect")
  await host.reload()
  await until(() => article(), "frame missing after reload")
  await Bun.sleep(1200)
  if (await article().count() || ack !== 1) throw Error("confirmed event replayed")
  offline = true
  await until(() => !article(), "disconnected account still visible")
  sample(db,176,Date.now())
  await Bun.sleep(1800)
  offline = false
  await until(() => ack === 2, "outage recovery failed")
  if (await article()?.count() !== 1) throw Error("outage duplicate or missing")
  console.log("navigation before ack, no replay after ack, 503 catch-up OK", {count,ack})
  db.run("UPDATE sessions SET revoked_at=1 WHERE kind='extension'")
  await new Promise(r=>setTimeout(r,2300))
  console.log("after revoke",host.frames().length)
  await wait('!login.hidden && !rows.children.length && !devices.children.length && !prefs.children.length')
  if(host.frames().length!==1)throw Error("revocation failed")
  await bind("u2")
  await wait('document.body.innerText.includes("陈安") && !document.body.innerText.includes("陆遥") && !document.documentElement.className')
  await run('document.querySelectorAll("nav button")[2].click()')
  await wait('!account.hidden')
  await run("logout.click();document.querySelector('#accept').click()")
  await wait('!login.hidden')
  if(db.query("SELECT 1 FROM sessions WHERE revoked_at IS NULL AND kind='extension'").get())throw Error("logout failed")
  console.log("revocation, account switch, logout OK")
  }
} finally {await ctx.close();server.stop(true);db.close();await rm(manifest,{recursive:true})}
