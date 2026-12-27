import {test,expect} from "bun:test"
import {openDb,seed} from "./db.js"
import {ingest} from "./ingest.js"
import {access,preferences} from "./access.js"
import {projection} from "./projection.js"
import {createAlerts} from "./alerts.js"
import {hostSite} from "./extension/web-worker.js"
import {parseTarget} from "../sidepanel/target.js"
import {cardPreferences} from "./web/notification.js"
import {quote,resolveChain} from "./enrichment.js"

const ca="0x"+"ab".repeat(20)
const price=(stamp,other={})=>({chainIndex:"196",tokenContractAddress:ca,time:String(stamp),price:"0.123",marketCap:"67891",...other})
const nodes=(present,broken=false)=>async(chain,method,params)=>{
  if(method==="eth_chainId")return broken&&chain===196?"0x7a0":"0x"+chain.toString(16)
  if(method==="eth_getCode")return present.includes(chain)?"0x1234":"0x"
  expect(params[0].to).toBe(ca)
  return "0x"+"0".repeat(62)+"12"
}
test("未知产品保持待确认，离线核查不保留查询、凭据或原始链接",async()=>{
  const {inspectSite}=await import("./platform.js")
  for(const value of ["https://coinmarketcap.com/dexscan?test=secret","https://dexscan.invalid/not-a-product#secret"]){
    const result=inspectSite(value)
    expect(result.status).toBe("unconfirmed")
    expect(JSON.stringify(result)).not.toContain("secret")
    expect(parseTarget(value)).toBeUndefined()
    expect(hostSite({frameId:0,documentLifecycle:"active",documentId:"test",id:"test",tab:{},
      origin:new URL(value).origin,url:value},"test")).toBeUndefined()
  }
  expect(inspectSite("https://dexscreener.com/bsc/token").site).toBe("dex")
  const old=await import("../sidepanel/client.js")
  expect(old.gmgn({chain:"xlayer",ca})).toBeUndefined()
  expect(old.debot({chain:"xlayer",ca})).toBeUndefined()
  expect(old.fullPage({chain:"xlayer",ca},15)).toBeUndefined()
  for(const url of ["http://gmgn.ai","https://name@debot.ai/","https://gmgn.ai:3900/","https://web3.okx.com/wallet","https://web3.okx.com/a/../dex-swap"])
    expect(inspectSite(url).status).toBe("invalid")
})
test("OKX 离线几何复算左右、底部、避让、多候选、失焦及数据最小化",async()=>{
  const {evaluateAnchor}=await import("./platform.js")
  const box={x:570,y:14,width:329,height:70}
  const base={page:"market",width:1470,height:756,theme:"dark",scale:1,focused:true,bottom:false,
    frames:[{at:0,boxes:[box]},{at:300,boxes:[box]}],avoid:[]}
  const db=openDb()
  const p=cardPreferences(preferences({db,user:{id:"fixture"}}).prefs)
  const result=evaluateAnchor(base,p)
  expect(result).toMatchObject({state:"sample",left:{x:294},right:{x:907},live:false})
  expect(evaluateAnchor({...base,avoid:[{x:250,y:0,width:319,height:108}]},p).left.x).toBe(907)
  expect(evaluateAnchor({...base,bottom:true},p).left.bottom).toBeTrue()
  for(const fields of [{focused:false},{frames:[{at:0,boxes:[]},{at:201,boxes:[]}]},
    {frames:[base.frames[0],{at:230,boxes:[box,box]}]}, {frames:[base.frames[0],{at:500,boxes:[{...box,x:500}]}]}])
    expect(evaluateAnchor({...base,...fields},p).state).toBe("fixed")
  expect(()=>evaluateAnchor({...base,text:"not permitted"},p)).toThrow()
  expect(()=>evaluateAnchor({...base,avoid:[{...box,wallet:"not permitted"}]},p)).toThrow()
  db.close()
})
test("三条 EVM 链独立探测，只接受唯一部署和完整代币证据",async()=>{
  const db=openDb()
  const lookup=async evmRpc=>resolveChain({db,config:{marketLive:true,evmRpc,identify:async()=>({ok:true,chain:"bsc"})}},ca)
  expect(await lookup(nodes([196]))).toBe("xlayer")
  expect(await lookup(nodes([1]))).toBe("ethereum")
  expect(await lookup(nodes([56]))).toBe("bsc")
  expect(await lookup(nodes([56,196]))).toBeUndefined()
  expect(await lookup(nodes([]))).toBeUndefined()
  expect(await lookup(nodes([196],true))).toBeUndefined()
  expect(await lookup((chain,method,params)=>method==="eth_call"?"0x":nodes([196])(chain,method,params))).toBeUndefined()
  expect(await lookup((chain,method,params)=>chain===1?Promise.reject(Error("timeout")):nodes([196])(chain,method,params))).toBeUndefined()
  db.close()
})
test("X Layer 报价强校验网络、合约、时点和唯一性，缺市值不代填",async()=>{
  const {readXLayer}=await import("./xlayer.js")
  const now=Date.now()
  const one=price(now)
  const read=(...data)=>readXLayer({code:"0",data},ca,now)
  expect(read(one)).toMatchObject({cap:67891,updated:now,price:0.123})
  expect(read({...one,marketCap:"",fdv:"123"}).cap).toBeNull()
  for(const other of [{chainIndex:"1952"},{tokenContractAddress:"0x"+"1".repeat(40)},{time:"NaN"},
    {time:String(now-61000)},{time:String(now+50000)},{marketCap:"-4"},{marketCap:"12e900"}])
    expect(read({...one,...other})).toBeUndefined()
  expect(read(one,one)).toBeUndefined()
  expect(readXLayer({code:"51000",data:[one]},ca,now)).toBeUndefined()
})
test("X Layer 信号、行情与弹窗贯通，同一合约在 BSC 不串价",async()=>{
  const db=openDb()
  seed(db)
  const ctx={db,user:db.query("SELECT * FROM users WHERE id='u1'").get(),now:Date.now(),
    config:{demo:true,webhookSecret:"local",botId:"77"},url:new URL("http://localhost/?chain=xlayer")}
  const pull=createAlerts()
  const run=body=>pull({...ctx,method:"POST",session:{id:"x"},path:"/alerts/pull",body})
  const start=run({})
  const submit=(text,id)=>ingest({...ctx,method:"POST",user:null,path:"/telegram/webhook",
    req:new Request("http://localhost",{headers:{"X-Telegram-Bot-Api-Secret-Token":"local"}}),
    body:{update_id:id,message:{message_id:id,chat:{id:-1000001,type:"supergroup"},date:Math.floor(ctx.now/1000),from:{id:101},text}}})
  await submit("X Layer "+ca,701)
  await submit("XLayer BSC "+ca,702)
  await submit("X-Layer testnet "+ca,703)
  await submit("BSC "+ca,704)
  const updated=Date.now()-100
  const config={marketLive:true,xLayerMarket:async body=>{
    expect(body).toEqual([{chainIndex:"196",tokenContractAddress:ca}])
    return {code:"0",data:[price(updated)]}
  }}
  await quote({...ctx,config},"xlayer",ca)
  expect(db.query("SELECT count(*) n FROM mentions WHERE chain='xlayer'").get().n).toBe(1)
  const path="/tokens/xlayer/"+ca
  const read=()=>projection({...ctx,path,method:"GET"})
  expect(read().market).toMatchObject({cap:67891,updated})
  expect(read().discussion.stats.mentions).toBe(1)
  expect(projection({...ctx,method:"GET",path:"/tokens/bsc/"+ca}).market.cap).toBeNull()
  const packet=run(start)
  expect(packet.events.filter(e=>e.chain==="xlayer")[0].quote.cap).toBe(67891)
  expect(pull.metrics(ctx.now)).toMatchObject({outstanding:1,confirmed:0})
  pull({...ctx,method:"POST",session:{id:"x"},path:"/alerts/ack",body:{deliveryId:packet.deliveryId}})
  expect(pull.metrics(ctx.now)).toMatchObject({outstanding:0,confirmed:packet.events.length})
  expect(pull.metrics(ctx.now+31000)).toMatchObject({outstanding:0,confirmed:0})
  expect(access({...ctx,method:"PATCH",path:"/preferences",body:{version:1,prefs:{chain:"xlayer"}}}).prefs.chain).toBe("xlayer")
  db.close()
})

