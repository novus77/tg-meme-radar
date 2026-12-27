import assert from "node:assert/strict"
import {issue,issueCode} from "./auth.js"
import {renewMembers} from "./ingest.js"
import {receiver} from "./polling.js"

export async function checkMonitoring({db,config,ctx,page,worker,run,wait,capture,origin}) {
  const out=Bun.env.MONITOR_EVIDENCE
  let failing=true
  Object.assign(config,{origin,polling:true,botId:"77",features:{quota:true},telegram:async(method,p)=>{
    if(method==="getMe")return {id:77,is_bot:true,username:"test_bot",can_read_all_group_messages:true}
    if(method==="getWebhookInfo")return {url:""}
    if(method==="getUpdates")return []
    assert.equal(method,"getChatMember")
    if(failing && p.user_id===101)throw Object.assign(Error("offline"),{status:503})
    return {status:"member",user:{id:p.user_id}}
  }})
  const poll=await receiver(db,config,config.telegram)
  await poll()
  const errors=[]
  const admin=await ctx.newPage()
  for(const tab of [page,admin])tab.on("pageerror",e=>errors.push(e.message))
  const ops=issue({db,config,now:Date.now()},{id:"ops",role:"admin"},"admin")
  const [name,value]=ops.headers.get("Set-Cookie").split(";")[0].split("=")
  await ctx.addCookies([{name,value,url:origin}])
  await admin.goto(origin+"/admin")
  await page.bringToFront()
  await page.goto(origin)
  await page.locator("#digits").fill(issueCode({db,user:{id:"u1"},config,now:Date.now()},"web"))
  await page.locator("#confirm").click()
  await page.locator("#view").waitFor()
  const notice=page.locator("#monitoring")
  const badge=()=>worker.evaluate(()=>chrome.action.getBadgeText({}))
  async function check(title) {
    await poll()
    await wait(title?'!monitoring.hidden && monitoring.innerText.includes("'+title+'")':'monitoring.hidden')
    if(title)await notice.filter({hasText:title}).waitFor({timeout:6500})
    else await notice.waitFor({state:"hidden",timeout:6500})
    const expected=title?"!":""
    for(let n=0;n<25&&await badge()!==expected;n++)await Bun.sleep(100)
    assert.equal(await badge(),expected)
    if(title){
      const color=await worker.evaluate(()=>chrome.action.getBadgeBackgroundColor({}))
      assert.deepEqual(color,title==="正在续验"?[148,84,0,255]:[177,45,61,255])
    }
    assert(await run("document.documentElement.scrollWidth <= innerWidth"))
    console.log(title||"无异常","双端状态及角标一致")
  }
  db.query("UPDATE members SET valid_until=? WHERE user_id='u1' AND chat_id='c1'").run(Date.now()+75000)
  await renewMembers(db,config)
  await check("")
  db.run("UPDATE monitor_retry SET next_at=0")
  await renewMembers(db,config)
  await check("正在续验")
  await notice.locator("button").click()
  await page.getByText("续验中",{exact:true}).waitFor({timeout:5000})
  if(out)await page.screenshot({path:out+"/retry.png"})
  // On foregrounding, the personal status must not wait for a slow group list.
  await admin.bringToFront()
  const release=Promise.withResolvers()
  const blocked=page.waitForRequest("**/api/v2/sources",{timeout:8000})
  await page.route("**/api/v2/sources",async route=>{
    await release.promise
    await route.continue()
  })
  failing=false
  db.run("UPDATE monitor_retry SET next_at=0")
  await renewMembers(db,config)
  const restored=page.waitForResponse(r=>r.url()===origin+"/api/v2/me"&&r.ok())
  await page.bringToFront()
  const response=await restored
  assert.equal((await response.json()).monitoring.retrying,0)
  await blocked
  await notice.waitFor({state:"hidden",timeout:2000})
  release.resolve()
  await page.unrouteAll({behavior:"wait"})
  console.log("返回前台时群列表延迟，身份摘要先恢复")
  await check("")
  db.run("UPDATE members SET valid_until=0 WHERE user_id='u1' AND chat_id='c1'")
  await renewMembers(db,config)
  await check("监控中断")
  if(out)await capture(out+"/side.png")
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900})
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(out)await page.screenshot({path:out+"/desk-"+width+".png"})
  }
  await admin.bringToFront()
  await admin.locator(".monitor-strip .paused b").filter({hasText:"1"}).waitFor({timeout:11500})
  for(const width of [1440,390]){
    await admin.setViewportSize({width,height:930})
    assert(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(out)await admin.screenshot({path:out+"/admin-"+width+".png"})
  }
  await admin.setViewportSize({width:1440,height:930})
  await admin.locator("#theme").click()
  if(out)await admin.screenshot({path:out+"/admin-dark.png"})
  await page.bringToFront()
  await page.setViewportSize({width:1440,height:900})
  await page.locator('[data-do="page:0"]').first().click()
  await page.locator("#monitoring button").waitFor()
  await page.goto(await run("review.href"))
  await page.getByRole("button",{name:"验证身份",exact:true}).first().click({timeout:6500})
  const toggle=page.getByRole("switch",{name:"链上研究所 监控"})
  await toggle.waitFor({timeout:5500})
  assert.equal(await toggle.getAttribute("aria-checked"),"false")
  await check("监控中断")
  await toggle.click()
  await check("")
  assert.deepEqual(errors,[])
  console.log("监控暂停、后台计数、重验与显式恢复通过")
}
