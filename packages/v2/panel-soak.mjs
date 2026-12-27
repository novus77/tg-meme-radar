// Local Chrome only. All Telegram responses and trading pages are fixtures.
// Run via panel-e2e.mjs --renewal-soak with the normal panel test browser.
import assert from "node:assert/strict"
import {issueCode} from "./device.js"
import {frame} from "./docking-e2e.mjs"
import {renewMembers} from "./ingest.js"
import {receiver} from "./polling.js"

export async function panelSoak({db,config,ctx,page,run,trace,origin,stats}){
  const faults=[408,0,429,0,503,503,0]
  const updates=[]
  const errors=[]
  Object.assign(config,{origin,polling:true,botId:"77",features:{quota:true},telegram:async(method,p)=>{
    if(method==="getMe")return {id:77,is_bot:true,username:"test_bot",can_read_all_group_messages:true}
    if(method==="getWebhookInfo")return {url:""}
    if(method==="getUpdates")return updates.splice(0)
    assert.equal(method,"getChatMember")
    if(p.user_id===101){
      const status=faults.shift()
      if(status)throw Object.assign(Error("isolated"),{status,retry:status===429?20:0})
    }
    return {status:"member",user:{id:p.user_id}}
  }})
  const poll=await receiver(db,config,config.telegram)
  await poll()
  let lastRead=0
  page.on("response",r=>{
    if(r.url()===origin+"/api/v2/me"&&r.ok())lastRead=Date.now()
  })
  await page.goto(origin)
  await page.locator("#digits").fill(issueCode({db,user:{id:"u1"},config,now:Date.now()},"web"))
  await page.locator("#confirm").click()
  await page.locator("#view").waitFor({timeout:8000})
  const tabs=[]
  for(const site of ["gmgn","debot"]){
    const tab=await ctx.newPage()
    await tab.route("https://**/*",route=>route.fulfill({contentType:"text/html",body:'<!doctype html><html data-theme="dark"><body><div data-native-toast style="position:fixed;left:475px;top:12px;width:330px;height:70px"></div></body></html>'}))
    await tab.goto("https://"+site+".ai/?chain=bsc")
    tabs.push(tab)
  }
  for(const tab of [page,...tabs])tab.on("pageerror",e=>errors.push(e.name))
  const start=Date.now()
  db.query("UPDATE members SET valid_until=? WHERE user_id='u1' AND chat_id='c1'").run(start+300000)
  const cases=[["bsc","bsc 0x"+"1".repeat(40)],["ethereum","eth 0x"+"1".repeat(40)],["solana","So11111111111111111111111111111111111111112"]]
  const extra=Bun.argv.includes("--four-chains")
  if(extra)cases.push(["xlayer","X Layer 0x"+"1".repeat(40)])
  const proof=db.query("SELECT valid_until FROM members WHERE user_id='u1' AND chat_id='c1' AND valid")
  let last=start+300000,renewals=0,retries=0,previous=false
  const remount=Bun.argv.includes("--remount")
  const total=trace?8:remount?2*cases.length:120
  if(trace)assert(!extra&&!remount,"运行切页诊断时请单独使用 --trace-switch")
  const submitted=new Set()
  console.log(JSON.stringify({start,mode:trace?"switch trace":remount?"remount":"isolated Chrome",duration:total*15000}))
  const failed=[]
  // The receiver's renewal clock must keep running even when Chrome is busy.
  const timer=setInterval(async()=>{
    await renewMembers(db,config)
    const current=proof.get()?.valid_until
    if(!current||current<=Date.now()){
      errors.push("membership stopped")
      return
    }
    if(current>last)renewals++
    last=current
  },15000)
  for(let n=0;n<total;n++){
    const tick=Date.now()
    await sample(n).catch(error=>{
      // Keep measuring later intervals. A missed observation still fails the run.
      failed.push(n+1)
      console.log(JSON.stringify({sample:n+1,elapsed:Date.now()-start,submitted:submitted.has(n),error:error.name,
        details:error.message.split("\n")[0].slice(0,120),...stats()}))
    })
    await Bun.sleep(Math.max(0,Math.max(start+(n+1)*15000,tick+13000)-Date.now()))
  }
  clearInterval(timer)
  const summary={elapsed:Date.now()-start,renewals,retries,...stats(),submitted:submitted.size,failed,errors}
  console.log(JSON.stringify(summary))
  assert.deepEqual(errors,[])
  assert.deepEqual(failed,[])
  assert.equal(submitted.size,total)
  assert.equal(stats().ack,total)
  if(!remount&&!trace)assert(renewals>=6 && retries>0 && !faults.length)
  console.log(JSON.stringify({...summary,ok:true}))

  async function sample(n){
    const began=Date.now()
    const before=stats().ack
    // Repeat the transition from the Ethereum notice on Debot to Solana on GMGN.
    const index=trace?(n+1)%2:n%2
    const tab=tabs[index]
    const [chain,text]=cases[trace?2-index:extra?Math.floor(n/2)%cases.length:n%cases.length]
    await tab.bringToFront()
    await tab.evaluate(chain=>history.replaceState({},"","/?chain="+chain),chain==="xlayer"?"bsc":chain)
    if(remount){
      const old=await observeFrame(tab,Date.now()+10000,true)
      await tab.reload()
      assert(old.isDetached())
    }
    assert(proof.get()?.valid_until>Date.now(),"membership stopped")
    const connected=!!frame(tab)
    const sent=Date.now()
    submitted.add(n)
    updates.push({update_id:n+1,message:{message_id:n+1,chat:{type:"supergroup",id:-1000001},from:{id:101},text,date:Math.floor(sent/1000)+1}})
    await poll()
    const ingested=Date.now()
    const observed=await observeFrame(tab,sent+30000)
    const stages=trace?{switchMs:sent-began,ingestMs:ingested-sent,
      frameSeenMs:observed.firstSeen-sent,pullMs:trace.batchAt-sent}:undefined
    if(trace)assert(stages.pullMs>=0&&stages.pullMs<=observed.at-sent)
    const delay=observed.at-sent
    assert(delay<30000)
    assert.equal(observed.size,1)
    assert.equal(observed.chain,chain)
    assert.equal(observed.scheme,"dark")
    while(stats().ack===before&&Date.now()-observed.at<8000)await Bun.sleep(100)
    const confirmMs=Date.now()-sent
    assert.equal(stats().ack,before+1)
    await Bun.sleep(Math.max(0,began+10000-Date.now()))
    const notice=page.locator("#monitoring")
    const retry=db.query("SELECT attempts FROM monitor_retry WHERE user_id='u1' AND source_id='s1'").get()?.attempts??0
    const background=await notice.isVisible()
    const age=Date.now()-lastRead
    const probe=Date.now()
    const side=await run("!monitoring.hidden")
    const sideMs=Date.now()-probe
    const warning=retry>=2
    if(warning)retries++
    // Record the hidden tab separately and check what the user sees on return.
    const check=Date.now()
    const restore=previous!==warning||background!==warning
    if(restore){
      const refreshed=page.waitForResponse(r=>r.url()===origin+"/api/v2/me"&&r.ok(),{timeout:5000})
      await page.bringToFront()
      const response=await refreshed
      const me=await response.json()
      assert.deepEqual(me.monitoring,{paused:0,retrying:Number(warning)})
      await notice.waitFor({state:warning?"visible":"hidden",timeout:3000})
    }
    const desk=await notice.isVisible()
    const resumeMs=restore?Date.now()-check:null
    previous=warning
    console.log(JSON.stringify({sample:n+1,elapsed:Date.now()-start,site:index?"debot":"gmgn",chain,stages,scheme:observed.scheme,connected,delay,confirmMs,retry,age,background,resumeMs,desk,side,sideMs,renewals,...stats()}))
    assert.equal(desk,warning)
    assert.equal(side,warning)
    assert.equal(stats().ack,before+1)
    assert.deepEqual(errors,[])
  }
}

// A Chrome tab switch can replace the iframe. Retry observation only, never resubmit.
async function observeFrame(tab,deadline,beforeReload=false){
  let firstSeen
  while(Date.now()<deadline){
    await Bun.sleep(125)
    const host=frame(tab)
    if(!host)continue
    firstSeen??=Date.now()
    const state=await host.evaluate(()=>{
      const root=document.getElementById("cards")?.firstElementChild?.shadowRoot
      if(!root)return null
      const cards=Array.from(root.querySelectorAll("article")).filter(el=>el.checkVisibility()&&el.getBoundingClientRect().width>0)
      const card=cards[0]
      return {at:Date.now(),size:cards.length,chain:card?.querySelector(".chain")?.dataset.chain,
        scheme:card?getComputedStyle(card).colorScheme:null}
    }).catch(error=>{
      if(host.isDetached())return null
      throw error
    })
    if(!state)continue
    if(beforeReload){
      if(host!==frame(tab))continue
      assert.equal(state.size,0)
      return host
    }
    if(state.size)return {...state,firstSeen}
  }
  throw Error(beforeReload?"No initial reminder frame":"No visible card within the recovery window")
}
