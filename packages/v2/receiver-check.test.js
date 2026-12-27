import {expect,test} from "bun:test"
import {base58} from "@scure/base"
import {bsc,solana} from "./collection-assets.js"
import {checkReceiver,receiverAddress} from "./receiver-check.js"

const checksum="0x5AEDA56215b167893e80B4fE645BA6d5Bab767DE"
const lower=checksum.toLowerCase()
const unavailable={status:422,message:"收款网络或账户不可用"}
// Synthetic public points 4B and B. Their USDT ATAs require bumps 252 and 255.
const owner="4AjNauS9gWPDcXDSMifhtdRyvJjN5EbAiCBAEcFUDMuY"
const ata="ECwmWsfqRaET4x4HJKLg7j9sRhi5D3AdD4Ud4N3AmrHR"
const base="6x5SYnLroiN7WYq8NQYU9KHcH4YjpBbwpUfVu3EB7ieH"
const baseAta="hMnazNHHGDZJfbAuNWukQ6XMsKutHFN5mRoVdRWMbyp"

function replay(...results){
  const calls=[]
  const rpc=async(method,params)=>{
    calls.push([method,params])
    return results.shift()
  }
  return {rpc,calls}
}

test("同步校验仅接受指定网络的公开地址，拒绝错误校验和、私密格式和非钱包公钥，失败零请求",async()=>{
  const node=replay()
  const invalid=[
    ["eth",lower],["BSC",lower],["sol",owner],["bsc",owner],["solana",lower],
    ...[undefined,null,[lower],lower.slice(2),lower+" ",lower.slice(0,-1),lower.replace("a","g"),
      checksum.replace("5A","5a"),"0x"+"0".repeat(40),bsc.contract,"0x"+bsc.contract.slice(2).toUpperCase(),
      "0x"+"f".repeat(64)].map(value=>["bsc",value]),
    ...[null,[owner],owner+"\n",owner.replace("4","0"),"1".repeat(31),"1".repeat(33),
      "1".repeat(32),base58.encode(Uint8Array.of(1,...new Uint8Array(31))),
      base58.encode(new Uint8Array(32).fill(1)),ata,solana.mint,solana.program,
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "dummy ".repeat(12),"z".repeat(88),new Uint8Array(64),JSON.stringify(Array(64).fill(0))]
      .map(value=>["solana",value])
  ]
  for(const [network,address] of invalid){
    expect(()=>receiverAddress(network,address)).toThrow("收款地址无效")
    await expect(checkReceiver(network,address,node.rpc)).rejects.toMatchObject({status:422,message:"收款地址无效"})
  }
  expect(node.calls).toEqual([])
})

test("BSC 接受 EIP-55 和单一大小写，主网终局无代码才返回小写目标",async()=>{
  for(const input of [checksum,lower,"0x"+lower.slice(2).toUpperCase()]){
    expect(receiverAddress("bsc",input)).toBe(lower)
    const node=replay("0x38","0x")
    expect(await checkReceiver("bsc",input,node.rpc)).toEqual({network:"bsc",address:lower,target:lower})
    expect(node.calls).toEqual([["eth_chainId",[]],["eth_getCode",[lower,"finalized"]]])
  }
})

test("BSC 错网不查询地址，代码非空或结果不完整均拒绝",async()=>{
  for(const chain of ["0x1","0x038",56,null]){
    const node=replay(chain,"0x")
    await expect(checkReceiver("bsc",lower,node.rpc)).rejects.toMatchObject(unavailable)
    expect(node.calls).toEqual([["eth_chainId",[]]])
  }
  for(const code of ["0x1234","0x00","0x0","",null,undefined,["0x"]])
    await expect(checkReceiver("bsc",lower,replay("0x38",code).rpc)).rejects.toMatchObject(unavailable)
})

