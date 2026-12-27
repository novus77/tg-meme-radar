import {showReception} from "./reception.js"
const by=id=>document.getElementById(id)
async function sync(){
  const res=await fetch("/pilot/status",{signal:AbortSignal.timeout(5000)})
  if(!res.ok){
    by("reception").hidden=true
    if(res.status>=500)return showReception(by("reception"),{state:"unavailable"})
    const health=await (await fetch("/pilot/health")).json()
    if(health.stage!=="setup"){
      by("setup").hidden=true
      by("error").textContent="已有测试会话，请回原浏览器窗口操作。"
    }
    return
  }
  const s=await res.json()
  for(const name of ["setup","identify","bind","approve","active"])
    by(name).hidden=name!==(s.stage==="confirm"||s.stage==="verify"?"approve":s.stage)
  by("refresh").hidden=Date.now()<s.expires||!["identify","bind"].includes(s.stage)
  if(s.challenge)by("start").href="https://t.me/MemeRadarV2_Pilot77Bot?start="+s.challenge
  by("command").textContent=s.code?"/bind "+s.code:""
  by("bindingError").textContent=s.bindingError||""
  showReception(by("reception"),s.reception,true)
  by("summary").textContent="已处理 "+s.updates+" 条更新"
}
async function submit(path,body={}){
  by("error").textContent=""
  const res=await fetch("/pilot/"+path,{method:"POST",headers:{"Content-Type":"application/json","X-Radar":"v2"},body:JSON.stringify(body)})
  if(!res.ok)by("error").textContent=(await res.json()).error
  if(res.ok&&path==="extension")by("key").value=""
  await sync()
}
by("connect").onsubmit=e=>{
  e.preventDefault()
  const token=by("token").value
  by("token").value=""
  submit("connect",{token}).catch(()=>by("error").textContent="请检查本机服务")
}
by("yes").onclick=()=>submit("approve")
by("refresh").onclick=()=>submit("refresh")
by("ext").onsubmit=e=>{e.preventDefault();submit("extension",{key:by("key").value.trim()})}
async function refresh(){
  await sync().catch(()=>showReception(by("reception"),{state:"service"}))
  setTimeout(refresh,2500)
}
refresh()
