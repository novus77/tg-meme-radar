import {bsc,solana} from "./collection-assets.js"
import {fail} from "./lib.js"

const endpoints={
  bsc:{official:"https://bsc-dataseed.bnbchain.org",publicnode:"https://bsc-rpc.publicnode.com"},
  solana:{official:"https://api.mainnet.solana.com",legacy:"https://api.mainnet-beta.solana.com"}
}
const methods={
  bsc:new Set(["eth_chainId","eth_call","eth_getCode","eth_getBlockByNumber","eth_getLogs","eth_getTransactionReceipt"]),
  solana:new Set(["getGenesisHash","getAccountInfo","getSignaturesForAddress","getTransaction","getSlot"])
}
const maxBytes=4*1024*1024
const check=value=>{if(!value)fail(409,"公开节点证据不完整")}

export function watchRpc(network,provider,send=fetch){
  if(typeof network!=="string"||!Object.hasOwn(endpoints,network)||typeof provider!=="string"||
    !Object.hasOwn(endpoints[network],provider))fail(422,"未选择受支持的公开只读节点")
  const url=endpoints[network][provider]
  let sequence=0
  return async function read(method,params=[]){
    if(!methods[network].has(method)||!Array.isArray(params))fail(403,"仅可查询对应网络的只读数据")
    const id=++sequence
    const response=await send(url,{method:"POST",redirect:"error",credentials:"omit",
      signal:AbortSignal.timeout(10000),headers:{"content-type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",method,params,id})})
    if(!response.ok||!response.body||Number(response.headers.get("content-length"))>maxBytes){
      await response.body?.cancel()
      fail(response.status===429?429:503,"节点响应不可用")
    }
    const chunks=[]
    let length=0
    for await(const chunk of response.body){
      length+=chunk.byteLength
      if(length>maxBytes)fail(503,"节点响应过大")
      chunks.push(chunk)
    }
    const reply=JSON.parse(Buffer.concat(chunks).toString("utf8"))
    if(reply?.jsonrpc==="2.0"&&reply.id===id&&reply.error){
      const code=reply.error.code
      if(code===429)fail(429,"节点限流")
      if(code===-32601)fail(501,"方法不可用")
      if(code===-32602)fail(400,"参数不受支持")
    }
    if(reply?.jsonrpc!=="2.0"||reply.id!==id||"error" in reply||!("result" in reply))
      fail(503,"只读方法暂不可用")
    return reply.result
  }
}

// No merchant target is involved. Request a single public block or a single mint signature.
export async function probePublic(network,provider,rpc=watchRpc(network,provider)){
  const result={network,provider,identity:false,asset:false,history:false,stage:"start"}
  const read=(method,params=[])=>{
    result.stage=method
    return rpc(method,params)
  }
  try{
    if(network==="bsc"){
      check(await read("eth_chainId")==="0x38")
      result.identity=true
      const decimals=await read("eth_call",[{to:bsc.contract,data:"0x313ce567"},"finalized"])
      check(/^0x[0-9a-f]{64}$/i.test(decimals)&&BigInt(decimals)===BigInt(bsc.decimals))
      result.asset=true
      const head=await read("eth_getBlockByNumber",["finalized",false])
      check(/^0x[0-9a-f]+$/i.test(head?.number)&&Number.isSafeInteger(Number(head.number))&&
        /^0x[0-9a-f]{64}$/i.test(head.hash))
      result.height=Number(head.number)
      // Probe only the contract address, never an account belonging to the operator.
      const destination="0x"+bsc.contract.slice(2).padStart(64,"0")
      const logs=await read("eth_getLogs",[{address:bsc.contract,fromBlock:head.number,toBlock:head.number,
        topics:[bsc.topic,null,destination]}])
      check(Array.isArray(logs)&&logs.every(entry=>entry?.blockHash===head.hash&&entry.blockNumber===head.number&&
        entry.address?.toLowerCase()===bsc.contract&&entry.removed===false&&Array.isArray(entry.topics)&&
        entry.topics.length===3&&entry.topics[0]?.toLowerCase()===bsc.topic&&
        /^0x0{24}[\da-f]{40}$/i.test(entry.topics[1])&&entry.topics[2]?.toLowerCase()===destination&&
        /^0x[\da-f]{64}$/i.test(entry.data)&&/^0x(?:0|[1-9a-f][\da-f]*)$/i.test(entry.logIndex)&&
        /^0x[\da-f]{64}$/i.test(entry.transactionHash)&&head.transactions?.includes(entry.transactionHash)))
      const tx=head.transactions?.[0]
      result.stage="blockSample"
      check(/^0x[0-9a-f]{64}$/i.test(tx))
      const receipt=await read("eth_getTransactionReceipt",[tx])
      check(receipt?.transactionHash===tx&&receipt.blockHash===head.hash&&receipt.blockNumber===head.number&&
        ["0x0","0x1"].includes(receipt.status)&&Array.isArray(receipt.logs))
    }else{
      check(network==="solana"&&await read("getGenesisHash")===solana.genesis)
      result.identity=true
      const parsed={encoding:"jsonParsed",commitment:"finalized"}
      const mint=(await read("getAccountInfo",[solana.mint,parsed]))?.value
      check(mint?.owner===solana.program&&mint.data?.parsed?.type==="mint"&&
        mint.data.parsed.info?.isInitialized===true&&mint.data.parsed.info.decimals===solana.decimals)
      result.asset=true
      const list=await read("getSignaturesForAddress",[solana.mint,{commitment:"finalized",limit:1}])
      const item=list?.[0]
      check(Array.isArray(list)&&list.length===1&&Number.isSafeInteger(item?.slot)&&item.slot>=0&&
        item.confirmationStatus==="finalized"&&(item.err===null||typeof item.err==="string"&&!!item.err||
          typeof item.err==="object"&&!Array.isArray(item.err)&&Object.keys(item.err).length===1)&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(item.signature))
      result.slot=item.slot
      const tx=await read("getTransaction",[item.signature,{...parsed,maxSupportedTransactionVersion:0}])
      check(tx?.slot===item.slot&&tx.transaction?.signatures?.[0]===item.signature&&tx.meta?.err!==undefined&&
        JSON.stringify(tx.meta.err)===JSON.stringify(item.err))
    }
    result.history=true
    result.stage="complete"
  }catch(error){
    const reasons={409:"inconsistent",429:"rate_limit",501:"unsupported",400:"invalid_params"}
    result.problem=reasons[error?.status]??(error?.name==="TimeoutError"?"timeout":"unavailable")
  }
  return result
}

export async function probeNetworks(){
  const results=[]
  for(const network of Object.keys(endpoints)){
    for(const provider of Object.keys(endpoints[network]))results.push(await probePublic(network,provider))
  }
  return {at:new Date().toISOString(),scope:"public-asset-only",results}
}

if(import.meta.main){
  if(Bun.argv.length!==3||Bun.argv[2]!=="--probe")throw Error("仅支持 --probe，默认不联网")
  const report=await probeNetworks()
  console.log(JSON.stringify(report,null,2))
  if(Object.keys(endpoints).some(network=>!report.results.some(item=>item.network===network&&item.history)))process.exitCode=1
}
