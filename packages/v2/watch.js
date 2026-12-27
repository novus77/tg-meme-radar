import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
import {checkReceiver,receiverAddress} from "./receiver-check.js"
import {openWatchStore} from "./watch-store.js"
import {watchRpc} from "./watch-rpc.js"
import {schedule} from "./watch-cycle.js"
import {fail,integer} from "./lib.js"

// Observation has no user, session, payment or membership database.
export function startObservation({file,targets,read,notify}){
  if(!Array.isArray(targets)||!targets.length||targets.length>2||
    new Set(targets.map(t=>t?.network)).size!==targets.length)fail(422,"每条网络仅配置一个目标")
  const sources=targets.map(target=>{
    if(!target||Object.keys(target).some(key=>!["network","address","provider","start"].includes(key)))
      fail(422,"观察配置无效")
    const network=target.network
    const address=receiverAddress(network,target.address)
    const rpc=watchRpc(network,target.provider)
    return {network,address,start:integer(target.start,0,Number.MAX_SAFE_INTEGER),rpc:read?.[network]??rpc}
  })
  const store=openWatchStore(file)
  let stopped=false
  const jobs=sources.map(source=>{
    const network=source.network
    const scan=network==="bsc"?bscPage:solanaPage
    let spec
    let failures=0
    const rpc=(method,params)=>{
      if(stopped)fail(503,"已停止")
      return source.rpc(method,params)
    }
    async function collect(){
      const receiver=await checkReceiver(network,source.address,rpc)
      const target={...receiver,start:source.start}
      const previous=store.load(target)
      spec=target
      const options={rpc,target:target.target,fromBlock:target.start,fromSlot:target.start,
        checkpoint:previous,fixed:true,includePayer:true}
      const page=await scan(options)
      const added=store.commit(spec,previous,page)
      failures=0
      return {network,added,issues:page.issues?.length??0,retry:0}
    }
    function unavailable(error){
      if(stopped)return {network,stopped:true}
      const category=error.status===422?"identity":error.status===409?"evidence":"unavailable"
      // Both load and problem register missing targets. Only reuse a prior registration for error reporting.
      if(spec===undefined)spec=store.registered(source)
      failures=spec?store.problem(spec,category):failures+1
      return {network,error:category,added:0,retry:failures}
    }
    return schedule(async()=>{
      const result=await collect().catch(unavailable).catch(()=>({network,error:"storage",added:0,retry:++failures}))
      notify?.(result)
      return result
    })
  })
  return {
    async tick(){
      if(stopped)fail(409,"观察任务已停止")
      const results=await Promise.all(jobs.map(job=>job.tick()))
      return Object.fromEntries(results.map((row,i)=>[sources[i].network,row]))
    },
    summary:store.summary,
    start(interval){
      if(stopped)fail(409,"观察任务已停止")
      for(const job of jobs)job.start(interval)
    },
    async stop(){
      if(stopped)return
      stopped=true
      await Promise.all(jobs.map(job=>job.stop()))
      store.close()
    }
  }
}

async function main(){
  const action=Bun.argv[2]
  if(Bun.argv.length!==4||!["--once","--follow"].includes(action)||process.stdin.isTTY)
    fail(422,"须指定模式、独立库文件及标准输入")
  const text=await Bun.stdin.text()
  if(text.length>2048)fail(422,"配置过长")
  const targets=JSON.parse(text)
  const processData=row=>console.log(JSON.stringify({at:Date.now(),...row}))
  const job=startObservation({file:Bun.argv[3],targets,notify:processData})
  try{
    if(action==="--once"){
      const results=await job.tick()
      if(Object.values(results).some(r=>r.error))process.exitCode=1
      return
    }
    const end=Promise.withResolvers()
    process.once("SIGINT",end.resolve)
    process.once("SIGTERM",end.resolve)
    job.start(30000)
    await end.promise
  }finally{await job.stop()}
}

if(import.meta.main)await main().catch(()=>{
  console.error("只读观察未就绪。请核对模式、专用库路径与公开目标配置。禁止提交私钥。")
  process.exitCode=1
})
