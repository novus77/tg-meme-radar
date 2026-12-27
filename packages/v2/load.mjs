// Synthetic, in-process requests only. Never opens a port or contacts Telegram.
import {openDb,seed} from "./db.js"
import {createHandler} from "./server.js"
import {hash} from "./lib.js"

const seconds=Number(Bun.argv[2]??10)
const rate=Number(Bun.argv[3]??10)
if(!Number.isInteger(seconds)||seconds<1||seconds>3600||![10,50].includes(rate))throw Error("bun load.mjs <1..3600> <10|50>")
const db=openDb()
seed(db)
const webhookSecret=crypto.randomUUID()
const api=createHandler(db,{demo:true,webhookSecret})
const now=Date.now()
const origin="http://localhost/api/v2"
const times={boards:[],pull:[],webhook:[]}
const users=Array.from({length:200},(_,i)=>{
  const uid="load"+i
  const chat=i%100
  const token=crypto.randomUUID()
  if(i<100){
    db.query("INSERT INTO chats(id,telegram_id,owner_id,consent_at) VALUES(?,?,?,?)").run(uid,String(-20000-i),"901",now-5000)
    db.query("INSERT INTO sources VALUES(?,?,?,'private',1,?,NULL)").run(uid,uid,uid,now-5000)
  }
  db.query("INSERT INTO users(id,name) VALUES(?,?)").run(uid,uid)
  db.query("INSERT INTO sessions VALUES(?,?,?,'extension',?,?,?,NULL)").run(uid,uid,hash(token),now,now,now+7200000)
  db.query("INSERT INTO members VALUES(?,?,1,?,?,0)").run(uid,"load"+chat,now-5000,now+7200000)
  db.query("INSERT INTO monitors VALUES(?,?,1,0,?)").run(uid,"load"+chat,now-5000)
  return {token,chat,position:{}}
})
async function request(kind,user,body){
  const start=performance.now()
  const response=await api(new Request(origin+({boards:"/boards",pull:"/alerts/pull",webhook:"/telegram/webhook"})[kind],{
    method:body?"POST":"GET",body:JSON.stringify(body),headers:{"Content-Type":"application/json","X-Radar":"v2",
      ...(user?{Authorization:"Bearer "+user.token}:{"X-Telegram-Bot-Api-Secret-Token":webhookSecret})}
  }))
  if(!response.ok)throw Error(kind+" "+response.status)
  const result=await response.json()
  times[kind].push(performance.now()-start)
  if(result.events?.some(event=>event.sourceId!=="load"+user.chat))throw Error("来源越界")
  if(kind==="pull")user.position={cursor:result.cursor,session:result.session,accessVersion:result.accessVersion}
}
const start=performance.now()
for(let i=0;i<seconds*rate;i++){
  const chat=i%100
  await request("webhook",null,{update_id:i+1,message:{message_id:i+1,date:Math.floor(Date.now()/1000),
    chat:{id:-20000-chat,type:"supergroup"},from:{id:1000+i},text:"bsc 0x"+"1".repeat(40)}})
  for(let j=i%rate;j<users.length;j+=rate){
    const u=users[j]
    await request("pull",u,u.position)
    if((Math.floor(i/rate)+j)%5===0)await request("boards",u)
  }
  await Bun.sleep(Math.max(0,start+(i+1)*1000/rate-performance.now()))
}
const received=db.query("SELECT COUNT(*) n FROM mentions WHERE chat_id LIKE 'load%'").get().n
if(received!==seconds*rate)throw Error("提及数量不符")
console.log(JSON.stringify({seconds,elapsedMs:Math.round(performance.now()-start),rate,groups:100,devices:200,received,
  api:Object.fromEntries(Object.entries(times).map(([key,values])=>[key,{count:values.length,p95Ms:+values.sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1].toFixed(3)}]))},null,2))
db.close()
