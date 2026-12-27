import { observePoll, stopsPolling } from "./reception.js"
import { ingest } from "./ingest.js"
import { fail, id } from "./lib.js"

export function checkBot(me,url){
  if(!me?.is_bot||!/^\w{5,32}$/.test(me.username??""))return {code:"BOT_INVALID",error:"Telegram 未返回有效机器人身份。"}
  const name=me.username
  const mismatch=url?.toLowerCase()!=="https://t.me/"+name.toLowerCase()
  const privacy=me.can_read_all_group_messages!==true
  if(!mismatch&&!privacy)return
  const error=[
    "Token 对应 @"+name+"。",
    mismatch?(url?"填写的用户名不匹配。":"请确认这是专用测试机器人。"):"",
    privacy?"群隐私模式仍开启。请在 BotFather 使用 /setprivacy，选择该机器人并点 Disable，再重新核验。":"群隐私模式已关闭。"
  ].join("")
  return {name,error,code:privacy?(mismatch?"NAME_AND_PRIVACY":"PRIVACY_ON"):"CHECK_NAME"}
}

export async function receiver(db,settings,call){
  const me=await call("getMe")
  const issue=checkBot(me,settings.botUrl)
  if(issue)throw Object.assign(new Error(issue.error),{status:403,issue})
  const info=await call("getWebhookInfo")
  if(info?.url!=="")fail(409,"已有 Webhook，未开启轮询")
  const config={...settings,telegram:call,botId:String(me.id),webhookSecret:id()}
  const req=new Request(settings.origin,{headers:{"X-Telegram-Bot-Api-Secret-Token":config.webhookSecret}})
  return observePoll(settings, async ()=>{
    const offset=db.query("SELECT next_update FROM poll_offsets WHERE bot=?").get(config.botId)?.next_update
    const updates=await call("getUpdates",{offset,timeout:18,limit:50,
      allowed_updates:["message","edited_message","my_chat_member","callback_query"]})
    for(const body of updates){
      if(!settings.features.quota)fail(503,"监控服务维护中")
      await ingest({db,config,body,req,now:Date.now(),method:"POST",path:"/telegram/webhook",requestId:id()})
      db.query("INSERT OR REPLACE INTO poll_offsets VALUES(?,?)").run(config.botId,body.update_id+1)
    }
  })
}

export async function listen(poll){
  for(;;){
    const delay=await poll().then(()=>0,error=>{
      if(stopsPolling(error))throw error
      return Math.max(2,Number(error.retry)||0)*1000
    })
    if(delay)await Bun.sleep(delay)
  }
}

export function telegram(token){
  return async (action,body={})=>{
    const response=await fetch("https://api.telegram.org/bot"+token+"/"+action,{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
      signal:AbortSignal.timeout(["getMe","getChatMember"].includes(action)?5000:30000),redirect:"error"
    }).catch(error=>{throw Object.assign(new Error("Telegram 连接失败"),{name:error.name==="TimeoutError"?"TimeoutError":"NetworkError"})})
    const data=await response.json().catch(()=>null)
    if(!data?.ok){
      const message=({401:"Token 未通过验证",409:"检测到其他接收器，已停止轮询",429:"Telegram 限流，稍后重试"})[response?.status]
      throw Object.assign(new Error(message||"Telegram 请求失败"),{retry:data?.parameters?.retry_after,status:response.ok?503:response.status})
    }
    return data.result
  }
}

