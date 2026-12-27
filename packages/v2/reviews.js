import {amountLabel} from "./billing.js"
import {audit,fail,hash,id,label} from "./lib.js"

// Never retain customer-entered evidence, callback payloads or wallet details.
export function hold(ctx,channel,identity,reason,order=null) {
  const evidence=hash(JSON.stringify([channel,identity]))
  ctx.db.query("INSERT INTO payment_reviews(id,evidence,order_id,channel,created,reason) VALUES(?,?,?,?,?,?) ON CONFLICT(evidence) DO NOTHING")
    .run(id(),evidence,order,channel,ctx.now,reason)
  return {status:"review",detail:reason}
}

export function vote(ctx,key) {
  const {db,user,body,now}=ctx
  const review=db.query("SELECT state FROM payment_reviews WHERE id=?").get(key)
  if(!review)fail(404,"复核记录不存在")
  if(!["open","first"].includes(review.state))fail(409,"复核已结束")
  const prior=db.query("SELECT actor,decision FROM review_votes WHERE review_id=?").get(key)
  if(prior?.actor===user.id)fail(409,"不能重复复核，请更换操作人")
  if(!["hold","investigate"].includes(body.decision))fail(422,"复核意见无效")
  db.query("INSERT INTO review_votes VALUES(?,?,?,?,?)").run(key,user.id,now,body.decision,label(body.reason,160))
  const state=!prior?"first":prior.decision!==body.decision?"conflict":body.decision==="hold"?"held":"investigate"
  db.query("UPDATE payment_reviews SET state=? WHERE id=?").run(state,key)
  audit(db,user.id,"payment.review."+state,key)
  return {state}
}

export function report(db) {
  const issues=db.query(`SELECT v.id,v.channel,v.order_id orderId,v.created,v.reason,v.state,
    json_extract(o.quote,'$.network') network FROM payment_reviews v LEFT JOIN orders o ON o.id=v.order_id
    ORDER BY v.created DESC LIMIT 200`).all()
  const refunds=db.query(`SELECT r.order_id orderId,r.at,r.status,r.unit,r.amount,json_extract(o.quote,'$.decimals') decimals,
    json_extract(o.quote,'$.network') network FROM refund_state r JOIN orders o ON o.id=r.order_id ORDER BY r.at DESC LIMIT 200`).all()
    .map(r=>({...r,display:r.status==="succeeded"?amountLabel(r):null}))
  // SUM coerces decimal text to floating point for amounts beyond SQLite's signed integer range.
  const groups=new Map()
  const records=db.query(`SELECT o.channel,p.unit,p.outcome,CAST(p.amount AS TEXT) amount,
    json_extract(o.quote,'$.network') network,json_extract(o.quote,'$.decimals') decimals
    FROM payments p JOIN orders o ON p.order_id=o.id`)
  for(const row of records.iterate()){
    const key=JSON.stringify([row.channel,row.network,row.unit,row.decimals])
    const group=groups.get(key)??{channel:row.channel,network:row.network,unit:row.unit,decimals:row.decimals,
      paid:0n,refunded:0n,exceptions:0}
    if(row.outcome==="paid")group.paid+=BigInt(row.amount)
    if(row.outcome==="refund")group.refunded+=BigInt(row.amount)
    if(row.outcome==="review")group.exceptions++
    groups.set(key,group)
  }
  const totals=Array.from(groups.values(),t=>({...t,paid:String(t.paid),refunded:String(t.refunded),
    paidDisplay:amountLabel({...t,amount:t.paid}),refundedDisplay:amountLabel({...t,amount:t.refunded})}))
  const checks=db.query("SELECT channel,updated,failures FROM settlement_cursor").all()
    .map(c=>c.channel.startsWith("transfer:")?{...c,channel:"transfer",network:c.channel.slice(9)}:c)
  if(db.query("SELECT 1 FROM sqlite_master WHERE name='collection_watch'").get()){
    const pending=db.query(`SELECT problem FROM collection_watch
      WHERE network=? AND problem IS NOT NULL ORDER BY attempt DESC`)
    for(const check of checks){
      const failures=pending.all(check.network)
      check.error=failures[0]?.problem??null
      check.blocked=failures.length
    }
  }
  return {issues,refunds,totals,checks}
}
