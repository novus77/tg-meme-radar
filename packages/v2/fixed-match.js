import {audit,fail,hash,id} from "./lib.js"
import {blockedNetwork,fixedCheckout,requireFixed,transferDifference} from "./fixed-wallet.js"
import {replayDestination} from "./collection-assets.js"
import {currentTransfer,reconcile} from "./orders.js"
import {payerVerifier} from "./payer-signature.js"
import {hold} from "./reviews.js"
import {fulfillPending} from "./settlement.js"

const profile=fixedCheckout()

// Only these verified, final ledger entries can enter the payment pipeline.
// No method in this module accepts a user-supplied declaration of payment.
function candidate(ctx,depositId,orderId,checkWithdrawal=false){
  requireFixed(ctx)
  const db=ctx.db
  const order=db.query("SELECT * FROM orders WHERE id=?").get(orderId)
  const deposit=db.query(`SELECT d.*,w.target,w.address FROM fixed_deposits d JOIN fixed_wallets w
    ON w.id=d.wallet_id AND w.network=d.network WHERE d.id=? AND w.enabled=1`).get(depositId)
  if(!deposit||order?.status!=="pending")fail(409,"无可核实的订单或入账")
  if(blockedNetwork(db,deposit.network))fail(409,"到账凭据冲突，已暂停该链认款")
  const quote=JSON.parse(order.quote)
  const expected=profile.offers[order.plan]?.transfer[deposit.network]
  if(!expected||!currentTransfer(order,quote)||quote.plan!==order.plan||quote.user!==order.user_id||
    quote.reference!==order.id||quote.channel!=="transfer"||quote.walletId!==deposit.wallet_id||
    quote.receiver!==deposit.target||deposit.target!==replayDestination(deposit.network,deposit.address)||
    quote.cycle?.months!==1||quote.cycle.zone!=="UTC"||Object.keys(quote.cycle).length!==2||quote.days!==undefined||
    Object.entries(expected).some(([key,value])=>quote[key]!==value)||
    !Number.isSafeInteger(deposit.observed)||deposit.observed>ctx.now||deposit.observed<order.created)fail(409,"订单和转账证据不一致")
  if(db.query("SELECT 1 FROM fixed_matches WHERE deposit_id=? OR order_id=?").get(depositId,orderId))
    fail(409,"入账或订单已关联")
  const discrepancy=transferDifference(order,deposit,expected.amount)
  if(discrepancy&&!checkWithdrawal)fail(409,"订单和转账证据不一致")
  return {deposit,order,quote,discrepancy}
}

function binding(item){
  const d=item.deposit
  return {account:item.order.user_id,order:item.order.id,plan:item.order.plan,network:d.network,
    asset:item.quote.asset,receiver:d.target,amount:d.amount,expectedAmount:item.quote.amount,tx:d.tx,index:d.idx,observed:d.observed}
}

function challengeText(item,domain,nonce,issued){
  return JSON.stringify({purpose:"fixed-order-v2",domain,nonce,issued,expires:issued+120000,
    payer:item.deposit.payer,depositId:item.deposit.id,...binding(item)})
}

// Internal only. Bind an observed transfer to the order, never an approval to move funds.
export function payerChallenge(ctx,orderId,depositId){
  const item=candidate(ctx,depositId,orderId)
  const payer=item.deposit.payer
  const domain=ctx.config.origin
  if(!domain||!payer||ctx.user?.id!==item.order.user_id||ctx.user.disabled)fail(403,"未取得本人付款钱包证据")
  const key=id()
  const expires=ctx.now+120000
  const message=challengeText(item,domain,key,ctx.now)
  ctx.db.query("INSERT INTO fixed_challenges VALUES(?,?,?,?,?,?,?,NULL,?)")
    .run(key,orderId,ctx.user.id,domain,payer,ctx.now,expires,message)
  return {id:key,message,expires}
}

export function provePayment(ctx,key,signature){
  requireFixed(ctx)
  const db=ctx.db
  return db.transaction(()=>{
    const proof=db.query("SELECT * FROM fixed_challenges WHERE id=?").get(key)
    if(!proof||proof.used!==null||proof.expires<=ctx.now||proof.issued>ctx.now||ctx.user?.id!==proof.user_id||
      ctx.user.disabled||ctx.config.origin!==proof.domain)fail(409,"付款验证已失效")
    const body=JSON.parse(proof.signed_for)
    const item=candidate(ctx,body.depositId,proof.order_id)
    if(!item.deposit.payer||item.deposit.payer!==proof.payer||proof.user_id!==item.order.user_id||
      proof.expires!==proof.issued+120000||proof.signed_for!==challengeText(item,proof.domain,key,proof.issued)||
      !payerVerifier(signature).verify(proof.signed_for,proof.payer,item.deposit.network))fail(403,"付款钱包核验失败")
    db.query("UPDATE fixed_challenges SET used=? WHERE id=?").run(ctx.now,key)
    return evidence(ctx,item,"wallet")
  }).immediate()
}

export function recordWithdrawal(ctx,depositId,orderId,source){
  return ctx.db.transaction(()=>{
    const item=candidate(ctx,depositId,orderId,true)
    if(source?.verify?.(binding(item))!==true)fail(403,"缺少独立提现记录")
    if(!item.discrepancy)return evidence(ctx,item,"withdrawal")
    const key=evidence(ctx,item,"discrepancy")
    hold(ctx,"transfer",["fixed-discrepancy",key],"固定地址"+item.discrepancy+"待查",orderId)
    return key
  }).immediate()
}