function account(type,space,info){
  return {value:{owner:solana.program,executable:false,space,data:{program:"spl-token",space,parsed:{type,info}}}}
}
const mint=()=>account("mint",82,{isInitialized:true,decimals:6})
const token=(wallet=owner)=>account("account",165,{owner:wallet,mint:solana.mint,state:"initialized",
  isNative:false,tokenAmount:{amount:"0",decimals:6}})

test("Solana 先核对主网和官方 mint，再按持有人派生并只查对应的终局 ATA",async()=>{
  for(const [address,target] of [[owner,ata],[base,baseAta]]){
    expect(receiverAddress("solana",address)).toBe(address)
    const node=replay(solana.genesis,mint(),token(address))
    expect(await checkReceiver("solana",address,node.rpc)).toEqual({network:"solana",address,target})
    const parsed={encoding:"jsonParsed",commitment:"finalized"}
    expect(node.calls).toEqual([["getGenesisHash",[]],["getAccountInfo",[solana.mint,parsed]],
      ["getAccountInfo",[target,parsed]]])
  }
})

test("Solana 错网、缺失或非标准 mint 在查询 ATA 前停止",async()=>{
  const wrong=replay("test-network",mint(),token())
  await expect(checkReceiver("solana",owner,wrong.rpc)).rejects.toMatchObject(unavailable)
  expect(wrong.calls).toEqual([["getGenesisHash",[]]])
  for(const change of [m=>m.value=null,m=>m.value.owner=base,m=>m.value.executable=true,m=>delete m.value.data,
    m=>m.value.data.parsed=null,m=>delete m.value.data.parsed.info,
    m=>m.value.data.program="spl-token-2022",m=>m.value.data.space=165,m=>m.value.data.parsed.type="account",
    m=>m.value.data.parsed.info.decimals="6",m=>m.value.data.parsed.info.isInitialized=false,
    m=>delete m.value.data.parsed.info.isInitialized]){
    const asset=mint()
    change(asset)
    const node=replay(solana.genesis,asset,token())
    await expect(checkReceiver("solana",owner,node.rpc)).rejects.toMatchObject(unavailable)
    expect(node.calls).toHaveLength(2)
  }
})

test("Solana 拒绝未创建、不可接收、归属或资产不符的 ATA",async()=>{
  for(const change of [a=>a.value=null,a=>a.value.owner=base,a=>a.value.executable=true,
    a=>a.value.data=null,a=>delete a.value.data.parsed.info,
    a=>a.value.data.program="spl-token-2022",a=>a.value.space=82,a=>a.value.data.parsed.type="mint",
    (_,info)=>info.owner=base,(_,info)=>info.mint=base,(_,info)=>info.state="frozen",
    (_,info)=>info.state="uninitialized",(_,info)=>info.isNative=true,
    (_,info)=>info.tokenAmount.decimals=9,(_,info)=>delete info.tokenAmount]){
    const dest=token()
    change(dest,dest.value.data.parsed.info)
    const node=replay(solana.genesis,mint(),dest)
    await expect(checkReceiver("solana",owner,node.rpc)).rejects.toMatchObject(unavailable)
    expect(node.calls).toHaveLength(3)
  }
})

test("节点同步抛错或异步拒绝均转换为通用错误，不回显输入和节点详情",async()=>{
  for(const rpc of [()=>{throw Error("synthetic-node-detail")},async()=>{throw Error(owner)}]){
    const error=await checkReceiver("solana",owner,rpc).catch(error=>error)
    expect(error.status).toBe(503)
    expect(error.message).toBe("收款地址核验失败")
  }
})

test("低位系统和预编译保留段内的地址即使返回空代码也不可作普通钱包",async()=>{
  const node=replay("0x38","0x")
  for(const n of [1,2,0x1000,0xdead,0xffff]){
    const address="0x"+n.toString(16).padStart(40,"0")
    await expect(checkReceiver("bsc",address,node.rpc)).rejects.toMatchObject({status:422})
  }
  expect(node.calls).toEqual([])
})
