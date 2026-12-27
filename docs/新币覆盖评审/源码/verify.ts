import {readDeployment,deploymentRpc} from '../../../packages/telegram/eth-time'
import {readLaunchEvidence} from '../../../packages/telegram/launch-evidence'
import {sol,bsc} from '../../../packages/telegram/rpc'
import {appendFileSync,existsSync} from 'node:fs'
if(!Bun.argv.includes('--public'))throw Error('--public')
const eth=Bun.argv.includes('--eth')
const log=eth?'eth-proof':'sale-proof'
const seen=new Set(existsSync('raw/'+log+'.jsonl')?(await Bun.file('raw/'+log+'.jsonl').text()).trim().split('\n').filter(Boolean).map(l=>JSON.parse(l).ca):[])
const slots=new Map<string,number[]>()
let tape:unknown[]=[]
const send=async(url:string,init:RequestInit)=>{
 const q=slots.get(url)||[],limit=url===deploymentRpc?10:url===sol||url===bsc?8:4
 slots.set(url,q)
 if(q.length>=limit)await Bun.sleep(Math.max(0,q.shift()!+61000-Date.now()))
 q.push(Date.now())
 const r=await fetch(url,{...init,signal:AbortSignal.timeout(6000)})
 const data=await r.clone().json().catch(()=>null)
 tape.push({time:Date.now(),url,body:init.body,status:r.status,data:url.includes('blockscout')?{hash:data?.hash,tx:data?.creation_transaction_hash}:data})
 if(r.status===429)await Bun.sleep(Math.max(61,Number(r.headers.get('retry-after'))||0)*1000)
 return r
}
async function check(chain:'ethereum'|'bsc'|'solana',ca:string){
 if(seen.has(ca))return
 seen.add(ca);tape=[]
 const result=await (chain==='ethereum'?readDeployment(ca,send,Date.now()):readLaunchEvidence({chain,ca},send,Date.now(),false)).catch(()=>({reason:'request_failed'}))
 appendFileSync('raw/'+log+'.jsonl',JSON.stringify({ca,chain,at:Date.now(),result,tape},(_,v)=>typeof v==='bigint'?String(v):v)+'\n')
}
if(eth){
 for(let i=1;i<=10&&seen.size<100;i++){
  let path='raw/eth'+i+'.json'
  if(!existsSync(path))continue
  for(const row of (await Bun.file(path).json()).data){
   const ca=row.relationships.base_token.data.id.slice(4).toLowerCase()
   if(/^0x[a-f0-9]{40}$/.test(ca)&&seen.size<100)await check('ethereum',ca)
  }
 }
}else{
 const a=(await Bun.file('raw/CT_501.json').json()).data,b=(await Bun.file('raw/56.json').json()).data
 for(let i=0;i<Math.max(a.length,b.length);i++){
 if(a[i])await check('solana',a[i].contractAddress)
 if(b[i])await check('bsc',b[i].contractAddress.toLowerCase())
 }
}