function evidence(ctx,item,kind){
  const existing=ctx.db.query("SELECT id FROM fixed_evidence WHERE deposit_id=? AND order_id=? AND kind=?")
    .get(item.deposit.id,item.order.id,kind)
  if(existing)return existing.id
  const key=id()
  ctx.db.query("INSERT INTO fixed_evidence VALUES(?,?,?,?,?)").run(key,item.deposit.id,item.order.id,kind,ctx.now)
  audit(ctx.db,"fixed-adapter","fixed.evidence."+kind,key)
  return key
}

export function matchFixed(ctx,depositId,orderId,kind){
  const db=ctx.db
  if(!db.inTransaction)fail(409,"须在核验事务中完成归属")
  if(!["wallet","manual"].includes(kind))fail(422,"未知归属方式")
  const item=candidate(ctx,depositId,orderId)
  const {deposit,quote,order}=item
  const proofs=db.query("SELECT * FROM fixed_evidence WHERE deposit_id=? OR order_id=?").all(depositId,orderId)
  if(proofs.length!==1||proofs[0].order_id!==orderId||proofs[0].deposit_id!==depositId||
    proofs[0].kind!==(kind==="manual"?"withdrawal":"wallet"))fail(409,"归属证据缺失或冲突")
  if(kind==="manual"){
    const approved=db.query(`SELECT v.stage,v.actor FROM fixed_review_votes v JOIN users u ON v.actor=u.id
      JOIN admin_roles a ON a.user_id=v.actor
      WHERE v.deposit_id=? AND v.order_id=? AND v.evidence_id=? AND u.disabled=0 AND u.role='admin'
      AND a.permission IN ('full','billing')`).all(depositId,orderId,proofs[0].id)
    if(ctx.user?.role!=="admin"||ctx.user.disabled||approved.length!==2||
      !approved.some(v=>v.stage==="matched"&&v.actor===ctx.user.id)||
      !approved.some(v=>v.stage==="first"&&v.actor!==ctx.user.id))fail(403,"需要财务双人复核")
  }
  if(kind==="wallet"){
    const signed=db.query(`SELECT id,issued,signed_for FROM fixed_challenges
      WHERE order_id=? AND payer=? AND domain=? AND user_id=? AND used>=issued
        AND used<expires AND expires=issued+120000 AND used<=? AND json_extract(signed_for,'$.depositId')=?`)
      .all(orderId,deposit.payer,ctx.config.origin??null,order.user_id,ctx.now,depositId)
    if(!deposit.payer||!signed.some(proof=>proof.signed_for===challengeText(item,ctx.config.origin,proof.id,proof.issued)))
      fail(409,"尚未核验该笔付款")
  }
  // Two concurrent same-price orders backed by the same source need independent review.
  if(kind==="wallet"&&db.query(`SELECT 1 FROM fixed_deposits d JOIN orders o
      ON json_extract(o.quote,'$.walletId')=d.wallet_id AND json_extract(o.quote,'$.amount')=d.amount
    WHERE d.network=? AND d.payer=? AND d.amount=? AND d.id<>? AND o.id<>?
      AND o.created<? AND o.deadline>? AND d.observed>=o.created AND d.observed+1000<=o.deadline LIMIT 1`)
    .get(deposit.network,deposit.payer,deposit.amount,depositId,orderId,order.deadline,order.created))
    fail(409,"同一付款来源对应多张并行同额订单")
  db.query("INSERT INTO fixed_matches VALUES(?,?,?,?)").run(depositId,orderId,kind,ctx.now)
  const result=reconcile(ctx,{channel:"transfer",type:"transfer_finalized",authenticated:true,ledgerVerified:true,
    user:quote.user,reference:orderId,merchant:"fixed",network:deposit.network,tx:deposit.tx,index:deposit.idx,
    event:hash(JSON.stringify([deposit.network,deposit.tx,deposit.idx])),asset:quote.asset,receiver:deposit.target,
    unit:quote.unit,amount:deposit.amount,decimals:quote.decimals,success:true,final:true,observedAt:deposit.observed})
  if(result.status!=="paid")fail(409,"入账需重新核对")
  audit(db,ctx.user?.id??"fixed-adapter","fixed.match."+kind,orderId)
}

export function settleFixed(ctx,network){
  requireFixed(ctx)
  const db=ctx.db
  if(blockedNetwork(db,network))return {fulfilled:0,deferred:0,blocked:true}
  const ready=db.query(`SELECT e.order_id,e.deposit_id FROM fixed_evidence e
    JOIN fixed_deposits d ON d.id=e.deposit_id JOIN orders o ON o.id=e.order_id
    WHERE e.kind='wallet' AND d.network=? AND o.status='pending'
    AND NOT EXISTS(SELECT 1 FROM fixed_matches m WHERE m.deposit_id=d.id OR m.order_id=o.id)
    AND NOT EXISTS(SELECT 1 FROM fixed_evidence f WHERE f.id<>e.id AND (f.deposit_id=d.id OR f.order_id=o.id))
    AND NOT EXISTS(SELECT 1 FROM payment_reviews p WHERE p.order_id=o.id AND p.reason='固定地址付款凭证需复核')
    ORDER BY d.observed,d.idx LIMIT 50`).all(network)
  for(const row of ready){
    try{
      db.transaction(()=>matchFixed(ctx,row.deposit_id,row.order_id,"wallet")).immediate()
    }catch(error){
      if(error.status!==409)throw error
      hold(ctx,"transfer",["fixed-proof",row.deposit_id,row.order_id],"固定地址付款凭证需复核",row.order_id)
    }
  }
  return fulfillPending({db,config:ctx.config,merchant:"fixed"},network,ctx.now)
}
