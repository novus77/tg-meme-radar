// Synthetic, local test fixtures shared by the RPC and browser acceptance suites.
import assert from "node:assert/strict"
import {bsc,solana,replayDestination} from "./collection-assets.js"
import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
const target=row=>replayDestination(row.network,row.id)
export const hex=n=>"0x"+n.toString(16)
export const word=n=>"0x"+BigInt(n).toString(16).padStart(64,"0")
const address=value=>"0x"+value.slice(2).padStart(64,"0")

export function bscFixture(row,time){
  const block={number:"0x64",hash:word(200),timestamp:hex(time/1000+3)}
  const log={address:bsc.contract,topics:[bsc.topic,word(42),address(target(row))],data:word(row.amount),
    blockNumber:block.number,blockHash:block.hash,transactionHash:word(999),logIndex:"0x2",removed:false}
  const receipt={transactionHash:log.transactionHash,blockNumber:block.number,blockHash:block.hash,
    status:"0x1",logs:[structuredClone(log)]}
  const data={block,log,receipt,head:{...block},logs:[log],chain:"0x38",decimals:word(18)}
  const rpc=async(method,args)=>{
    if(method==="eth_chainId")return data.chain
    if(method==="eth_call"){
      assert.deepEqual(args[0],{to:bsc.contract,data:"0x313ce567"})
      return data.decimals
    }
    if(method==="eth_getBlockByNumber")return args[0]==="finalized"?data.head:data.block
    if(method==="eth_getLogs"){
      assert.deepEqual(args[0].topics,[bsc.topic,null,address(target(row))])
      return data.logs
    }
    if(method==="eth_getTransactionReceipt")return data.receipt
    throw Error("unexpected method")
  }
  return {rpc,data,read:checkpoint=>bscPage({rpc,target:target(row),fromBlock:100,checkpoint})}
}
export const sig=n=>"A".repeat(85)+"ABCDEFGH"[Math.floor(n/9)]+String(n%9+1)
export function solFixture(row,time){
  const dest=target(row)
  const source="B".repeat(44)
  const balance=amount=>({accountIndex:1,mint:solana.mint,programId:solana.program,uiTokenAmount:{decimals:6,amount}})
  const ix={programId:solana.program,program:"spl-token",parsed:{type:"transferChecked",
    info:{mint:solana.mint,source,destination:dest,tokenAmount:{amount:row.amount,decimals:6}}}}
  const tx={slot:102,blockTime:time/1000+5,transaction:{signatures:[sig(1)],message:{
    accountKeys:[{pubkey:source},{pubkey:dest}],instructions:[ix]}},meta:{err:null,innerInstructions:[],
    preTokenBalances:[balance("40")],postTokenBalances:[balance(String(BigInt(row.amount)+40n))]}}
  const data={genesis:solana.genesis,account:{owner:solana.program,data:{parsed:{type:"mint",info:{decimals:6}}}},
    tx,ix,lines:[{slot:102,signature:sig(1),err:null,confirmationStatus:"finalized"}]}
  const rpc=async(method,args)=>{
    if(method==="getGenesisHash")return data.genesis
    if(method==="getAccountInfo"){
      assert.deepEqual(args[0],solana.mint)
      return {value:data.account}
    }
    if(method==="getSignaturesForAddress"){
      assert.deepEqual(args[0],dest)
      assert.deepEqual(args[1].commitment,"finalized")
      const start=args[1].before?1+data.lines.findIndex(item=>item.signature===args[1].before):0
      return data.lines.slice(start,start+args[1].limit)
    }
    if(method==="getTransaction"){
      assert.deepEqual(args[1].commitment,"finalized")
      return data.tx
    }
    throw Error("unexpected method")
  }
  return {rpc,data,read:checkpoint=>solanaPage({rpc,target:dest,fromSlot:100,checkpoint})}
}
