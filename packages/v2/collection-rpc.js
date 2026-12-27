import {fail,integer} from "./lib.js"

const allowed=new Set(["eth_chainId","eth_call","eth_getBlockByNumber","eth_getLogs","eth_getTransactionReceipt",
  "getGenesisHash","getAccountInfo","getSignaturesForAddress","getTransaction"])

export function localRpc(url,timeout=3000){
  const endpoint=new URL(url)
  if(!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url)||!endpoint.port)fail(403,"只允许本机回放")
  integer(timeout,1,30000)
  let sequence=0
  return async function request(method,params=[]){
    if(!allowed.has(method))fail(403,"仅支持只读查询")
    const id=++sequence
    const response=await fetch(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(timeout),
      headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",method,id,params})})
    if(!response.ok)fail(503,"读取节点失败")
    const body=await response.json()
    if(body?.jsonrpc!=="2.0"||body.id!==id||"error" in body||!("result" in body))fail(503,"节点回包异常")
    return body.result
  }
}

// The two readers receive whole seconds. Never substitute the polling time for missing evidence.
export function observedAt(seconds){
  const value=seconds*1000
  if(!Number.isSafeInteger(seconds)||seconds<=0||!Number.isSafeInteger(value)||value>Date.now())
    fail(409,"区块时间无效")
  return value
}
