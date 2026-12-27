import {integer} from "./lib.js"

export function schedule(scan){
  let running
  let timer
  let enabled=false
  function tick(){
    if(running)return Promise.resolve({busy:true})
    running=scan().finally(()=>{running=undefined})
    return running
  }
  function start(interval){
    integer(interval,10,86400000)
    if(enabled)return
    enabled=true
    async function cycle(){
      const result=await tick().catch(()=>({retry:1}))
      if(enabled)timer=setTimeout(cycle,Math.min(86400000,interval*2**Math.min(result.retry??0,5)))
    }
    void cycle()
  }
  async function stop(){
    enabled=false
    clearTimeout(timer)
    await running
  }
  return {tick,start,stop}
}
