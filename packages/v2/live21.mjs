import {mkdtemp,rm} from "node:fs/promises"
import {reception} from "./reception.js"
import {service} from "./lib.js"
import {openDb} from "./db.js"
import {receiver,listen,telegram,checkBot} from "./polling.js"
import {createHandler} from "./server.js"
import {renewMembers} from "./ingest.js"
import {build} from "./extension/build.js"

const origin="http://127.0.0.1:4272"
const key=crypto.randomUUID()
const command="/start "+crypto.randomUUID().replaceAll("-","")
const db=openDb()
const config={origin,marketLive:true,polling:true,demo:false,codeSecret:crypto.randomUUID(),features:{quota:true,menu:true,groups:true,codes:true,extension:true}}
const state={active:false,paired:false,ready:false,heartbeat:0}
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'"}
let handler,connecting=false
function health(){
  const count=table=>db.query("SELECT count(*) n FROM "+table).get().n
  const devices=kind=>db.query("SELECT count(*) n FROM sessions WHERE kind=? AND revoked_at IS NULL AND expires_at>?").get(kind,Date.now()).n
  return {...state,reception:reception(config,service(db,"bot"),Date.now()),web:devices("web"),extension:devices("extension"),groups:count("monitors WHERE enabled"),mentions:count("mentions WHERE NOT removed"),sentFailures:count("audit WHERE action='send.failed'")}
}
async function connect({name,title,token}){
  if(!/^\d{6,15}:[\w-]{25,100}$/.test(token)||!title?.trim())throw Object.assign(Error(),{status:422})
  const call=telegram(token)
  const me=await call("getMe")
  if(await Bun.file(import.meta.dir+"/../../.radar/"+me.id+".sqlite").exists())throw Object.assign(Error(),{status:400})
  const issue=checkBot(me,name?"https://t.me/"+name:"")
  if(issue)throw Object.assign(Error(),{issue})
  config.botUrl="https://t.me/"+me.username
  config.botId=String(me.id)
  const since=Math.floor(Date.now()/1000)
  let actor,group
  async function isolated(method,body){
    if(method!=="getUpdates"){
      if(["sendMessage","editMessageText"].includes(method)&&(!actor||String(body.chat_id)!==String(actor)))return null
      return call(method,body)
    }
    const batch=await call(method,body)
    state.heartbeat=Date.now()
    const accepted=[]
    for(const event of batch){
      const msg=event.message||event.edited_message||event.my_chat_member||event.callback_query?.message
      const from=event.callback_query?.from||msg?.from
      if(!msg||(!event.callback_query&&msg.date<since))continue
      if(msg.chat.type==="private"){
        if(!actor&&event.message&&msg.text===command&&from?.id===msg.chat.id&&!from.is_bot&&!msg.forward_origin){
          actor=from.id
          state.paired=true
          msg.text="/start"
        }
        if(!actor||from?.id!==actor||msg.chat.id!==actor)continue
        const selected=msg.chat_shared
        if(selected&&!group&&Number.isSafeInteger(selected.chat_id)&&selected.chat_id<0&&
          db.query("SELECT 1 FROM bot_requests WHERE telegram_id=? AND request_id=? AND state='pending' AND expires_at>?").get(String(actor),selected.request_id,Date.now())){
          const info=await call("getChat",{chat_id:selected.chat_id}).catch(()=>null)
          if(info?.title===title&&["group","supergroup"].includes(info.type)){
            const admins=await call("getChatAdministrators",{chat_id:info.id}).catch(()=>[])
            const owner=admins.find(m=>m.status==="creator")?.user.id
            if(owner){
              db.query("INSERT INTO bot_permits VALUES(?,?,?,?,NULL)").run(String(info.id),String(owner),Date.now(),"local-confirmation",)
              group=info.id
              state.error=""
            }else state.error="无法核验测试群资料，请检查机器人是否已入群。"
          }else state.error="群名不匹配或机器人未入群，请检查后重新选群。"
        }
        accepted.push(event)
      }else if(group&&msg.chat.id===group) accepted.push(event)
    }
    if(batch.length&&accepted.at(-1)!==batch.at(-1))accepted.push({update_id:batch.at(-1).update_id})
    return accepted
  }
  const poll=await receiver(db,config,isolated)
  config.telegram=isolated
  handler=createHandler(db,config)
  state.active=true
  listen(poll).catch(()=>{state.error="";state.active=false})
  setInterval(async()=>{
    if(!state.active)return
    state.renewalFailed=await renewMembers(db,config).then(()=>false,()=>true)
  },15000)
}
const server=Bun.serve({hostname:"127.0.0.1",port:4272,maxRequestBodySize:16384,async fetch(req,s){
  if(req.headers.get("Host")!=="127.0.0.1:4272")return new Response(null,{status:403})
  const path=new URL(req.url).pathname
  if(path==="/health")return Response.json(health(),{headers})
  if(path==="/assets/reception.js"||path==="/assets/reception.css")return new Response(Bun.file(import.meta.dir+"/web/"+path.slice(8)),{headers})
  if(path==="/setup")return new Response(Bun.file(import.meta.dir+"/live21.html"),{headers})
  if(path==="/control"){
    if(req.method!=="POST"||req.headers.get("origin")!==origin||req.headers.get("X-Test")!==key)return new Response(null,{status:403})
    const body=await req.json()
    if(body.token&&!handler&&!connecting&&state.ready){
      connecting=true
      state.diagnostic=""
      try{await connect(body)}
      catch(e){
        const issue=e.issue||({400:{code:"PRODUCTION",error:"发现已有正式数据，请改用独立测试 Bot。"},
          401:{code:"TOKEN_INVALID",error:"Telegram 拒绝了 Token，请检查是否已过期或被重置。"},
          403:{code:"API_DENIED",error:"Telegram 拒绝访问，无法确认机器人状态。"},
          404:{code:"TOKEN_INVALID",error:"Telegram 无法识别这个 Token。"},
          409:{code:"WEBHOOK",error:"已有 Webhook，未启动轮询。"},
          422:{code:"FORMAT",error:"请检查 Token 是否完整，并填写测试群名。"},
          429:{code:"LIMITED",error:"Telegram 请求限频，请稍后重试。"}
        })[e.status]||{code:"NETWORK",error:"Telegram 连接失败，请稍后再试。"}
        state.diagnostic=issue.code
        return Response.json(issue,{headers})
      }
      finally{connecting=false}
    }
    return Response.json({...health(),command:state.paired?null:command},{headers})
  }
  if(!handler&&path==="/api/v2/config")return Response.json({demo:false,botUrl:""},{headers})
  return handler?handler(req,s):new Response("请先在测试窗口完成连接",{status:503})
}})
const dir=await mkdtemp("/tmp/meme-live21-")
await build(dir,origin,false)
const {chromium}=await import(Bun.env.PLAYWRIGHT_CORE)
const browser=await chromium.launchPersistentContext("",{headless:false,executablePath:Bun.env.TEST_CHROME,viewport:null,args:["--disable-extensions-except="+dir,"--load-extension="+dir,"--disable-background-networking","--disable-save-password-bubble","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]})
browser.on("close",async()=>{server.stop(true);await rm(dir,{recursive:true,force:true});process.exit(0)})
const worker=browser.serviceWorkers()[0]||await browser.waitForEvent("serviceworker",{timeout:12000})
config.extensionOrigin=new URL(worker.url()).protocol+"//"+new URL(worker.url()).host
const page=browser.pages()[0]
await page.goto(config.extensionOrigin+"/side.html")
await page.evaluate(async()=>chrome.sidePanel.open({windowId:(await chrome.windows.getCurrent()).id}))
await page.goto(origin+"/setup#"+key)
state.ready=true
console.log("V2.1 isolated Chrome ready")
