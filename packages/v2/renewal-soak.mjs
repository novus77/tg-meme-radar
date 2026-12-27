// Isolated soak. Run from packages/v2 with bun --no-env-file renewal-soak.mjs.
// No Telegram connection, no network listener, no production credentials.
import assert from "node:assert/strict"
import {openDb,seed} from "./db.js"
import {receiver} from "./polling.js"
import {renewMembers} from "./ingest.js"
import {createHandler} from "./server.js"
import {issue} from "./auth.js"

const db=openDb()
seed(db)
db.exec("DELETE FROM mentions")
const start=Date.now()
console.log(JSON.stringify({start,mode:"isolated",duration:1800000}))
db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(start+300000)
const messages=[]
const faults=["timeout","recover","rate","recover","offline","offline","recover"]
const config={origin:"http://localhost",features:{quota:true},polling:true,botId:"77",botUrl:"https://t.me/test_bot"}
config.telegram=async(method,p)=>{
  if(method==="getMe")return {is_bot:true,username:"test_bot",id:77,can_read_all_group_messages:true}
  if(method==="getWebhookInfo")return {url:""}
  if(method==="getUpdates")return messages.splice(0)
  assert.equal(method,"getChatMember")
  if(p.user_id===102){
    const fault=faults.shift()
    if(fault==="timeout")throw new DOMException("fixture","TimeoutError")
    if(fault==="rate")throw Object.assign(Error(),{status:429,retry:20})
    if(fault==="offline")throw Object.assign(Error(),{status:503})
  }
  return {status:"member",user:{id:p.user_id}}
}
const poll=await receiver(db,config,config.telegram)
const handler=createHandler(db,config)
const user={id:"u2",role:"user"}
const web={Cookie:issue({db,config,now:start},user,"web").headers.get("Set-Cookie").split(";")[0]}
const ext={Authorization:"Bearer "+(await issue({db,config,now:start},user,"extension").json()).token,"X-Radar":"v2","Content-Type":"application/json"}
async function request(path,headers,body){
  const response=await handler(new Request(config.origin+"/api/v2/"+path,{headers,method:body?"POST":"GET",body:JSON.stringify(body)}))
  assert.equal(response.status,200)
  return response.json()
}
const count={polls:0,pulls:0,acks:0,webChecks:0,retries:0,renewals:0,maxGap:0}
let position={},proof=start+300000,last=start,next=start,renew=start,signal=start+3000,sent=0
const samples=["bsc 0x"+"1".repeat(40),"eth 0x"+"1".repeat(40),"So11111111111111111111111111111111111111112"]
while(last-start<1800000){
  await Bun.sleep(Math.max(0,next-Date.now()))
  const now=Date.now()
  count.maxGap=Math.max(count.maxGap,now-last)
  next=now+1000
  last=now
  if(now>=renew){
    await renewMembers(db,config)
    renew=now+15000
    const row=db.query("SELECT valid_until FROM members WHERE user_id='u2'").get()
    if(row.valid_until>proof)count.renewals++
    proof=row.valid_until
    console.log(JSON.stringify({elapsed:now-start,remaining:proof-now,...count}))
  }
  if(now>=signal && now-start<1795000){
    const text=samples[sent%3]
    sent++
    messages.push({update_id:sent,message:{message_id:sent,chat:{type:"supergroup",id:-1000002},from:{id:102},text,date:Math.floor(now/1000)+1}})
    signal=now+15000
  }
  await poll()
  count.polls++
  const me=await request("me",web)
  assert.equal(me.quota.used,1)
  assert.equal(me.monitoring.paused,0)
  assert.equal(me.reception.state,"online")
  count.webChecks++
  const batch=await request("alerts/pull",ext,position)
  if(count.pulls)assert.equal(batch.reset,false)
  count.pulls++
  assert.deepEqual(batch.monitoring,me.monitoring)
  if(batch.monitoring.retrying)count.retries++
  position={accessVersion:batch.accessVersion,session:batch.session,cursor:batch.cursor}
  if(batch.deliveryId){
    assert.equal(batch.events.length,1)
    assert.equal(batch.events[0].chain,["bsc","ethereum","solana"][count.acks%3])
    await request("alerts/ack",ext,{deliveryId:batch.deliveryId})
    count.acks++
  }
}
assert.equal(sent,count.acks)
assert(count.renewals>=6 && count.retries>0 && !faults.length)
console.log(JSON.stringify({elapsed:last-start,sent,...count,ok:true}))
db.close()
