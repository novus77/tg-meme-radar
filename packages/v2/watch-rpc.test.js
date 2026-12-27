import {test,expect} from "bun:test"
import {watchRpc,probePublic} from "./watch-rpc.js"
import {bsc,solana} from "./collection-assets.js"
import {word,sig} from "./collection-fixtures.js"

test("只允许固定的公开主网节点、所属链和只读方法，禁止跨域跳转及写操作",async()=>{
  let calls=0
  const rpc=watchRpc("bsc","publicnode",async(url,options)=>{
    calls++
    expect(url).toBe("https://bsc-rpc.publicnode.com")
    expect(options.redirect).toBe("error")
    expect(options.credentials).toBe("omit")
    const request=JSON.parse(options.body)
    return Response.json({jsonrpc:"2.0",id:request.id,result:"0x38"})
  })
  expect(await rpc("eth_chainId")).toBe("0x38")
  for(const method of ["getGenesisHash","eth_sendRawTransaction","personal_sign","eth_sendTransaction","eth_sign","toString"])
    await expect(rpc(method,[])).rejects.toThrow()
  for(const option of ["https://other.invalid","toString","__proto__",null])
    expect(()=>watchRpc("bsc",option)).toThrow()
  expect(()=>watchRpc("unknown","publicnode")).toThrow()
  expect(calls).toBe(1)
})
test("请求关联、错误、大小及响应版本异常均不能视为成功",async()=>{
  for(const reply of [
    {jsonrpc:"2.0",id:2,result:1},{jsonrpc:"2.0",id:1,error:{code:-32000,message:"private"}},
    {jsonrpc:"1.0",id:1,result:2},{jsonrpc:"2.0",id:1},null
  ]){
    const rpc=watchRpc("solana","official",async()=>Response.json(reply))
    await expect(rpc("getGenesisHash")).rejects.toThrow()
  }
  const big=watchRpc("solana","official",async()=>new Response("abc",{headers:{"content-length":"99999999"}}))
  await expect(big("getGenesisHash")).rejects.toThrow()
})

test("资产可读但日志被限制时，报告受限方法且不泄露 RPC 原文",async()=>{
  const result=await probePublic("bsc","official",async method=>{
    if(method==="eth_chainId")return "0x38"
    if(method==="eth_call")return word(bsc.decimals)
    if(method==="eth_getBlockByNumber")return {number:"0x123",hash:word(4),timestamp:"0x5"}
    throw Error("private")
  })
  expect(result).toMatchObject({network:"bsc",identity:true,asset:true,history:false,stage:"eth_getLogs"})
  expect(JSON.stringify(result)).not.toContain("private")
})
test("Solana 网络或 mint 异常不再查历史，合格签名须可读详情",async()=>{
  const line={slot:10,signature:sig(1),err:null,confirmationStatus:"finalized"}
  const data={getGenesisHash:solana.genesis,getAccountInfo:{value:{owner:solana.program,
    data:{parsed:{type:"mint",info:{decimals:6,isInitialized:true}}}}},
    getSignaturesForAddress:[line],getTransaction:{slot:10,transaction:{signatures:[line.signature]},meta:{err:null}}}
  const run=()=>probePublic("solana","official",async method=>data[method])
  expect(await run()).toMatchObject({identity:true,asset:true,history:true})
  data.getTransaction=null
  expect(await run()).toMatchObject({history:false,stage:"getTransaction"})
  data.getAccountInfo.value.data.parsed.info.decimals=8
  expect(await run()).toMatchObject({identity:true,asset:false,history:false})
  data.getGenesisHash="devnet"
  expect(await run()).toMatchObject({identity:false,asset:false,history:false})
})

test("BSC 能查日志但不能核实回执或回执属于其他区块时不得全绿",async()=>{
  const head={hash:word(5),number:"0x987",transactions:[word(8)]}
  const values={eth_chainId:"0x38",eth_call:word(18),eth_getBlockByNumber:head,eth_getLogs:[],
    eth_getTransactionReceipt:{transactionHash:word(8),blockHash:word(4),blockNumber:head.number,status:"0x1",logs:[]}}
  const run=()=>probePublic("bsc","publicnode",async m=>values[m])
  expect(await run()).toMatchObject({asset:true,history:false,stage:"eth_getTransactionReceipt"})
  values.eth_getTransactionReceipt.blockHash=head.hash
  expect(await run()).toMatchObject({history:true,stage:"complete"})
})

test("节点限流、方法不可用和响应异常分别报告，不能泄露原始错误",async()=>{
  const check=async response=>{
    const row=await probePublic("bsc","publicnode",watchRpc("bsc","publicnode",async()=>response))
    expect(row.history).toBe(false)
    expect(JSON.stringify(row)).not.toContain("detail")
    return row.problem
  }
  expect(await check(new Response("detail",{status:429}))).toBe("rate_limit")
  expect(await check(Response.json({jsonrpc:"2.0",id:1,error:{code:-32601,message:"detail"}}))).toBe("unsupported")
  expect(await check(Response.json({jsonrpc:"2.0",id:1,error:{code:-32602,message:"detail"}}))).toBe("invalid_params")
  expect(await check(Response.json({jsonrpc:"2.0",id:2,result:"0x38"}))).toBe("unavailable")
})

test("只返回合约和块哈希的日志不能证明 BSC 历史查询可用",async()=>{
  const head={hash:word(5),number:"0x987",transactions:[word(8)]}
  const log={address:bsc.contract,blockHash:head.hash}
  const data={eth_chainId:"0x38",eth_call:word(18),eth_getBlockByNumber:head,eth_getLogs:[log],
    eth_getTransactionReceipt:{transactionHash:word(8),blockHash:head.hash,blockNumber:head.number,status:"0x1",logs:[]}}
  const run=()=>probePublic("bsc","publicnode",async m=>data[m])
  expect(await run()).toMatchObject({asset:true,history:false,stage:"eth_getLogs",problem:"inconsistent"})
  Object.assign(log,{blockNumber:head.number,transactionHash:word(8),logIndex:"0x0",removed:false,
    topics:[bsc.topic,word(38),"0x"+bsc.contract.slice(2).padStart(64,"0")],data:word(20)})
  data.eth_getTransactionReceipt.logs.push(log)
  expect(await run()).toMatchObject({asset:true,history:true})
  log.removed=true
  expect(await run()).toMatchObject({asset:true,history:false})
})
test("Solana 查询拒绝负槽位、无效状态和不一致的失败交易",async()=>{
  const item={slot:-1,signature:sig(1),err:null,confirmationStatus:"finalized"}
  const tx={slot:-1,transaction:{signatures:[item.signature]},meta:{err:null}}
  const data={getGenesisHash:solana.genesis,getAccountInfo:{value:{owner:solana.program,
    data:{parsed:{type:"mint",info:{decimals:6,isInitialized:true}}}}},
    getSignaturesForAddress:[item],getTransaction:tx}
  const run=()=>probePublic("solana","official",async m=>data[m])
  expect(await run()).toMatchObject({asset:true,history:false,stage:"getSignaturesForAddress"})
  item.slot=tx.slot=5
  item.err=tx.meta.err=false
  expect(await run()).toMatchObject({history:false})
  item.err={InstructionError:[1,"InvalidArgument"]}
  tx.meta.err={InstructionError:[2,"InvalidArgument"]}
  expect(await run()).toMatchObject({history:false,stage:"getTransaction"})
  tx.meta.err=item.err
  expect(await run()).toMatchObject({history:true})
})
