import {solana} from "./collection-assets.js"
import {observedAt} from "./collection-rpc.js"
import {fail} from "./lib.js"

const finalized={commitment:"finalized"}
const parsed={...finalized,encoding:"jsonParsed"}
const gap=()=>fail(409,"Solana 历史或交易不完整")
const validAmount=value=>typeof value==="string"&&/^(0|[1-9]\d{0,19})$/.test(value)&&BigInt(value)<=18446744073709551615n
const validSignature=value=>typeof value==="string"&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value)

function failed(err){
  if(err===null)return false
  // TransactionError is a unit variant or a single tagged value.
  if(typeof err==="string"&&/^[A-Z][A-Za-z0-9]*$/.test(err))return true
  if(typeof err==="object"&&!Array.isArray(err)&&Object.keys(err).length===1)return true
  gap()
}

async function transaction(rpc,row){
  const tx=await rpc("getTransaction",[row.signature,{...parsed,maxSupportedTransactionVersion:0}])
  if(tx?.slot!==row.slot||tx.transaction?.signatures?.[0]!==row.signature)gap()
  return tx
}

async function signatures(rpc,target,fromSlot,checkpoint){
  const seen=new Set()
  const rows=[]
  // History is newest first. Keep the oldest batch until we have proved continuity.
  for(;;){
    const before=rows.at(-1)?.signature
    const items=await rpc("getSignaturesForAddress",[target,{...finalized,limit:50,...(before?{before}:{})}])
    if(!Array.isArray(items)||items.length>50)gap()
    for(const item of items){
      if(!Number.isSafeInteger(item?.slot)||item.slot<0||item.slot>rows.at(-1)?.slot||
        !validSignature(item.signature)||
        seen.has(item.signature)||item.confirmationStatus!=="finalized")gap()
      const row={slot:item.slot,signature:item.signature,failed:failed(item.err)}
      if(checkpoint&&item.signature===checkpoint.signature){
        if(item.slot!==checkpoint.slot||checkpoint.failed!==undefined&&row.failed!==checkpoint.failed)gap()
        // Older checkpoints did not distinguish a skipped failure from a successful transaction.
        if(checkpoint.failed===undefined&&row.failed){
          const tx=await transaction(rpc,row)
          if(!failed(tx.meta?.err))gap()
        }
        return {rows,anchor:row}
      }
      if(checkpoint&&item.slot<checkpoint.slot)gap()
      if(!checkpoint&&item.slot<fromSlot)return {rows}
      seen.add(item.signature)
      rows.push(row)
      if(rows.length>50)rows.shift()
    }
    if(items.length<50){
      if(checkpoint)gap()
      return {rows}
    }
  }
}

// A finalized transaction can have a separate fee payer or a delegated token authority.
function sourceOwner(tx,keys,info){
  const source=keys.indexOf(info.source)
  if(source<0||source!==keys.lastIndexOf(info.source))return null
  const before=tx.meta.preTokenBalances.filter(item=>item.accountIndex===source)
  const after=tx.meta.postTokenBalances.filter(item=>item.accountIndex===source)
  const owner=before[0]?.owner
  if(before.length!==1||after.length>1||typeof owner!=="string"||!owner||owner!==info.authority||
    [...before,...after].some(item=>item.owner!==owner||item.mint!==solana.mint||
      item.programId!==solana.program||item.uiTokenAmount?.decimals!==solana.decimals))return null
  const index=keys.indexOf(owner)
  if(index<0||index!==keys.lastIndexOf(owner)||tx.transaction.message.accountKeys[index].signer!==true||
    !validSignature(tx.transaction.signatures[index]))return null
  return owner
}

