import assert from "node:assert/strict"

export const networks=["bsc","solana","ethereum"]
export function frame(page){
  return page.frames().find(f=>f.url().endsWith("/web-frame.html")&&f.url().startsWith("chrome-extension://"))
}
export async function measure(page,chain){
  const card=frame(page)?.locator('article:visible:has(.chain[data-chain="'+chain+'"])').first()
  if(!card||!await card.count())return
  const state=await card.evaluate(el=>{
    const box=el.getBoundingClientRect()
    return {color:el.dataset.color,chain:el.querySelector(".chain")?.dataset.chain,
      gradient:getComputedStyle(el).backgroundImage,x:box.x,y:box.y,width:box.width,height:box.height}
  },undefined,{timeout:3500})
  if(state.chain!==chain||!state.width)return
  return state
}

export async function docking(ctx,db){
  const page=await ctx.newPage()
  await page.setViewportSize({width:1470,height:756})
  await page.emulateMedia({colorScheme:"dark"})
  await page.route("https://**/*",route=>route.fulfill({contentType:"text/html",body:'<!doctype html><div data-sonner-toaster><div data-sonner-toast style="position:fixed;left:570px;top:14px;width:329px;height:70px"></div></div>'}))
  const backgrounds=new Set()
  for(const site of ["gmgn","debot"]){
    for(const [i,chain] of networks.entries()){
      const slug=["bsc",site==="debot"?"solana":"sol","eth"][i]
      await page.goto(site==="gmgn"?"https://gmgn.ai/?chain="+slug:"https://debot.ai/token/"+slug+"/fixture")
      for(let n=0;n<100&&!frame(page);n++)await Bun.sleep(100)
      assert(frame(page),"Missing extension frame")
      await Bun.sleep(1300)
      const ca=db.query("SELECT ca FROM quotes WHERE chain=? LIMIT 1").get(chain).ca
      const now=Date.now()
      db.query("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES(?,'c1',?,?,?,'101','QA',?,?)")
        .run(crypto.randomUUID(),crypto.randomUUID(),chain,ca,now,now)
      const card=frame(page).locator("article:visible").first()
      await card.waitFor({timeout:7500})
      await Bun.sleep(400)
      const result=await measure(page,chain)
      console.log(site,chain,result)
      assert.equal(result.color,chain)
      assert(result.gradient.includes("linear-gradient"))
      backgrounds.add(result.gradient)
      assert.equal(result.width,268)
      assert.equal(result.height,70)
      assert.equal(result.x+result.width+8,570)
      assert.equal(result.y,14)
      if(i===0){
        await page.evaluate(site=>{
          if(site==="debot")document.documentElement.dataset.theme="light"
          if(site==="gmgn")document.body.style.backgroundColor="white"
        },site)
        await Bun.sleep(500)
        const light=await measure(page,chain)
        assert.notEqual(light.gradient,result.gradient)
        assert.equal(light.x,result.x)
        assert.equal(await frame(page).locator("article:visible").count(),1)
        await page.evaluate(site=>{
          if(site==="debot")document.documentElement.dataset.theme="dark"
          if(site==="gmgn")document.body.style.backgroundColor="#111"
        },site)
        await Bun.sleep(500)
        assert.equal((await measure(page,chain)).gradient,result.gradient)
        console.log(site,"dark → light → dark without moving or duplicating the card OK")
      }
      // Keep the same alert open while the user switches chains in the SPA.
      const next=networks[(i+1)%3]
      await page.evaluate(value=>history.pushState({}, "", "/?chain="+value),next)
      await frame(page).locator('article[data-color="'+next+'"]').first().waitFor({timeout:4500})
      await Bun.sleep(400)
      const switched=await measure(page,chain)
      assert.equal(switched.chain,chain)
      assert.equal(switched.color,next)
      assert.notEqual(switched.gradient,result.gradient)
      assert.equal(switched.x+switched.width+8,570)
      await page.locator("[data-sonner-toast]").evaluate(el=>el.style.left="100px")
      await Bun.sleep(600)
      const flipped=await measure(page,chain)
      assert.equal(flipped.x,100+329+8)
      await page.locator("[data-sonner-toast]").evaluate(el=>el.remove())
      await Bun.sleep(450)
      assert.equal(await card.locator(".fallback").isVisible(),true)
      await card.locator(".close").click({timeout:3500})
      await card.waitFor({state:"hidden",timeout:3500})
      console.log("switch, right fallback, reset, close OK")
    }
  }
  assert.equal(backgrounds.size,3)
}