test("被偏好过滤的事件不会在换页、改选类型后补弹或卡住待确认位置",async()=>{
  const legacy=await import("../sidepanel/web-worker.js")
  const current=await import("./extension/web-worker.js")
  for(const create of [legacy.deliveryQueue,current.deliveryQueue]){
    const queue=create()
    const first={eventId:"1",revision:1,receivedAtMs:1,eligible:["normal"],operation:"upsert"}
    const hidden={...first,eventId:"2",eligible:["person"]}
    queue.add([hidden,first],1,["normal"])
    expect(queue.read(2)).toEqual([first])
    queue.add([],3,["person"])
    expect(queue.read(4)).toEqual([])
    queue.add([{...hidden,revision:2}],5,["person"])
    expect(queue.read(6)).toEqual([])
    queue.add([{...hidden,eventId:"3",eligible:["normal","person"]}],7,["person"])
    expect(queue.read(8).length).toBe(1)
  }
})

test("验收汇总拒绝残缺、少续验、漏确认或重复行，不接受日志自报成功",async()=>{
  const {summarize}=await import("./verify-local.mjs")
  const begin={mode:"isolated Chrome",duration:1800000,start:10}
  const samples=Array.from({length:120},(_,i)=>({sample:i+1,elapsed:i*15000+9000,delay:1500,confirmMs:2200,
    site:i%2?"debot":"gmgn",chain:["bsc","solana","ethereum","xlayer"][Math.floor(i/2)%4],scheme:"dark",
    retry:0,desk:false,side:false,ack:i+1}))
  const last={ok:true,submitted:120,ack:120,count:1800,elapsed:1800000,renewals:6,retries:1,failed:[],errors:[]}
  const read=(items,extra={})=>summarize([begin,...items,{...last,...extra}].map(item=>JSON.stringify(item)).join("\n"),4)
  expect(read(samples)).toMatchObject({live:false,total:120,p95:1500,confirmP95:2200})
  const stats={...last}
  delete stats.ok
  expect(read([...samples,stats])).toEqual(read(samples))
  expect(()=>read([...samples,{...stats,ack:119}])).toThrow()
  for(const records of [samples.slice(1),samples.with(30,samples[29]),samples.with(29,{...samples[29],ack:29}),
    samples.with(0,{...samples[0],confirmMs:900}),samples.with(1,{...samples[1],side:true})])
    expect(()=>read(records)).toThrow()
  for(const extra of [{ok:false},{submitted:119},{renewals:4},{elapsed:1760000},{errors:["page"]}])
    expect(()=>read(samples,extra)).toThrow()
  expect(()=>summarize(JSON.stringify(last),4)).toThrow()
})

