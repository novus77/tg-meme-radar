import {amountLabel,policy} from "./billing.js"
import {replayDestination} from "./collection-assets.js"
import {blockedNetwork,fixedCheckout,fixedMode,requireFixed,transferDifference} from "./fixed-wallet.js"
import {audit,fail,hash} from "./lib.js"

const profile=fixedCheckout()
const deposits=`SELECT d.*,w.version,w.target,w.address,w.enabled,w.network walletNetwork,
  m.order_id matched,v.actor firstBy,v.stamp,v.at firstAt
  FROM fixed_deposits d JOIN fixed_wallets w ON w.id=d.wallet_id
  LEFT JOIN fixed_matches m ON m.deposit_id=d.id
  LEFT JOIN fixed_review_votes v ON v.deposit_id=d.id AND v.stage='first'`

export function reviewQueue(ctx){
  if(!fixedMode(ctx))return []
  prepare(ctx)
  return ctx.db.query(deposits+` ORDER BY CASE WHEN m.deposit_id IS NOT NULL THEN 2
    WHEN EXISTS(SELECT 1 FROM fixed_evidence WHERE deposit_id=d.id AND kind IN ('withdrawal','discrepancy')) THEN 0
    ELSE 1 END,d.observed DESC,d.rowid DESC LIMIT 200`).all().map(row=>{
    const review=inspect(ctx,row)
    const offer=profile.offers.plus.transfer[row.network]
    return {id:row.id,network:row.network,amountDisplay:amountLabel({...offer,amount:row.amount}),
      observed:row.observed,reference:"…"+row.tx.slice(-8)+"#"+row.idx,version:row.version,
      state:review.state,...(review.reason?{reason:review.reason}:{}),evidenceId:review.evidenceId,orderId:review.orderId,firstBy:row.firstBy,
      canVote:review.state==="ready"||review.state==="first"&&row.firstBy!==ctx.user.id}
  })
}

export function confirmReview(ctx,evidenceId,match){
  requireFixed(ctx)
  const db=ctx.db
  return db.transaction(()=>{
    prepare(ctx)
    if(typeof evidenceId!=="string"||!evidenceId.trim()||ctx.body!==undefined&&
      (ctx.body?.evidenceId!==evidenceId||Object.keys(ctx.body).length!==2||
      !["ready","first"].includes(ctx.body.expectedStage)))fail(422,"请提交凭证编号及当前审核阶段")
    const row=db.query(deposits+" WHERE d.id=(SELECT deposit_id FROM fixed_evidence WHERE id=?)").get(evidenceId)
    if(!row)fail(404,"核对凭证不存在")
    const review=inspect(ctx,row)
    if(!review.stamp||review.evidenceId!==evidenceId)fail(409,"入账或归属凭证已失效、冲突或已关联")
    if(ctx.body&&ctx.body.expectedStage!==review.state)fail(409,"审核阶段已变化，请刷新并重新核对")
    if(row.firstBy===ctx.user.id)fail(409,"请由另一名财务管理员复核")
    const state=row.firstBy?"matched":"first"
    db.query(`INSERT INTO fixed_review_votes(deposit_id,order_id,evidence_id,actor,stage,at,stamp)
      VALUES(?,?,?,?,?,?,?)`).run(row.id,review.orderId,evidenceId,ctx.user.id,state,ctx.now,review.stamp)
    if(state==="matched"){
      match(ctx,row.id,review.orderId,"manual")
      if(!db.query(`SELECT 1 FROM fixed_matches m JOIN orders o ON o.id=m.order_id
        WHERE m.deposit_id=? AND m.order_id=? AND m.kind='manual' AND o.status='paid'`)
        .get(row.id,review.orderId))fail(409,"入账尚未完成关联")
    }
    audit(db,ctx.user.id,"fixed.review."+state,evidenceId)
    return {state}
  }).immediate()
}