// The page bodies below are local fixtures. Only the extension and API are real.
export async function fixedSites(ctx,db,origin){
  const page=await ctx.newPage()
  await page.setViewportSize({width:1470,height:756})
  await page.route("https://**/*",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>离线样本</title>"}))
  const base="https://web3.okx.com"
  const market=base+"/zh-hans/token/x-layer"
  await page.goto(market)
  await Bun.sleep(1800)
  assert(!frame(page),"OKX must be off by default")
  db.query("INSERT OR REPLACE INTO prefs VALUES(?,2,?)").run("u1",JSON.stringify({
    alerts:{gmgn:true,debot:true,dex:true,okx:true},position:"bl",seconds:30,
  }))
  for(const url of [market,base+"/dex-swap?fixture=1","https://dexscreener.com/bsc/fixture"]){
    await page.goto(url)
    for(let i=0;i<100&&!frame(page);i++)await Bun.sleep(100)
    assert(frame(page),"No allowed frame at "+url)
    await Bun.sleep(1100)
    const row=db.query("SELECT chain,ca FROM quotes WHERE chain='bsc' LIMIT 1").get()
    if(url===market) {
      row.chain="xlayer"
      db.run("INSERT INTO quotes(chain,ca,symbol,cap,updated) VALUES('xlayer',?,'NOVA',67891,?)",[row.ca,Date.now()])
    }
    const now=Date.now()
    const key=crypto.randomUUID()
    db.query("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES(?,'c1',?,?,?,'101','QA',?,?)")
      .run(key,key,row.chain,row.ca,now,now)
    // A previous page's unacknowledged card can arrive first after a navigation.
    const card=frame(page).locator('article:visible:has(.chain[data-chain="'+row.chain+'"])').first()
    await card.waitFor({timeout:7500})
    await Bun.sleep(450)
    const result=await measure(page,row.chain)
    assert.equal(result?.width,298)
    assert.equal(result.x,12)
    // Navigation can replay a pending notification below the new one.
    const stack=await frame(page).locator("article:visible").evaluateAll(cards=>cards
      .map(el=>el.getBoundingClientRect().toJSON()).sort((a,b)=>b.bottom-a.bottom))
    assert(stack.some(box=>box.y===result.y))
    for(const [i,box] of stack.entries()){
      const edge=i===0?page.viewportSize().height-12:stack[i-1].top-10
      assert(Math.abs(edge-box.bottom)<=1,"Unexpected bottom inset or stack gap on "+url)
      assert.equal(box.left,12)
      assert(box.top>=0)
    }
    console.log("fixed bottom-left OK",url)
    if(url===market){
      assert((await card.innerText()).includes("X Layer"))
      await card.locator(".detail").click()
      const pending=ctx.waitForEvent("page",{timeout:6500})
      await card.getByText("在工作台查看 X Layer",{exact:false}).click()
      const detail=await pending
      await detail.waitForURL(origin+"/#token/xlayer/"+row.ca,{timeout:6500})
      assert.equal(detail.url(),origin+"/#token/xlayer/"+row.ca)
      await detail.close()
      await page.bringToFront()
      console.log("X Layer detail stays on local origin OK")
      await page.evaluate(()=>history.pushState({},"","/wallet"))
      await Bun.sleep(1000)
      assert(!frame(page),"OKX must detach on unsupported SPA pages")
    }
  }
  for(const url of [base+"/wallet",base+"/zh-hans/token/x-layer-extra","https://web3.okx.com.invalid/dex-swap"]){
    await page.goto(url)
    await Bun.sleep(1100)
    assert(!frame(page),"Should not load on "+url)
  }
  console.log("Unsupported paths and domains OK")
  await page.close()
}
