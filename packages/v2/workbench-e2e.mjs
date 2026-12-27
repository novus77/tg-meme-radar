import assert from "node:assert/strict"
import {orders,reconcile,receive} from "./orders.js"
import {openDb} from "./db.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {replayCheckout} from "./collection-assets.js"
import {bscFixture,solFixture} from "./collection-fixtures.js"
import {createHandler} from "./server.js"
import {createAlerts} from "./alerts.js"

const {chromium}=await import(Bun.env.PLAYWRIGHT_CORE)
const db=openDb()
const now=Date.now()
const start=now-3600000
const origin="http://127.0.0.1"
const errors=[]
const writes=[]
const settings={demo:true,origin}
const handler=createHandler(db,settings)
const sol="So11111111111111111111111111111111111111112"
const assets=[
  ["金豆","bsc","0x"+"29b0".repeat(9)+"7777",18100,"金豆","阿屿",0],
  ["TIDE","solana",sol,12100,"Tidal Wave","林舟",1],
  ["PICO","ethereum","0x"+"3".repeat(40),63500,"PICO","隐私成员",2],
  ["MOON","ethereum","0x"+"1".repeat(40),null,"MOON","小北",3],
  ["小虎","bsc","0x"+"2".repeat(40),92000,"小虎","鲸落",4],
  ["BIRD","solana","1".repeat(32),284000,"Blue Bird","阿屿",0],
]
db.run("INSERT INTO users(id,name,telegram_id,role,vip_from,vip_until) VALUES('u1','陆遥','100','user',?,?),('ops','运营','101','admin',0,0)",[start,now+86400000])
db.run("INSERT INTO admin_roles VALUES('ops','full')")
for(const [i,name] of ["链上研究所","早鸟交流群","北极星精选","深海俱乐部","鲸鱼观察站"].entries()){
  const pub=i===2||i===4
  db.run("INSERT INTO chats(id,telegram_id,owner_id,consent_at) VALUES(?,?,?,?)",["c"+i,"-10"+i,i===0?"100":"900",start])
  db.run("INSERT INTO sources(id,chat_id,name,visibility,granted_at) VALUES(?,?,?,?,?)",["s"+i,"c"+i,name,pub?"public":"private",start])
  db.run("INSERT INTO monitors VALUES('u1',?,1,?,?)",["s"+i,Number(pub),start])
  if(!pub)db.run("INSERT INTO members VALUES('u1',?,1,?,?,0)",["c"+i,start,now+86400000])
}
for(const [i,[symbol,chain,ca,cap,name,actor,n]] of assets.entries()){
  const icon=i===3?null:"https://cdn.dexscreener.com/test/"+i+".svg"
  db.run("INSERT INTO quotes(chain,ca,symbol,cap,updated,name,icon,dispute) VALUES(?,?,?,?,?,?,?,?)",[chain,ca,symbol,cap,now,name,icon,i===2?"cap":null])
  if(i<3)db.run("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES(?,?,?,?,?,?,?,?,?)",
      ["old"+i,"c"+n,"old"+i,chain,ca,"a"+i,actor,now-1200000,now-1200000])
  for(let j=0;j<6-i;j++){
    const at=now-5000-(i*20+j*108)*1000
    db.run("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES(?,?,?,?,?,?,?,?,?)",
      ["m"+i+j,"c"+n,"m"+i+j,chain,ca,"a"+i,actor,at,at])
  }
}
const avatar=await Bun.file(import.meta.dir+"/../../设计素材/代币头像.png").arrayBuffer()
const browser=await chromium.launch({executablePath:Bun.env.TEST_CHROME,args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]})
try{
  const page=await browser.newPage({viewport:{width:1500,height:990},permissions:["clipboard-write","clipboard-read"],serviceWorkers:"block",locale:"zh-CN"})
  page.on("pageerror",e=>errors.push(e.message))
  page.on("console",m=>{if(m.type()==="error"&&m.text().includes("Content Security Policy"))errors.push(m.text())})
  page.setDefaultTimeout(18000)
  // Every request is served in process. No listening port, user profile, real codes or group actions.
  await page.route("**/*",async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin==="https://cdn.dexscreener.com"&&url.pathname.startsWith("/test/")){
      const i=Number(url.pathname.split("/").pop().split(".")[0])
      if(i===4)return route.abort()
      assert(!req.headers().referer)
      return route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+i%3*100+' '+Math.floor(i/3)*100+' 100 100"><image width="300" height="300" href="data:image/png;base64,'+Buffer.from(avatar).toString("base64")+'"/></svg>'})
    }
    if(url.origin!==origin){errors.push(url.origin);return route.abort()}
    if(req.method()!=="GET"){
      const action=req.method()+" "+url.pathname
      writes.push(action)
      const simulated=action==="POST /api/v2/orders"&&settings.checkout?.sandbox===true&&!db.query("PRAGMA database_list").get().file
      if(!simulated&&!["POST /api/v2/auth/demo","PATCH /api/v2/preferences","POST /api/v2/admin/users/u1/preview"].includes(action)){
        errors.push(action)
        return route.abort()
      }
    }
    const result=await handler(new Request(url.href,{method:req.method(),headers:await req.allHeaders(),body:req.postData()||undefined}))
    const headers=Object.fromEntries(result.headers)
    const body=Buffer.from(await result.arrayBuffer())
    if(result.status>=500)errors.push("server "+url.pathname)
    return route.fulfill({status:result.status,headers,body})
  })
  const shot=async name=>{
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+name)
    if(Bun.env.OUT)await page.screenshot({path:Bun.env.OUT+"/"+name+".png",fullPage:true})
    console.log(name)
  }
  const click=async name=>page.getByRole("button",{name,exact:true}).click()
  const open=async name=>page.locator("nav").getByText(name,{exact:true}).click()
  await page.goto(origin)
  await click("陆遥")
  const top=page.locator("tbody tr").first()
  await top.locator(".tokenPhoto.loaded").waitFor()
  const copy=async el=>{
    const link=el.locator(".address button").first()
    const ca=await link.getAttribute("title")
    await el.getByRole("button",{name:"复制 CA",exact:true}).click()
    await page.getByText("已复制完整 CA").waitFor()
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),ca)
    assert(await link.isVisible())
  }
  await shot("02-雷达首页")
  await copy(top)
  await copy(page.locator(".columns .stack .item").first())
  await copy(page.locator(".columns .stack .item").last())
  await open("实时信号")
  const feed=page.locator(".signal:not(.head)")
  await feed.first().locator("img.loaded").waitFor()
  assert((await feed.first().innerText()).includes("$18,100"))
  assert((await feed.nth(2).innerText()).includes("匿名成员"))
  assert(!(await page.locator("body").innerText()).includes("隐私成员"))
  assert((await feed.nth(3).innerText()).includes("市值未知"))
  assert.equal(await feed.nth(3).locator("img").count(),0)
  await page.locator(".signal:not(.head)").nth(4).locator("img").waitFor({state:"detached"})
  if(Bun.env.OUT)await page.screenshot({path:Bun.env.OUT+"/03-实时信号.png"})
  await copy(feed.first())
  await feed.first().locator(".address button").first().click()
  await page.getByText("可见讨论",{exact:true}).waitFor()
  await click("返回列表")
  const same=assets[0][2]
  db.run("INSERT INTO quotes(chain,ca,symbol,cap,updated,name) VALUES('xlayer',?,'NOVA',67891,?,'Nova Test')",[same,now])
  db.run("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES('xl','c0','xl','xlayer',?,'a0','阿屿',?,?)",[same,now,now])
  await page.goto(origin+"/#token/xlayer/"+same)
  await page.getByText("可见讨论",{exact:true}).waitFor()
  const detail=await page.locator("#app").innerText()
  assert(detail.includes("NOVA") && detail.includes("$67,891") && !detail.includes("$18,100"))
  await shot("24-XLayer详情")
  await click("返回列表")
  await open("实时信号")
  await page.locator('[data-do="chain:4"]').click()
  await feed.first().getByText("NOVA",{exact:false}).first().waitFor()
  assert.equal(await feed.count(),1)
  assert((await feed.first().innerText()).includes("X Layer"))
  await shot("25-XLayer同址筛选")
  await copy(feed.first())
  await page.locator('[data-do="chain:0"]').click()
  await open("信号源管理")
  await page.locator(".ownerTools").waitFor()
  assert.equal(await page.locator(".ownerTools").count(),1)
  await shot("04-信号源与群主工具")
  await open("系统设置")
  await page.locator('[data-do="tab:1"]').click()
  await page.locator(".tiers").waitFor()
  assert.equal(await page.locator(".tier").count(),3)
  const plans=await page.locator(".tiers").innerText()
  for(const value of ["免费版","进阶版","专业版","9.9","19.9","USDT / 月","每期 1 个自然月","10 个私人群"])assert(plans.includes(value))
  assert(!/[¥$]|Stars|币种待确认|协商收款/.test(plans))
  assert.deepEqual(await page.locator(".tier .rate strong").allInnerTexts(),["免费","9.9","19.9"])
  assert.equal(await page.locator(".tier .rate span").count(),2)
  assert.equal(await page.locator(".tier button").count(),0)
  const info=await page.locator(".monthlyInfo").innerText()
  for(const label of ["USDT 链上转账","BSC","Solana","暂未开放收款","UTC"])assert(info.includes(label))
  await shot("12-会员中心")
  await page.setViewportSize({width:390,height:844})
  await shot("13-手机会员中心")
  await page.setViewportSize({width:1500,height:990})
  await click("弹窗设置")
  const field=(k,v)=>page.locator('button[data-field="'+k+'"][data-value="'+v+'"]')
  const pick=(k,v)=>field(k,v).click()
  const card=page.locator("radar-alerts article:visible").first()
  const dim=async()=>card.evaluate(node=>[node.offsetLeft,node.offsetWidth,node.offsetTop])
  await card.waitFor()
  console.log("GMGN",await dim())
  assert.deepEqual((await dim()).slice(0,2),[159,268])
  await pick("background","token")
  assert.equal(await page.locator("radar-alerts article:visible").count(),3)
  await shot("05-弹窗设置与三链预览")
  await pick("side","right")
  await pick("gap","12")
  await pick("width","match")
  assert.deepEqual((await dim()).slice(0,2),[776,329])
  await shot("06-右侧同宽吸附")
  await pick("site","debot")
  assert.deepEqual((await dim()).slice(0,2),[159,268])
  await page.getByLabel("模拟平台通知").uncheck()
  assert((await card.innerText()).includes("备用位"))
  await pick("site","okx")
  assert.equal(await page.locator('[data-field="side"]').count(),0)
  assert((await page.locator(".sampleState").innerText()).includes("未启用"))
  await shot("14-OKX固定预览")
  await pick("site","dex")
  assert.equal(await page.locator('[data-field="side"]').count(),0)
  await pick("position","bl")
  await pick("size","large")
  await pick("newest","bottom")
  await pick("max","2")
  assert.deepEqual((await dim()).slice(0,2),[12,420])
  await shot("07-固定位置预览")
  assert.equal(writes.length,1)
  await click("保存设置")
  await page.getByText("操作成功").waitFor()
  const prefs=createAlerts()({db,user:{id:"u1"},session:{id:"a"},now:Date.now(),config:{demo:true},method:"POST",path:"/alerts/pull",body:{}}).prefs
  assert.deepEqual(prefs.docking.gmgn,{mode:"follow",side:"right",width:"match",gap:12,background:"token"})
  assert.equal(prefs.docking.debot.side,"left")
  assert.equal(prefs.position,"bl")
  assert.equal(prefs.size,"large")
  assert.equal(prefs.max,2)
  await page.reload()
  await open("系统设置")
  await click("弹窗设置")
  await card.waitFor()
  assert.deepEqual((await dim()).slice(0,2),[776,329])
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(()=>{
    const box=document.querySelector(".sampleBox").getBoundingClientRect()
    const card=document.querySelector("[data-preview]>div").shadowRoot.querySelector("article").getBoundingClientRect()
    return card.left>=box.left-1&&card.right<=box.right+1
  })
  await shot("08-手机弹窗设置")
  await page.setViewportSize({width:1500,height:990})
  await click("切换主题")
  await page.locator("body.dark").waitFor()
  await open("实时信号")
  await feed.first().getByText("NOVA",{exact:false}).first().waitFor()
  assert.equal(await feed.first().locator("img").count(),0)
  await feed.nth(1).locator("img.loaded").waitFor()
  await page.setViewportSize({width:390,height:844})
  if(Bun.env.OUT)await page.screenshot({path:Bun.env.OUT+"/09-手机实时信号.png"})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await page.setViewportSize({width:1500,height:990})
  await page.goto(origin+"/admin")
  await click("以管理员 ops 登录")
  await page.getByText("数据概览",{exact:true}).first().waitFor()
  await shot("10-后台数据概览")
  for(const [title,name] of [["订单与权益","15-订单与权益"],["群聊管理","16-群聊管理"],["公共信号源","17-公共源"],["机器人管理","18-收信诊断"],["行情管理","19-行情覆盖"],["系统日志","20-系统日志"],["用户管理","21-用户权益"]]){
    await page.locator("nav").getByText(title,{exact:true}).click()
    await page.getByRole("heading",{name:title,exact:true}).first().waitFor()
    if(title==="订单与权益"){
      const settlement=page.locator("section.card").filter({hasText:"结算准备"})
      assert.equal(await settlement.locator("tbody tr").count(),2)
      assert.match(await settlement.innerText(),/BSC[\s\S]*Solana/)
      assert.match(await settlement.innerText(),/自然月 · UTC/)
      assert.match(await settlement.innerText(),/仅支持 USDT 链上转账/)
      assert.doesNotMatch(await settlement.innerText(),/官网|Telegram|协商收款|币种待确认/)
    }
    await shot(name)
  }
  await click("调整权益")
  await page.locator('dialog select[name="plan"]').selectOption("plus")
  await page.locator('dialog input[name="reason"]').fill("仅预览，不执行")
  await click("预览影响")
  await page.getByText("确认变更",{exact:true}).waitFor()
  await shot("22-变更预览")
  await page.keyboard.press("Escape")
  await page.getByText("授权码管理",{exact:true}).first().click()
  await click("生成授权码")
  await page.locator("dialog[open]").waitFor()
  assert.deepEqual(await page.locator("dialog input,dialog select").evaluateAll(rows=>rows.map(row=>row.name)),["plan","days","count","purpose"])
  await page.locator("dialog select").selectOption("vip")
  await page.locator("dialog select").selectOption("plus")
  assert.equal(await page.locator("dialog select option").count(),2)
  await shot("11-现有授权码弹窗只读")
  await page.keyboard.press("Escape")
  assert.equal(db.query("SELECT COUNT(*) AS n FROM codes").get().n,0)
  assert.equal(db.query("SELECT COUNT(*) AS n FROM requests").get().n,0)
  assert.equal(db.query("SELECT COUNT(*) AS n FROM entitlements").get().n,0)
  assert.equal(db.query("SELECT COUNT(*) AS n FROM orders").get().n,0)
  // Internal mock receipts, then simulated network selection on an ephemeral membership page.
  const base={unit:"USDT",merchant:"isolated",version:"test"}
  const bsc={...base,network:"bsc",asset:"mock-bsc",decimals:18,amount:"9900000000000000000"}
  const solana={...base,network:"solana",asset:"mock-sol",decimals:6,amount:"9900000"}
  const offers={plus:{transfer:{bsc,solana}},vip:{transfer:{
    bsc:{...bsc,amount:"19900000000000000000"},solana:{...solana,amount:"19900000"}}}}
  const context={db,user:db.query("SELECT * FROM users WHERE id='u1'").get(),now:Date.now(),
    config:{demo:true,checkout:{sandbox:true,offers}}}
  for(const sample of ["active","paid","review","pending"]){
    const channel="transfer"
    const route=["active","pending"].includes(sample)?bsc:solana
    const row=orders({...context,method:"POST",path:"/orders",body:{plan:sample==="active"?"vip":"plus",channel,network:route.network},
      req:new Request(origin,{headers:{"Idempotency-Key":sample}})})
    if(sample==="pending")continue
    const receipt={reference:row.id,user:"u1",merchant:"isolated",channel,event:sample,
      type:"transfer_finalized",unit:row.unit,amount:sample==="review"?7500000:row.amount,
      authenticated:true,asset:route.asset,decimals:route.decimals,success:true,
      network:route.network,index:1,tx:sample,receiver:"isolated:"+row.id,final:true}
    assert.equal((sample==="active"?receive:reconcile)(context,receipt).status,sample)
  }
  Object.assign(settings,context.config)
  await click("刷新")
  await open("订单与权益")
  await page.getByText("重试开通",{exact:true}).waitFor()
  await page.getByText("渠道对账",{exact:true}).waitFor()
  const matrix=page.locator("section.card").filter({hasText:"结算准备"})
  assert.match(await matrix.innerText(),/9\.9 USDT.*19\.9 USDT/)
  assert.equal(await matrix.locator("tbody tr").count(),2)
  const orderTable=page.locator("section.card").filter({hasText:"支付订单"})
  assert.match(await orderTable.innerText(),/19\.9 USDT \/ 19\.9 USDT/)
  assert.doesNotMatch(await orderTable.innerText(),/9900000 USDT|官网|Telegram|协商收款/)
  const receipts=await page.locator("section.card").filter({hasText:"收款与异常记录"}).innerText()
  assert(receipts.includes("19.9 USDT")&&receipts.includes("9.9 USDT")&&receipts.includes("最小单位 7500000"))
  const totals=page.locator("section.card").filter({hasText:"收退汇总"})
  assert.equal(await totals.locator("tbody tr").count(),2)
  assert.match(await totals.locator("tr").filter({hasText:"BSC"}).innerText(),/19\.9 USDT/)
  assert.match(await totals.locator("tr").filter({hasText:"Solana"}).innerText(),/9\.9 USDT/)
  await shot("23-隔离对账样本")
  await click("记录意见")
  await page.locator('dialog[open] select[name="decision"]').waitFor()
  await page.keyboard.press("Escape")
  assert.equal(db.query("SELECT count(*) n FROM review_votes").get().n,0)
  await page.getByLabel("订单筛选").selectOption("review")
  assert.equal(await page.locator("section.card").filter({hasText:"支付订单"}).locator("tbody tr").count(),1)
  for(const [role,tabs] of Object.entries({billing:["用户管理","订单与权益","授权码管理"],review:["用户管理","群聊管理","公共信号源"],operations:["机器人管理","行情管理"],audit:["系统日志"]})){
    db.run("UPDATE admin_roles SET permission=?",[role])
    await page.reload()
    await page.getByText("数据概览",{exact:true}).first().waitFor()
    assert.deepEqual(await page.locator("nav button").allInnerTexts(),["数据概览",...tabs])
    await open(tabs.at(-1))
    await page.getByRole("heading",{name:tabs.at(-1),exact:true}).first().waitFor()
  }
  assert.equal(db.query("SELECT count(*) n FROM codes").get().n,0)
  assert.equal(db.query("SELECT count(*) n FROM requests").get().n,0)
  settings.checkout=replayCheckout()
  const replayRows=[]
  await page.goto(origin)
  await open("系统设置")
  await page.locator('[data-do="tab:1"]').click()
  await page.locator(".monthlyOrders").first().waitFor()
  assert.equal(await page.locator(".monthlyOrders button").count(),4)
  await shot("26-双链模拟建单")
  for(const [plan,network] of [["plus","bsc"],["vip","solana"]]){
    const posted=page.waitForResponse(res=>res.url().endsWith("/api/v2/orders")&&res.request().method()==="POST")
    await page.locator('[data-do="order:'+plan+':'+network+'"]').click()
    const response=await posted
    assert.equal(response.status(),200)
    const result=await response.json()
    assert.deepEqual([result.plan,result.network,result.cycle,result.status],[plan,network,{months:1,zone:"UTC"},"pending"])
    replayRows.push(result)
    await page.getByText(result.id,{exact:false}).waitFor()
  }
  assert.equal(db.query("SELECT count(*) n FROM orders").get().n,6)
  assert.equal(db.query("SELECT count(*) n FROM entitlements").get().n,1)
  // The UI placed both orders. Inject only raw, synthetic node responses and verify both projections.
  const time=Math.ceil(replayRows[1].created/1000)*1000
  const localBsc=bscFixture(replayRows[0],time-3000)
  const localSol=solFixture(replayRows[1],time-5000)
  const job=createCollectionMonitor({db,config:settings},{bsc:localBsc.rpc,solana:localSol.rpc,fromBlock:100,fromSlot:100})
  localBsc.data.chain="0x1"
  await Bun.sleep(Math.max(0,time-Date.now()+5))
  const interrupted=await job.tick()
  assert.equal(interrupted.bsc.error,"identity")
  assert.equal(interrupted.solana.fulfilled,1)
  db.run("UPDATE admin_roles SET permission='billing'")
  await page.goto(origin+"/admin")
  await open("订单与权益")
  await page.getByText("网络或资产不符 · 1 单待重试",{exact:true}).waitFor()
  await shot("27-双链独立对账")
  localBsc.data.chain="0x38"
  assert.equal((await job.tick()).bsc.fulfilled,1)
  await job.stop()
  await click("刷新")
  await open("订单与权益")
  await page.getByText("上次完成",{exact:true}).nth(1).waitFor()
  await shot("28-恢复自动开通")
  await page.goto(origin)
  await open("系统设置")
  await page.locator('[data-do="tab:1"]').click()
  await page.getByText("已发放",{exact:true}).nth(2).waitFor()
  await shot("29-自动开通会员中心")
  assert.equal(db.query("SELECT count(*) n FROM entitlements").get().n,3)
  assert.deepEqual(errors,[])
  console.log("PASS",writes)
}finally{
  console.log("page errors",errors.slice(0,4))
  await browser.close()
  db.close()
}
