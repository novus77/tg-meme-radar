import {bsc} from "./collection-assets.js"
import {observedAt} from "./collection-rpc.js"
import {fail} from "./lib.js"

const hex=n=>"0x"+n.toString(16)
const inconsistent=()=>fail(409,"BSC 区块或回执不一致")
function quantity(value){
  if(typeof value!=="string"||!/^0x(0|[1-9a-f][\da-f]*)$/i.test(value)||!Number.isSafeInteger(Number(value)))
    inconsistent()
  return Number(value)
}
function word(value){
  if(typeof value!=="string"||!/^0x[\da-f]{64}$/i.test(value))inconsistent()
  return value.toLowerCase()
}
function matches(a,b){
  return a.transactionHash===b.transactionHash&&a.blockHash===b.blockHash&&a.blockNumber===b.blockNumber&&
    a.logIndex===b.logIndex&&a.removed===false&&a.address===b.address&&a.data===b.data&&
    JSON.stringify(a.topics)===JSON.stringify(b.topics)
}

export async function bscPage({rpc,target,fromBlock,checkpoint,includePayer,fixed}){
  if(quantity(await rpc("eth_chainId",[]))!==bsc.chainId||
    BigInt(word(await rpc("eth_call",[{to:bsc.contract,data:"0x313ce567"},"finalized"])))!==BigInt(bsc.decimals))
    fail(422,"BSC 网络或资产不符")
  const byHeight=new Map()
  async function block(number){
    if(byHeight.has(number))return byHeight.get(number)
    const result=await rpc("eth_getBlockByNumber",[hex(number),false])
    if(!result||quantity(result.number)!==number)inconsistent()
    word(result.hash)
    byHeight.set(number,result)
    return result
  }
  const head=await rpc("eth_getBlockByNumber",["finalized",false])
  const tip=quantity(head?.number)
  const headHash=word(head.hash)
  if(tip===checkpoint?.height&&headHash!==checkpoint.hash)inconsistent()
  if(checkpoint&&(tip<checkpoint.height||word((await block(checkpoint.height)).hash)!==checkpoint.hash))inconsistent()
  const resume=checkpoint?.index!==undefined
  const start=checkpoint?checkpoint.height+(resume?0:1):fromBlock
  if(start>tip)return {entries:[],checkpoint}
  const destination="0x"+target.slice(2).padStart(64,"0")
  const filter={address:bsc.contract,topics:[bsc.topic,null,destination],fromBlock:hex(start)}
  let end=resume?start:Math.min(tip,start+499)
  let logs=await rpc("eth_getLogs",[{...filter,toBlock:hex(end)}])
  while(Array.isArray(logs)&&logs.length>50&&end>start){
    end=start+Math.floor((end-start)/2)
    logs=await rpc("eth_getLogs",[{...filter,toBlock:hex(end)}])
  }
  if(!Array.isArray(logs))fail(409,"BSC 日志需补采")
  const boundary=await block(end)
  if(end===tip&&word(boundary.hash)!==headHash)inconsistent()
  function isTarget(log){
    if(typeof log?.address!=="string"||!/^0x[\da-f]{40}$/i.test(log.address))inconsistent()
    if(log.address.toLowerCase()!==bsc.contract)return false
    if(!Array.isArray(log.topics))inconsistent()
    if(word(log.topics[0])!==bsc.topic)return false
    if(log.topics.length!==3)inconsistent()
    const receiver=word(log.topics[2])
    if(!/^0x0{24}/.test(receiver))inconsistent()
    return receiver===destination
  }
  const relevant=logs.filter(isTarget)
  const eventKey=log=>log.transactionHash+":"+log.logIndex
  const reported=new Map(relevant.map(log=>[eventKey(log),log]))
  const receipts=new Map()
  const seen=new Map()
  const entries=[]
  for(const log of relevant){
    if(log.removed!==false)inconsistent()
    const sender=word(log.topics[1])
    if(!/^0x0{24}/.test(sender))inconsistent()
    if(sender===destination||BigInt(sender)===0n)continue
    const height=quantity(log.blockNumber)
    if(height<start||height>end)inconsistent()
    const tx=word(log.transactionHash)
    const index=quantity(log.logIndex)
    const amount=BigInt(word(log.data))
    if(!amount)continue
    const key=tx+":"+index
    if(seen.has(key)){
      if(!matches(seen.get(key),log))inconsistent()
      continue
    }
    seen.set(key,log)
    if(!receipts.has(tx)){
      const receipt=await rpc("eth_getTransactionReceipt",[tx])
      if(!receipt||word(receipt.transactionHash)!==tx||quantity(receipt.blockNumber)!==height||
        word(receipt.blockHash)!==word(log.blockHash))inconsistent()
      if(receipt.status==="0x0")continue
      if(receipt.status!=="0x1"||!Array.isArray(receipt.logs))inconsistent()
      const events=new Map()
      for(const item of receipt.logs){
        const position=quantity(item?.logIndex)
        if(events.has(position))inconsistent()
        events.set(position,item)
        // A filtered RPC page may omit an earlier credit from the same transaction.
        if(!isTarget(item))continue
        const other=reported.get(eventKey(item))
        if(!other||!matches(item,other))inconsistent()
      }
      receipts.set(tx,events)
    }
    const event=receipts.get(tx).get(index)
    if(!event||!matches(event,log))inconsistent()
    const source=await block(height)
    if(word(source.hash)!==word(log.blockHash))inconsistent()
    const entry={tx,index,amount:String(amount),observedAt:observedAt(quantity(source.timestamp)),height}
    if(includePayer===true)entry.payer="0x"+sender.slice(-40)
    entries.push(entry)
  }
  entries.sort((a,b)=>a.height-b.height||a.index-b.index)
  // The fixed ledger commits a whole block. The legacy settlement queue accepts at most 50 entries.
  const offset=resume?entries.findIndex(entry=>entry.index===checkpoint.index)+1:0
  if(resume&&!offset)inconsistent()
  const batch=entries.slice(offset,fixed?undefined:offset+50)
  const next={height:end,hash:word(boundary.hash)}
  if(offset+batch.length<entries.length)next.index=batch.at(-1).index
  return {entries:batch.map(({height,...entry})=>entry),checkpoint:next}
}