function incoming(tx,target,includePayer,fixed){
  const message=tx.transaction.message
  const outer=message.instructions
  const instructions=outer.map((ix,i)=>({ix,index:i*65536}))
  const groups=new Set()
  for(const group of tx.meta.innerInstructions??[]){
    if(!Number.isSafeInteger(group.index)||group.index<0||group.index>=outer.length||
      groups.has(group.index)||group.instructions.length>=65536)gap()
    groups.add(group.index)
    group.instructions.forEach((ix,i)=>instructions.push({ix,index:group.index*65536+i+1}))
  }
  const candidates=instructions.filter(({ix})=>ix.programId===solana.program&&ix.program==="spl-token"&&
    ix.parsed?.info?.destination===target&&["transfer","transferChecked"].includes(ix.parsed.type))
  const keys=message.accountKeys.map(k=>k.pubkey)
  const position=keys.indexOf(target)
  const pre=balance(tx.meta.preTokenBalances)
  const post=balance(tx.meta.postTokenBalances)
  if(!candidates.length){
    // A native SOL transfer also has a parsed destination. Only a token balance increase needs explanation.
    if(post!==undefined&&post>(pre??0n)){
      if(tx.meta.innerInstructions==null)gap()
      return {reason:"SPL 余额增加但未找到转账指令"}
    }
    return
  }
  if(!fixed&&candidates.length!==1)return {reason:"SPL 转账归属不唯一"}
  if(position<0||keys.lastIndexOf(target)!==position)return {reason:"SPL 账户证据不完整"}
  const entries=[]
  let total=0n
  for(const {ix,index} of candidates.sort((a,b)=>a.index-b.index)){
    const info=ix.parsed.info
    if(!info.source||info.source===target)return {reason:"SPL 转账归属不唯一"}
    if(!keys.includes(info.source))return {reason:"SPL 账户证据不完整"}
    const checked=ix.parsed.type==="transferChecked"
    const amount=checked?info.tokenAmount?.amount:info.amount
    if(!validAmount(amount)||amount==="0"||checked&&(info.mint!==solana.mint||info.tokenAmount.decimals!==solana.decimals))
      return {reason:"SPL 资产或数量不符"}
    total+=BigInt(amount)
    const entry={index,amount,type:checked?"TransferChecked":"Transfer"}
    if(includePayer===true)entry.payer=sourceOwner(tx,keys,info)
    if(fixed)entry.source=info.source
    entries.push(entry)
  }
  if(pre===undefined||post===undefined||post-pre!==total)
    return {reason:entries.length===1?"SPL 余额净增待核对":"SPL 转账归属不唯一"}
  return {entries}

  function balance(items){
    const matches=items?.filter(b=>b.accountIndex===position)
    if(matches?.length!==1)return
    const item=matches[0]
    if(item.mint!==solana.mint||item.programId!==solana.program||item.uiTokenAmount?.decimals!==solana.decimals||
      !validAmount(item.uiTokenAmount.amount))return
    return BigInt(item.uiTokenAmount.amount)
  }
}

export async function solanaPage({rpc,target,fromSlot,checkpoint,includePayer,fixed}){
  if(await rpc("getGenesisHash",[])!==solana.genesis)fail(422,"Solana 网络不符")
  const mint=(await rpc("getAccountInfo",[solana.mint,parsed]))?.value
  if(mint?.owner!==solana.program||mint.data?.parsed?.type!=="mint"||
     mint.data.parsed.info?.decimals!==solana.decimals)fail(422,"Solana 资产不符")
  const history=await signatures(rpc,target,fromSlot,checkpoint)
  const rows=history.rows.reverse()
  const entries=[]
  const issues=[]
  for(const row of rows){
    if(row.failed)continue
    const tx=await transaction(rpc,row)
    if(failed(tx.meta?.err))return {entries:[],issues:[],checkpoint,conflict:true}
    const time=observedAt(tx.blockTime)
    const credit=incoming(tx,target,includePayer,fixed)
    if(!credit)continue
    if(credit.reason)issues.push({tx:row.signature,reason:credit.reason,before:entries.length})
    else for(const entry of credit.entries)entries.push({...entry,tx:row.signature,observedAt:time})
  }
  return {entries,issues,checkpoint:rows.at(-1)??history.anchor??checkpoint}
}
