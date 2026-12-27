import {observePoll,reception,stopsPolling} from "./reception.js"
import {telegram} from "./polling.js"
import {openDb} from "./db.js"
import {createHandler} from "./server.js"
import {ingest,renewMembers} from "./ingest.js"
import {issue} from "./auth.js"
import {access} from "./access.js"
import {admin} from "./admin.js"
import {fail,id,service} from "./lib.js"

const origin="http://127.0.0.1:4260"
const expected="MemeRadarV2_Pilot77Bot"
const headers={"Cache-Control":"no-store","Content-Security-Policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}
export function pilot(db,transport=telegram){
  const config={demo:false,polling:true,features:{menu:false,codes:false},origin,telegramEnabled:false,webhookSecret:id(),extensionOrigin:""}
  const api=createHandler(db,config)
  const state={stage:"setup",updates:0,last:0,error:"",memberSeen:false}
  const operator=id()
  let challenge=id().replaceAll("-","")
  let call,user,request,offset,expires,working=false,stopped=false
  function ctx(path,body={}){
    return {db,config,path,body,user,method:"POST",now:Date.now()}
  }
  async function processUpdate(update){
    const m=update.message
    if(update.my_chat_member?.new_chat_member?.user?.id===Number(config.botId))
      state.memberSeen=update.my_chat_member.new_chat_member.status==="member"
    if(state.stage==="identify"&&Date.now()<expires&&m?.chat?.type==="private"&&m.from?.id===m.chat.id&&
        !m.from.is_bot&&m.text==="/start "+challenge){
      user={id:id(),telegram_id:String(m.from.id),name:"测试群主",role:"user"}
      db.query("INSERT INTO users(id,telegram_id,name) VALUES(?,?,?)").run(user.id,user.telegram_id,user.name)
      request=access(ctx("/source-requests",{name:"V2 隔离测试群"}))
      expires=Date.now()+900000
      state.stage="bind"
    }
    if(m?.text?.startsWith("/bind")&&(state.stage!=="bind"||String(m.from?.id)!==user.telegram_id||m.text!=="/bind "+request.bindCode))return
    await ingest({...ctx("/telegram/webhook",update),req:new Request(origin,{headers:{"X-Telegram-Bot-Api-Secret-Token":config.webhookSecret}})})
    if(state.stage==="bind"&&m?.text==="/bind "+request.bindCode){
      if(db.query("SELECT chat_id FROM requests WHERE id=?").get(request.id)?.chat_id)state.stage="confirm"
      else state.bindingError="请由实际群主关闭匿名发送，并确认机器人是群内普通成员后重试。"
    }
  }
  async function poll(){
    const receive=observePoll(config,async()=>{
      const batch=await call("getUpdates",{offset,timeout:18,limit:50,allowed_updates:["message","edited_message","my_chat_member"]})
      state.last=Date.now()
      state.error=""
      for(const update of batch){
        await processUpdate(update)
        offset=update.update_id+1
        state.updates++
      }
    })
    while(!stopped){
      try{
        await receive()
      }catch(error){
        if(stopsPolling(error)){stopped=true;state.error="接收已停止";return}
        state.error="接收异常，正在重试"
        await Bun.sleep(Math.max(3000,(error.retry||0)*1000))
      }
    }
  }
  async function connect(body){
    if(state.stage!=="setup")fail(409,"已连接，请使用原窗口")
    const token=body.token?.trim()
    if(!/^\d{6,14}:[A-Za-z0-9_-]{30,60}$/.test(token))fail(422,"请检查 Token 格式")
    const send=transport(token)
    const bot=await send("getMe")
    if(!bot.is_bot||bot.username?.toLowerCase()!==expected.toLowerCase())fail(403,"机器人不匹配，未启动收信")
    if((await send("getWebhookInfo")).url)fail(409,"已有 Webhook，已保留原配置并停止接入")
    if(bot.can_read_all_group_messages!==true)fail(422,"请在 BotFather 关闭此测试机器人的群隐私模式，再以普通成员身份重新加群。")
    config.botId=String(bot.id)
    config.getChatAdministrators=chat=>send("getChatAdministrators",{chat_id:chat})
    config.getChatMember=async (chat,uid)=>{
      const result=await send("getChatMember",{chat_id:chat,user_id:Number(uid)})
      return String(result?.user?.id)===String(uid)?result:null
    }
    call=send
    state.stage="identify"
    expires=Date.now()+900000
    poll()
    return Response.json({ok:true},{headers:{...headers,"Set-Cookie":"pilot_operator="+operator+"; HttpOnly; SameSite=Strict; Path=/pilot"}})
  }
  async function approve(){
    if(!["confirm","verify","active"].includes(state.stage))fail(409,"请先绑定测试群")
    if(state.stage==="confirm"){
      await ingest(ctx("/bindings/"+request.id+"/confirm"))
      db.run("INSERT OR IGNORE INTO users(id,name,role) VALUES('local-ops','隔离审核','admin')")
      db.run("INSERT OR IGNORE INTO admin_roles VALUES('local-ops','review')")
      admin({...ctx("/admin/requests/"+request.id+"/decision",{approve:true}),user:{id:"local-ops",role:"admin"}})
      state.stage="verify"
    }
    const source=db.query("SELECT s.id FROM sources s JOIN requests r ON s.chat_id=r.chat_id WHERE r.id=? AND s.visibility='private'").get(request.id)
    const valid=await ingest(ctx("/sources/"+source.id+"/verify"))
    if(!valid.verified)fail(403,"成员核验未通过")
    access({...ctx("/sources/"+source.id+"/monitor",{enabled:true}),method:"PUT",user:db.query("SELECT * FROM users WHERE id=?").get(user.id)})
    state.stage="active"
    return issue(ctx(""),user,"web")
  }
  return {
    state,stop(){stopped=true},
    async renew(){if(state.stage==="active"&&!stopped)await renewMembers(db,config)},
    async fetch(req){
      const url=new URL(req.url)
      if(req.headers.get("host")!==new URL(origin).host)return new Response(null,{status:403})
      const path=url.pathname
      if(path==="/api/v2/telegram/webhook")return new Response(null,{status:404})
      if(path==="/pilot"||path==="/pilot.js"||path==="/assets/pilot.js")return new Response(Bun.file(import.meta.dir+"/web/"+(path==="/pilot"?"pilot.html":"pilot.js")),{headers})
      if(!path.startsWith("/pilot/"))return api(req)
      const isOperator=req.headers.get("cookie")?.split(/;\s*/).includes("pilot_operator="+operator)
      if(path==="/pilot/health")return Response.json({mode:"member",stage:state.stage,updates:state.updates,last:state.last,memberSeen:state.memberSeen,stopped,mentions:db.query("SELECT count(*) n FROM mentions WHERE removed=0").get().n},{headers})
      if(path==="/pilot/status"&&isOperator)return Response.json({...state,reception:reception(config,service(db,"bot"),Date.now()),expires,challenge:state.stage==="identify"?challenge:undefined,code:state.stage==="bind"?request.bindCode:undefined},{headers})
      if(req.method!=="POST"||req.headers.get("origin")!==origin||req.headers.get("X-Radar")!=="v2"||(!isOperator&&path!=="/pilot/connect"))return new Response(null,{status:403})
      if(working)return Response.json({error:"请稍候"},{status:409,headers})
      working=true
      try{
        if(path==="/pilot/connect")return await connect(await req.json())
        if(path==="/pilot/approve")return await approve()
        if(path==="/pilot/refresh"&&Date.now()>=expires&&["identify","bind"].includes(state.stage)){
          challenge=id().replaceAll("-","")
          if(state.stage==="bind")request=access(ctx("/source-requests",{name:"V2 隔离测试群"}))
          expires=Date.now()+900000
          return Response.json({ok:true},{headers})
        }
        if(path==="/pilot/extension"){
          const {key}=await req.json()
          if(!/^[a-p]{32}$/.test(key))fail(422,"扩展 ID 无效")
          config.extensionOrigin="chrome-extension://"+key
          return Response.json({ok:true},{headers})
        }
        return new Response(null,{status:404})
      }catch(error){
        return Response.json({error:error.status?error.message:"配置失败，请检查连接"},{status:400,headers})
      }finally{working=false}
    }
  }
}
if(import.meta.main){
  const instance=pilot(openDb())
  Bun.serve({hostname:"127.0.0.1",port:4260,fetch:instance.fetch,maxRequestBodySize:32768})
  setInterval(()=>instance.renew().catch(()=>{}),60000)
  console.log(origin+"/pilot")
}
