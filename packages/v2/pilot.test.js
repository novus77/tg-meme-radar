import {test,expect} from "bun:test"
import {openDb} from "./db.js"
import {pilot} from "./pilot.js"

const root="http://127.0.0.1:4260"
function fixture(username="MemeRadarV2_Pilot77Bot",url="",privacyOff=true){
  const db=openDb(),headers={origin:root,host:"127.0.0.1:4260","X-Radar":"v2","Content-Type":"application/json"}
  const steps=[]
  const p=pilot(db,()=>async (action,b)=>{
    steps.push(action)
    if(action==="getMe")return {username,is_bot:true,id:22,can_read_all_group_messages:privacyOff}
    if(action==="getWebhookInfo")return {url}
    if(action==="getChatMember")return {user:{id:b.user_id},status:b.user_id===22?"member":"creator"}
    if(action==="getUpdates")return new Promise(resolve=>{next=resolve})
    throw Error(action)
  })
  let next,number=0
  async function message(text,privateChat=false){
    next([{update_id:++number,message:{message_id:number,date:Math.floor(Date.now()/1000),text,
      from:{id:11,first_name:"pilot"},chat:privateChat?{type:"private",id:11}:{type:"supergroup",id:-42}}}])
    await Bun.sleep(10)
  }
  let operator
  async function query(path,body){
    const res=await p.fetch(new Request(root+path,{headers:path.startsWith("/pilot/")&&operator?{...headers,cookie:operator}:headers,method:body?"POST":"GET",body:JSON.stringify(body)}))
    if(res.headers.has("set-cookie")){
      const cookie=res.headers.get("set-cookie").split(";")[0]
      if(cookie.startsWith("pilot_operator="))operator=cookie
      else headers.cookie=cookie
    }
    return res
  }
  const connect=()=>query("/pilot/connect",{token:"123456:"+("x".repeat(35))})
  return {db,p,steps,message,query,connect}
}
test("只接受专用机器人，已有 Webhook 或隐私模式开启时停止",async()=>{
  for(const f of [fixture("wrong"),fixture(undefined,"https://example.org"),fixture(undefined,"",false)]){
    expect((await f.connect()).ok).toBeFalse()
    expect(f.steps.includes("getUpdates")).toBeFalse()
    f.db.close()
  }
})
test("本机独立接入，经私聊及群主绑定验证后才采集",async()=>{
  const f=fixture()
  expect((await f.query("/pilot/status")).status).toBe(403)
  expect((await f.connect()).ok).toBeTrue()
  const status=async()=> (await f.query("/pilot/status")).json()
  expect((await status()).reception.state).toBe("connecting")
  const ca="BSC 0x"+"a".repeat(40)
  await f.message(ca)
  await f.message("/start "+(await status()).challenge,true)
  expect(f.p.state.stage).toBe("bind")
  await f.message("/bind "+(await status()).code)
  expect(f.p.state.stage).toBe("confirm")
  await f.message(ca)
  expect(f.db.query("select count(*) n from mentions").get().n).toBe(0)
  expect((await f.query("/pilot/approve",{})).ok).toBeTrue()
  await Bun.sleep(1010)
  await f.message(ca)
  expect((await status()).reception.state).toBe("online")
  expect((await (await f.query("/api/v2/me")).json()).reception.state).toBe("online")
  const board=await (await f.query("/api/v2/boards")).json()
  expect(board.stats.mentions).toBe(1)
  f.p.stop()
  f.db.close()
})