test("行情耗时按实际调用计数，不把未配置、拒收、缓存或失败当作成功",async()=>{
  const {admin}=await import("./admin.js")
  const db=openDb()
  seed(db)
  const ctx={db,user:{role:"admin",id:"ops"},path:"/admin/overview",method:"GET",now:Date.now(),config:{marketLive:true}}
  const inspect=()=>admin({...ctx,now:Date.now()}).metrics
  expect(inspect().lookups).toEqual([])
  await quote(ctx,"xlayer",ca)
  expect(inspect().lookups).toEqual([])
  ctx.config.xLayerMarket=async()=>({code:"0",data:[price(Date.now())]})
  const next="0x"+"ef".repeat(20)
  await quote(ctx,"xlayer",next)
  ctx.config.xLayerMarket=()=>{throw Error("upstream")}
  await quote(ctx,"xlayer","0x"+"f1".repeat(20))
  const last="0x"+"1a".repeat(20)
  ctx.config.xLayerMarket=async()=>({code:"0",data:[price(Date.now(),{tokenContractAddress:last})]})
  await quote(ctx,"xlayer",last)
  await quote(ctx,"xlayer",last)
  const rows=inspect().lookups
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({chain:"xlayer",requests:3,valid:1,caps:1})
  expect(rows[0].avgMs).toBeGreaterThanOrEqual(0)
  expect(JSON.stringify(rows)).not.toContain(last)
  db.run("UPDATE admin_roles SET permission='billing'")
  expect(inspect()).toBeNull()
  db.close()
})

test("裸 CA 从模拟更新进入三网核验和独立行情，监控撤回后不写入",async()=>{
  for(const stop of [true,false]){
    const db=openDb()
    seed(db)
    const start=Promise.withResolvers()
    const allow=Promise.withResolvers()
    const probe=nodes([196])
    const config={botId:"77",marketLive:true,webhookSecret:"fixture",
      async evmRpc(chain,method,params){
        if(chain===196&&method==="eth_getCode"){
          start.resolve()
          await allow.promise
        }
        return probe(chain,method,params)
      },
      xLayerMarket:async()=>({code:"0",data:[price(Date.now(),{symbol:"XL",name:"X Layer Fixture"})]})}
    const now=Date.now()
    await ingest({db,config,now,method:"POST",path:"/telegram/webhook",
      req:new Request("http://localhost",{headers:{"X-Telegram-Bot-Api-Secret-Token":"fixture"}}),
      body:{update_id:881,message:{message_id:881,chat:{id:-1000001,type:"supergroup"},
        date:Math.floor(now/1000),from:{id:101},text:ca}}})
    await start.promise
    if(stop)db.run("UPDATE monitors SET enabled=0")
    allow.resolve()
    await Bun.sleep(0)
    const result=db.query("SELECT m.chain,q.cap,q.symbol FROM mentions m LEFT JOIN quotes q USING(chain,ca) WHERE message_id='881'").all()
    expect(result).toEqual(stop?[]:[{chain:"xlayer",cap:67891,symbol:"XL"}])
    db.close()
  }
})
