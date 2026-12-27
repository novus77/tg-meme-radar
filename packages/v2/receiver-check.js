import {ed25519} from "@noble/curves/ed25519.js"
import {sha256} from "@noble/hashes/sha2.js"
import {keccak_256} from "@noble/hashes/sha3.js"
import {bytesToHex,utf8ToBytes} from "@noble/hashes/utils.js"
import {base58} from "@scure/base"
import {bsc,solana} from "./collection-assets.js"
import {fail} from "./lib.js"

const associatedProgram="ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
const invalid=()=>fail(422,"收款地址无效")
const unavailable=()=>fail(422,"收款网络或账户不可用")

export function receiverAddress(network,address){
  if(typeof address!=="string")invalid()
  if(network==="bsc"){
    if(!/^0x[0-9a-fA-F]{40}$/.test(address))invalid()
    const lower=address.toLowerCase()
    // A precompile can return empty bytecode. Exclude the low system range before RPC.
    if(BigInt(lower)<=0xffffn||lower===bsc.contract)invalid()
    const body=address.slice(2)
    if(/[a-f]/.test(body)&&/[A-F]/.test(body)){
      const hex=lower.slice(2)
      const hash=bytesToHex(keccak_256(utf8ToBytes(hex)))
      if(hex.replace(/[a-f]/g,(c,i)=>parseInt(hash[i],16)>=8?c.toUpperCase():c)!==body)invalid()
    }
    return lower
  }
  if(network!=="solana"||address.length<32||address.length>44||
    [solana.mint,solana.program,associatedProgram].includes(address))invalid()
  try{
    const point=ed25519.Point.fromBytes(base58.decode(address),false)
    if(!point.is0()&&point.isTorsionFree())return address
  }catch{
    // Decoder errors can contain the supplied text.
  }
  invalid()
}

export async function checkReceiver(network,address,rpc){
  const wallet=receiverAddress(network,address)
  if(network==="bsc"){
    if(await read("eth_chainId",[])!=="0x"+bsc.chainId.toString(16)||
      await read("eth_getCode",[wallet,"finalized"])!=="0x")unavailable()
    return {network,address:wallet,target:wallet}
  }

  if(await read("getGenesisHash",[])!==solana.genesis)unavailable()
  const mint=await account(solana.mint,"mint",82)
  if(mint?.isInitialized!==true||mint.decimals!==solana.decimals)unavailable()
  const target=associatedAddress(wallet)
  const token=await account(target,"account",165)
  if(token?.owner!==wallet||token.mint!==solana.mint||token.state!=="initialized"||
    token.isNative!==false||token.tokenAmount?.decimals!==solana.decimals)unavailable()
  return {network,address:wallet,target}

  async function account(key,type,space){
    const value=(await read("getAccountInfo",[key,{encoding:"jsonParsed",commitment:"finalized"}]))?.value
    if(value?.owner!==solana.program||value.executable!==false||value.data?.program!=="spl-token"||
      value.data.parsed?.type!==type||value.space!==undefined&&value.space!==space||
      value.data.space!==undefined&&value.data.space!==space)unavailable()
    return value.data.parsed.info
  }

  async function read(method,params){
    try{
      return await rpc(method,params)
    }catch{
      fail(503,"收款地址核验失败")
    }
  }
}

function associatedAddress(wallet){
  const seeds=Buffer.concat([base58.decode(wallet),base58.decode(solana.program),base58.decode(solana.mint)])
  const suffix=Buffer.concat([base58.decode(associatedProgram),Buffer.from("ProgramDerivedAddress")])
  for(let bump=255;bump>=0;bump--){
    const bytes=sha256(Buffer.concat([seeds,Buffer.from([bump]),suffix]))
    // PDA derivation excludes every decompressible point, even one unsuitable for a wallet.
    if(!ed25519.utils.isValidPublicKey(bytes,true))return base58.encode(bytes)
  }
  unavailable()
}
