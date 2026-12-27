// Isolated Chrome, in-process request routing and transient users. Every transfer is synthetic.
import assert from "node:assert/strict"
import {createHandler} from "./server.js"
import {openDb} from "./db.js"
import {issue} from "./auth.js"
import {fixedCheckout} from "./fixed-wallet.js"
import {recordWithdrawal} from "./fixed-match.js"
import {createCollectionMonitor} from "./collection-monitor.js"
import {bscFixture,solFixture,sig,word} from "./collection-fixtures.js"

const {chromium}=await import(Bun.env.PLAYWRIGHT_CORE)
const db=openDb()
const origin="http://127.0.0.1"
const config={demo:true,origin,checkout:fixedCheckout()}
if(Bun.env.WATCH_PROBE)config.publicProbe=await Bun.file(Bun.env.WATCH_PROBE).json()
const handler=createHandler(db,config)
const browser=await chromium.launch({executablePath:Bun.env.TEST_CHROME,
  args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]})
const errors=[]
const writes=[]
const rejected=[]
const button=(page,name)=>page.getByRole("button",{name,exact:true})
const text=(page,name)=>page.getByText(name,{exact:true}).first()
const open=async(page,name)=>page.locator("nav").getByText(name,{exact:true}).click()
async function client(id,name,permission){
  const kind=permission?"admin":"web"
  const user=db.query("INSERT INTO users(id,name,telegram_id,role) VALUES(?,?,?,?) RETURNING *")
    .get(id,name,id,permission?"admin":"user")
  if(permission)db.query("INSERT INTO admin_roles VALUES(?,?)").run(id,permission)
  const auth=id==="fin"?undefined:issue({db,config,now:Date.now()},user,kind)
  const cookie=auth?.headers.get("set-cookie").split(";")[0]
  const page=await browser.newPage({viewport:{width:1460,height:1000},locale:"zh-CN",
    permissions:["clipboard-read","clipboard-write"],serviceWorkers:"block"})
  page.setDefaultTimeout(6000)
  page.on("pageerror",e=>errors.push(e.message))
  await page.route("**/*",async route=>{
    const request=route.request()
    const url=new URL(request.url())
    if(url.origin!==origin){errors.push("non-local request");return route.abort()}
    const method=request.method()
    if(method!=="GET"){
      const allowed=["/auth/demo","/admin/fixed/wallets","/admin/fixed/confirm","/orders"]
      const path=url.pathname.slice(7)
      if(method!=="POST"||!allowed.includes(path)&&!/^\/orders\/[^/]+\/lookup$/.test(path)){
        errors.push("unexpected write "+path)
        return route.abort()
      }
      writes.push(path.endsWith("lookup")?"lookup":path)
    }
    const headers={...await request.allHeaders(),...(cookie?{cookie}:{})}
    const response=await handler(new Request(url.href,{headers,method,body:request.postData()||undefined}))
    if(id==="fin"&&response.status===409&&url.pathname.endsWith("/admin/fixed/confirm")){
      rejected.push(JSON.parse(request.postData()).expectedStage)
    }else if(response.status>=400&&!(id==="fin"&&response.status===401&&url.pathname.endsWith("/admin/overview")))errors.push(method+" "+url.pathname+" "+response.status)
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),
      body:Buffer.from(await response.arrayBuffer())})
  })
  await page.goto(origin+(permission?"/admin":""))
  if(id==="fin")await button(page,"以财务 fin 登录").click()
  await open(page,permission?"订单与权益":"系统设置")
  if(!permission)await page.locator('[data-do="tab:1"]').click()
  return page
}
async function shot(page,name,locator){
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+name)
  if(Bun.env.OUT)await (locator??page).screenshot({path:Bun.env.OUT+"/"+name+".png",...(!locator?{fullPage:true}:{})})
  console.log(name)
}
async function configure(page,network,code){
  await button(page,"配置 "+network).click()
  const dialog=page.locator("dialog[open]")
  await dialog.locator('[name="address"]').selectOption(code)
  await dialog.locator('[name="enabled"]').selectOption("true")
  await button(dialog,"复核配置").click()
  await dialog.getByText(code,{exact:true}).waitFor()
  await button(dialog,"确认保存").click()
  await page.getByText("v1 · "+code,{exact:true}).waitFor()
}
async function buy(page){
  await page.locator('[data-do="order:plus:bsc"]').click()
  await page.locator("#cashierAddress").waitFor()
  assert.equal(await page.locator("#cashierAddress").innerText(),"DEMO-BSC-A")
  assert.equal(await page.locator(".cashierQR").count(),1)
  assert.equal(await page.locator(".monthlyOrders button").count(),2)
}
async function reloadAdmin(page){
  await button(page,"刷新").click()
  await open(page,"订单与权益")
}
try{
  const admin=await client("ops","演示管理员","full")
  if(config.publicProbe){
    const report=admin.locator(".public-probe")
    await report.getByText(/实收关闭/).waitFor()
    assert.equal(await report.locator(".probe-line").count(),config.publicProbe.results.length)
    assert.equal(await report.getByRole("button").count(),0)
    await shot(admin,"11-公开节点核验",report.locator(".."))
    await admin.setViewportSize({width:390,height:844})
    await shot(admin,"12-手机节点核验",report.locator(".."))
    await admin.setViewportSize({width:1460,height:1000})
  }
  await configure(admin,"BSC","DEMO-BSC-A")
  await shot(admin,"01-后台单链设置")
  const a=await client("u1","阿屿")
  const b=await client("u2","林舟")
  await buy(a)
  await buy(b)
  await shot(a,"02-固定收款台")
  await a.setViewportSize({width:390,height:844})
  await shot(a,"03-手机收款台",a.locator("#cashier"))
  const records=db.query("SELECT * FROM orders ORDER BY rowid").all()
  assert.equal(records.length,2)
  const time=Math.ceil(records[1].created/1000)*1000
  await Bun.sleep(Math.max(0,time-Date.now()+1))
  const sample=bscFixture({network:"bsc",id:"DEMO-BSC-A",amount:"9900000000000000000"},time-3000)
  const job=createCollectionMonitor({db,config},{fromBlock:100,fromSlot:100,bsc:sample.rpc,solana:()=>assert.fail("disabled network")})
  assert.equal((await job.tick()).bsc.processed,1)
  await job.stop()
  for(const page of [b,a]){
    await page.locator("#cashierTx").fill(word(999))
    await page.locator("#cashierLookup button").first().click()
    await page.locator("#cashier").getByText(/已发现转账/).first().waitFor()
    assert.equal(await page.locator(".cashierQR").count(),0)
  }
  assert.equal(db.query("SELECT COUNT(*) n FROM payments").get().n,0)
  await reloadAdmin(admin)
  await text(admin,"未匹配").waitFor()
  await shot(admin,"04-同额待核对")
  const deposit=db.query("SELECT * FROM fixed_deposits").get()
  recordWithdrawal({db,config,now:Date.now()},deposit.id,records[0].id,{verify:item=>
    item.account==="u1"&&item.order===records[0].id&&item.tx===word(999)&&item.index===2})
  await reloadAdmin(admin)
  const fin=await client("fin","演示财务","billing")
  assert.equal(await button(fin,"配置 BSC").count(),0)
  await button(fin,"初核").click()
  await button(admin,"初核").click()
  await button(admin,"确认初核").click()
  await text(admin,"待第二人复核").waitFor()
  assert.equal(db.query("SELECT COUNT(*) n FROM payments").get().n,0)
  await button(fin,"确认初核").click()
  await fin.locator("#notice").filter({hasText:"刷新"}).waitFor()
  assert.deepEqual(rejected,["ready"])
  assert.equal(db.query("SELECT COUNT(*) n FROM payments").get().n,0)
  await reloadAdmin(fin)
  await button(fin,"复核").click()
  await shot(fin,"05-独立财务复核")
  await button(fin,"确认复核").click()
  await text(fin,"已归属").waitFor()
  await shot(fin,"06-完成归属")
  await a.setViewportSize({width:1460,height:1000})
  await a.locator('[data-do="refreshOrder"]').click()
  await a.locator("#cashier").getByText(/会员权益已发放/).first().waitFor()
  await shot(a,"07-本人已开通")
  assert.deepEqual(db.query("SELECT status FROM orders ORDER BY rowid").all().map(x=>x.status),["active","pending"])
  assert.equal(db.query("SELECT COUNT(*) n FROM entitlements").get().n,1)
  await b.locator('[data-do="refreshOrder"]').click()
  await b.locator("#cashierStatus").filter({hasText:"尚未定位"}).waitFor()
  assert.equal(await b.locator(".cashierQR").count(),0)
  assert.equal((await b.locator("#cashier").innerText()).includes("阿屿"),false)
  await configure(admin,"Solana","DEMO-SOLANA-A")
  const sol=await client("u3","许夏")
  await sol.locator('[data-do="order:vip:solana"]').click()
  await sol.locator("#cashierAddress").waitFor()
  assert.equal(await sol.locator("#cashierAddress").innerText(),"DEMO-SOLANA-A")
  assert.equal(await sol.locator(".cashierAmount").innerText(),"19.9 USDT")
  await shot(sol,"08-Solana收款台",sol.locator("#cashier"))
  const vip=db.query("SELECT * FROM orders WHERE user_id='u3'").get()
  const blockTime=Math.ceil(vip.created/1000)*1000
  await Bun.sleep(Math.max(0,blockTime-Date.now()+1))
  const short=solFixture({network:"solana",id:"DEMO-SOLANA-A",amount:"19800000"},blockTime-5000)
  const monitor=createCollectionMonitor({db,config},{fromBlock:100,fromSlot:100,bsc:sample.rpc,solana:short.rpc})
  assert.equal((await monitor.tick()).solana.processed,1)
  await monitor.stop()
  const mismatch=db.query("SELECT id FROM fixed_deposits WHERE network='solana'").get()
  recordWithdrawal({db,config,now:Date.now()},mismatch.id,vip.id,{verify:item=>
    item.tx===sig(1)&&item.order===vip.id&&item.amount==="19800000"&&item.expectedAmount==="19900000"})
  await sol.locator('[data-do="refreshOrder"]').click()
  await sol.locator("#cashier").getByText(/少付/).waitFor()
  assert.equal(await sol.locator(".cashierQR").count(),0)
  await shot(sol,"09-异常避免重复付款",sol.locator("#cashier"))
  await reloadAdmin(fin)
  await text(fin,"异常待查").waitFor()
  assert.equal(await button(fin,"初核").count(),0)
  assert.equal(await button(fin,"复核").count(),0)
  await shot(fin,"10-异常复核")
  assert.equal(db.query("SELECT COUNT(*) n FROM entitlements").get().n,1)
  assert.deepEqual(errors,[])
  console.log("PASS 2 BSC same-price orders, 1 stale initial review rejected, 1 verified activation, 1 Solana short payment held, 0 unexpected browser errors",writes)
} catch(error){
  console.error(errors,writes)
  throw error
}finally{
  await browser.close()
  db.close()
}
