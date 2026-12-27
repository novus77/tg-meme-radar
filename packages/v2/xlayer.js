const address=/^0x[0-9a-f]{40}$/
const word=/^0x[0-9a-fA-F]{64}$/
const networks=[[56,"bsc"],[1,"ethereum"],[196,"xlayer"]]

// The supplied RPC transport must be bound to the requested network by the server.
export async function identifyEvm(ca,call) {
  if(!address.test(ca))return
  const result=await Promise.allSettled(networks.map(async ([id,chain])=>{
    if(await call(id,"eth_chainId",[])!=="0x"+id.toString(16))throw Error("链 ID 不符")
    const code=await call(id,"eth_getCode",[ca,"latest"])
    if(typeof code!=="string"||!/^0x(?:[0-9a-fA-F]{2})*$/.test(code))throw Error("无有效合约查询结果")
    return code==="0x"?null:{id,chain}
  }))
  if(result.some(item=>item.status==="rejected"))return
  const matches=result.flatMap(item=>item.value??[])
  if(matches.length!==1)return
  const hit=matches[0]
  const [supply,decimals]=await Promise.all(["0x18160ddd","0x313ce567"].map(data=>
    call(hit.id,"eth_call",[{to:ca,data},"latest"])))
  if(!word.test(supply)||!word.test(decimals)||BigInt(decimals)>255n)return
  return hit.chain
}

function decimal(value) {
  if(value==null||value==="")return null
  if(typeof value!=="string"||!/^\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value)))return
  return Number(value)
}

export function readXLayer(result,ca,now){
  if(!address.test(ca)||result?.code!=="0"||!Array.isArray(result.data)||result.data.length!==1)return
  const row=result.data[0]
  if(row?.chainIndex!=="196"||typeof row.tokenContractAddress!=="string"||row.tokenContractAddress.toLowerCase()!==ca||
    typeof row.time!=="string"||!/^\d{13}$/.test(row.time))return
  const updated=Number(row.time)
  const cap=decimal(row.marketCap)
  const price=decimal(row.price)
  if(updated>now||now-updated>60000||cap===undefined||price===undefined||cap===null&&price===null)return
  // Descriptive fields may be supplied by a joined, same-chain metadata adapter.
  const text=value=>typeof value==="string"?value.trim().slice(0,100):undefined
  return {price,cap,updated,symbol:text(row.symbol),name:text(row.name)}
}
