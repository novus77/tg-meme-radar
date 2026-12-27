// Isolated logs and anonymous geometry only. No network access or file output.
import assert from "node:assert/strict"
import {inspectSite,evaluateAnchor} from "./platform.js"

export function summarize(text,chains){
  const rows=text.split(/\r?\n/).filter(line=>line.startsWith("{")).map(line=>JSON.parse(line))
  const start=rows.shift()
  const result=rows.pop()
  assert(start.duration===1800000 && result.ok===true && result.elapsed>=start.duration)
  assert(result.renewals>=6 && result.retries>0)
  // The panel runner logs its counters before assertions, then emits the
  // identical summary with ok=true only after all assertions have passed.
  if(start.mode==="isolated Chrome" && rows.at(-1)?.submitted!=null && rows.at(-1).sample==null){
    const counts=rows.pop()
    assert(!Object.hasOwn(counts,"ok"))
    assert.deepEqual({...counts,ok:true},result)
  }
  assert(rows.every((v,i)=>Number.isSafeInteger(v.elapsed)&&v.elapsed>=0&&
    v.elapsed<result.elapsed&&(!i||v.elapsed>rows[i-1].elapsed)))
  const summary={live:false,durationMs:result.elapsed,renewals:result.renewals,retrySamples:result.retries}
  if(start.mode==="isolated"){
    assert(!chains)
    assert(result.polls===result.pulls && result.webChecks===result.polls && result.polls>0)
    assert(result.sent>0&&result.sent===result.acks&&rows.length>=110)
    assert(rows.every((v,i)=>v.remaining>0&&v.polls===v.pulls&&v.webChecks===v.polls&&
      (!i||v.acks>=rows[i-1].acks&&v.polls>rows[i-1].polls)))
    return {...summary,total:result.sent,acks:result.acks,polls:result.polls,maxGapMs:result.maxGap}
  }
  assert(start.mode==="isolated Chrome"&&[3,4].includes(chains))
  assert(result.submitted===120 && result.ack===120 && rows.length===120)
  assert.deepEqual(result.failed,[])
  assert.deepEqual(result.errors??[],[])
  const networks=["bsc","ethereum","solana","xlayer"].slice(0,chains)
  const bySite={gmgn:{},debot:{}}
  for(const [i,r] of rows.entries()){
    assert(r.sample===i+1&&r.ack===i+1&&r.site===(i%2?"debot":"gmgn"))
    assert(networks.includes(r.chain)&&!r.error&&r.scheme==="dark")
    assert(Number.isSafeInteger(r.delay)&&r.delay>=0&&r.delay<30000&&Number.isSafeInteger(r.confirmMs)&&r.confirmMs>=r.delay)
    assert(r.desk===(r.retry>=2)&&r.side===r.desk)
    const site=bySite[r.site]
    site[r.chain]=(site[r.chain]??0)+1
  }
  for(const site of Object.values(bySite))for(const key of networks)assert(site[key]===60/chains)
  const timings=key=>rows.map(row=>row[key]).sort((a,b)=>a-b)
  const delay=timings("delay")
  const confirmed=timings("confirmMs")
  const p95=Math.ceil(rows.length*.95)-1
  return {...summary,total:rows.length,acks:result.ack,pulls:result.count,bySite,p50:delay[59],
    p95:delay[p95],max:delay.at(-1),confirmP95:confirmed[p95],confirmMax:confirmed.at(-1)}
}

async function main(){
  const input=(await Bun.stdin.text()).trim()
  if(!input||input.length>1000000)throw Error()
  const cmd=Bun.argv[2]
  if(cmd==="site")return inspectSite(input)
  if(cmd==="anchor")return evaluateAnchor(JSON.parse(input),{safe:true,size:"compact",position:"tl"})
  if(cmd==="receiver")return summarize(input,0)
  if(cmd==="panel3"||cmd==="panel4")return summarize(input,Number(cmd.at(-1)))
  throw Error()
}

if(import.meta.main)await main().then(value=>console.log(JSON.stringify(value,null,2)),()=>{
  console.error("校验失败。请检查输入、模式、时长、样本、展示确认与续验记录。")
  process.exitCode=1
})
