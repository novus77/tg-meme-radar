import {hold} from "./reviews.js"
import {fail,hash,label} from "./lib.js"
import {minorUnits} from "./billing.js"
import {currentTransfer,receive} from "./orders.js"

// Read-only, injected ledger for in-memory exercises. No HTTP handler calls this function.
export async function transferPayment(ctx,reference,transaction,index,refundId) {
  const config=ctx.config.checkout
  const provider=config?.providers?.transfer
  if(config?.sandbox!==true||ctx.db.query("PRAGMA database_list").get().file||!provider)
    fail(503,"收款核验通道未配置")
  const tx=label(transaction,160)
  if(!Number.isSafeInteger(index)||index<0)fail(422,"事件序号无效")
  const order=ctx.db.query("SELECT channel,quote FROM orders WHERE id=?").get(reference)
  if(!order){
    if(ctx.ledger)return hold(ctx,"transfer",[ctx.network,tx,index],"账单未匹配收款单")
    fail(404,"未找到收款单")
  }
  const q=JSON.parse(order.quote)
  if(!currentTransfer(order,q))fail(409,"历史订单仅供查看")
  if(ctx.ledger&&ctx.network!==q.network)fail(409,"账本与订单网络不一致")
  const result=await provider.receipt(q.network,tx)
  if(!result||result.tx!==tx||result.merchant!==q.merchant||result.network!==q.network)
    fail(409,"尚无对应的链上回执")
  if(result.final!==true&&result.success!==false)
    return {id:reference,status:"pending",confirming:true}
  const logs=q.network==="bsc"
    ?(result.logs??[]).filter(log=>log.index===index&&log.type==="Transfer"&&!log.removed)
    :(result.instructions??[]).filter(item=>item.index===index&&item.program==="spl-token"&&
      ["TransferChecked","Transfer"].includes(item.type))
      .map(item=>({...item,asset:item.mint,receiver:item.destination}))
  if(logs.length!==1||logs[0].receiver!==q.receiver){
    const issue=hold(ctx,"transfer",[q.network,tx,index],"无唯一收款归属",reference)
    if(ctx.ledger)return issue
    fail(409,"未找到该订单的唯一收款记录")
  }
  const log=logs[0]
  const event={channel:"transfer",type:"transfer_finalized",authenticated:true,ledgerVerified:ctx.ledger===true,
    user:q.user,reference,merchant:result.merchant,network:result.network,tx,index,
    event:hash(JSON.stringify([q.network,tx,index])),asset:log.asset,receiver:log.receiver,unit:log.unit,
    observedAt:result.observedAt,amount:log.amount,decimals:log.decimals,success:result.success===true,final:result.final===true}
  if(refundId===undefined)return receive({...ctx,now:Date.now()},event)

  // Read a simulated reversal against the original receipt. There is no outbound payment operation.
  if(typeof provider.refundStatus!=="function")fail(503,"未配置退款状态核验")
  if(minorUnits(log.amount)!==q.amount)fail(409,"原转账金额不一致")
  const refund=await provider.refundStatus(q.network,tx,index,label(refundId,120))
  if(!refund||refund.id!==refundId||refund.tx!==tx||refund.index!==index||refund.network!==q.network||
    refund.asset!==q.asset||refund.unit!==q.unit||refund.decimals!==q.decimals||refund.reference!==reference||
    !["pending","failed","succeeded"].includes(refund.status))fail(409,"退款与原转账不一致")
  return receive({...ctx,now:Date.now()},{...event,type:"refund",refundId,refundStatus:refund.status,
    amount:refund.amount,event:hash(JSON.stringify([event.event,refundId,refund.status]))})
}
