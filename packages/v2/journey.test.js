import {test,expect} from "bun:test"
import {openDb} from "./db.js"
import {createHandler} from "./server.js"

test("私聊启动 → 设备码 → 工作台选群 → 群聊消息 → 暂停 → 撤销许可",async()=>{
  const db=openDb()
  const origin="https://radar.invalid"
  const botUrl="https://t.me/ExampleRadarBot"
  const webhookSecret=crypto.randomUUID()
  const replies=[]
  const telegram=async(method,data)=>{
    if(method==="getMe")return {id:88,can_read_all_group_messages:true}
    if(method==="getChatMember")return {user:{id:data.user_id},status:"member"}
    if(method==="sendMessage")replies.push(data)
    return {message_id:replies.length}
  }
  const api=createHandler(db,{origin,botUrl,botId:"88",webhookSecret,telegram,codeSecret:crypto.randomUUID()})
  const headers=new Headers({origin,"Content-Type":"application/json","X-Radar":"v2"})
  async function request(path,body,method=body?"POST":"GET",key){
    const h=new Headers(headers)
    if(key)h.set("Idempotency-Key",key)
    if(path==="/telegram/webhook")h.set("X-Telegram-Bot-Api-Secret-Token",webhookSecret)
    const res=await api(new Request(origin+"/api/v2"+path,{method,headers:h,body:JSON.stringify(body)}))
    const result=await res.json()
    expect([path,res.status,result.error]).toEqual([path,200,undefined])
    if(res.headers.has("set-cookie"))headers.set("cookie",res.headers.get("set-cookie").split(";")[0])
    return result
  }
  const from={id:105,first_name:"小北"}
  const chat={id:105,type:"private"}
  const message=(update_id,fields)=>request("/telegram/webhook",{update_id,message:{from,chat,message_id:update_id,date:Math.floor(Date.now()/1000),...fields}})
  await message(1,{text:"/start"})
  const buttons=replies.at(-1).reply_markup.inline_keyboard.flat()
  expect(buttons).toHaveLength(8)
  const callback_query={id:"event1",from,message:{chat,message_id:1},data:buttons.find(b=>b.text==="绑定工作台").callback_data}
  await request("/telegram/webhook",{update_id:2,callback_query})
  await request("/telegram/webhook",{update_id:3,callback_query})
  expect(replies).toHaveLength(2)
  const code=replies.at(-1).text.match(/\d{8}/)[0]
  await request("/auth/code/exchange",{target:"web",code,deviceName:"测试工作台"})
  expect((await request("/me")).quota.used).toBe(0)
  db.query("INSERT INTO bot_permits VALUES(?,?,?,?,NULL)").run("-40","107",Date.now()-1000,"fixture")
  const intent=await request("/group-intents",{mode:"invite"},"POST","select")
  expect((await request("/group-intents",{mode:"invite"},"POST","select")).intentId).toBe(intent.intentId)
  await message(4,{text:"/start "+new URL(intent.botUrl).searchParams.get("start")})
  const picker=replies.at(-1).reply_markup.keyboard[0][0].request_chat
  await message(5,{chat_shared:{request_id:picker.request_id,chat_id:-40,title:"群丁"}})
  expect((await request("/group-intents/"+intent.intentId)).state).toBe("active")
  const group=(await request("/sources")).items[0]
  expect(group.enabled).toBeTrue()
  await Bun.sleep(1010)
  await message(6,{chat:{id:-40,type:"supergroup"},text:"bsc 0x"+"c".repeat(40)})
  expect((await request("/signals")).events).toHaveLength(1)
  const paused=await request("/sources/"+group.id+"/monitor",{enabled:false,version:group.version},"PUT","pause")
  expect(paused.quota.used).toBe(0)
  expect((await request("/signals")).events).toHaveLength(0)
  db.query("UPDATE bot_permits SET revoked_at=?").run(Date.now())
  expect((await request("/sources")).items).toHaveLength(0)
  db.close()
})