function financeRole(db,actor){
  return db.query(`SELECT 1 FROM admin_roles a JOIN users u ON u.id=a.user_id
    WHERE a.user_id=? AND a.permission IN ('full','billing') AND u.role='admin' AND u.disabled=0`).get(actor)
}

function prepare(ctx){
  if(ctx.user?.role!=="admin"||ctx.user.disabled||!financeRole(ctx.db,ctx.user.id))fail(403,"需要有效的财务权限")
}

function inspect(ctx,row){
  const db=ctx.db
  const proofs=db.query("SELECT * FROM fixed_evidence WHERE deposit_id=? LIMIT 2").all(row.id)
  const proof=proofs.length===1?proofs[0]:null
  const review={state:"conflict",orderId:row.matched??proof?.order_id??null,evidenceId:proof?.id??null}
  if(row.matched)return {...review,state:"matched"}
  if(blockedNetwork(db,row.network))return {...review,state:"exception",reason:"该链到账凭据待重新核实"}
  if(!proofs.length&&!row.firstBy)return {...review,state:"unmatched"}
  if(proof?.kind==="discrepancy"){
    const item=db.query("SELECT deadline,quote FROM orders WHERE id=?").get(proof.order_id)
    const reason=transferDifference(item,row,JSON.parse(item.quote).amount)
    return reason?{...review,state:"exception",reason}:review
  }
  if(!proof||!["wallet","withdrawal"].includes(proof.kind)||proof.created>ctx.now||proof.created<row.observed)return review
  if(row.firstBy&&(!financeRole(db,row.firstBy)||row.firstAt>ctx.now))return review

  const order=db.query(`SELECT o.* FROM orders o WHERE o.id=? AND o.status='pending'
    AND o.paid IS NULL AND o.applied IS NULL
    AND NOT EXISTS(SELECT 1 FROM fixed_matches WHERE order_id=o.id)
    AND NOT EXISTS(SELECT 1 FROM fixed_evidence WHERE order_id=o.id AND deposit_id<>?)
    AND NOT EXISTS(SELECT 1 FROM fixed_review_votes WHERE (order_id=o.id OR evidence_id=?) AND deposit_id<>?)`)
    .get(proof.order_id,row.id,proof.id,row.id)
  if(!order||!validTransfer(ctx,row,order))return review

  if(proof.kind==="wallet"){
    if(row.firstBy||db.query("SELECT 1 FROM payment_reviews WHERE order_id=? AND reason='固定地址付款凭证需复核'").get(order.id))
      return review
    return {...review,state:"verifying"}
  }

  // Keep the original case bound to the first vote even if the evidence is later replaced.
  const stamp=hash(JSON.stringify([proof,order.id,order.user_id,order.quote,order.created,order.deadline,
    row.network,row.wallet_id,row.version,row.tx,row.idx,row.amount,row.observed,row.payer,row.created]))
  if(row.firstBy&&row.stamp!==stamp)return review
  return {...review,state:row.firstBy?"first":"ready",stamp}
}

function validTransfer(ctx,row,order){
  const expected=profile.offers[order.plan]?.transfer[row.network]
  const q=JSON.parse(order.quote)
  // The final block must fit the order window. Either review may happen after checkout expires.
  return expected&&row.enabled===1&&row.walletNetwork===row.network&&order.channel==="transfer"&&
    q.policy===policy&&q.reference===order.id&&q.user===order.user_id&&q.plan===order.plan&&q.channel===order.channel&&
    q.walletId===row.wallet_id&&q.receiver===row.target&&row.target===replayDestination(row.network,row.address)&&
    q.days===undefined&&q.cycle?.months===1&&q.cycle.zone==="UTC"&&Object.keys(q.cycle).length===2&&
    Object.entries(expected).every(([key,value])=>q[key]===value)&&row.amount===expected.amount&&
    Number.isSafeInteger(row.observed)&&row.observed>=order.created&&row.observed<=ctx.now&&row.observed+1000<=order.deadline
}
