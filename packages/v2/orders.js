import {reviewQueue} from "./fixed-review.js"
import {blockedNetwork,fixedMode,fixedTarget,fixedInstructions,wallets} from "./fixed-wallet.js"
import {hold,report} from "./reviews.js"
import {audit,fail,hash,id,label} from "./lib.js"
import {catalog,currency,paidPlan,period} from "./plans.js"
import {grant,history,reverse} from "./membership.js"
import {amountLabel,configuration,cycle,minorUnits,networks,policy,readiness} from "./billing.js"

export function currentTransfer(row,quote) {
  return row.channel==="transfer"&&quote.policy===policy&&quote.unit===currency&&networks.includes(quote.network)
}

function orderView(row,now) {
  const q=JSON.parse(row.quote)
  return {id:row.id,...(q.merchant==="fixed"?{fixed:true}:{}),plan:row.plan,channel:row.channel,network:networks.includes(q.network)?q.network:null,created:row.created,deadline:row.deadline,
    status:row.status==="pending"&&row.deadline<=now?"expired":row.status,
    detail:row.detail,display:amountLabel(q),amount:q.amount,unit:q.unit,days:q.days,cycle:q.cycle??{days:q.days},decimals:q.decimals,version:q.version,
    received:row.amount,receivedDisplay:row.amount==null?null:amountLabel({...q,amount:row.amount}),
    historical:!currentTransfer(row,q),paid:row.paid,applied:row.applied}
}

export function orders(ctx) {
  const {db,method,path,user,body,now}=ctx
  const endpoint=/^\/orders\/([^/]+)\/(instructions|lookup)$/.exec(path)
  if(endpoint){
    if(method!==(endpoint[2]==="lookup"?"POST":"GET"))fail(405,"不支持的操作")
    return fixedInstructions(ctx,endpoint[1])
  }
  if (!["/membership","/orders"].includes(path))return
  if(user?.role!=="user"||user.disabled)fail(403,"需要有效的个人登录")
  if(method==="GET"){
    const rows=db.query("SELECT * FROM orders WHERE user_id=? ORDER BY created DESC,rowid DESC LIMIT 30").all(user.id)
    const items=rows.map(row=>orderView(row,now))
    if(path==="/orders")return {items}
    const plans=catalog(db).map(plan=>({...plan,offers:networks.flatMap(network=>{
      const offer=configuration(ctx,plan.plan,"transfer",network)
      return offer?[{channel:"transfer",network,display:amountLabel(offer),amount:offer.amount,unit:offer.unit,
        cycle:offer.cycle,decimals:offer.decimals}]:[]
    })}))
    const fixed=fixedMode(ctx)
    return {plans,networks:fixed?networks.filter(n=>fixedTarget(ctx,n)):networks,...(fixed?{fixed}:{}),
      cycle,active:period(db,user,now),orders:items,history:history(db,user.id)}
  }
  if(path!=="/orders"||method!=="POST")fail(405,"不支持的操作")
  if(Object.keys(body).some(key=>!["plan","channel","network"].includes(key)))fail(422,"仅可选择套餐、渠道与网络")
  const plan=paidPlan(body.plan)
  const channel=body.channel
  if(channel!=="transfer")fail(422,"仅支持 USDT 链上转账")
  const network=body.network
  if(!networks.includes(network))fail(422,"请选择 BSC 或 Solana 网络")
  const client=label(ctx.req?.headers.get("Idempotency-Key"),128)
  const last=db.query("SELECT * FROM orders WHERE user_id=? AND client_key=?").get(user.id,client)
  if(last){
    if(last.plan!==plan||last.channel!==channel)fail(409,"请求内容已变化")
    const previous=JSON.parse(last.quote)
    if(previous.network!==network)fail(409,"收款网络已变化，请重新建单")
    if(!currentTransfer(last,previous))fail(409,"历史订单仅供查看")
    return orderView(last,now)
  }
  const offer=configuration(ctx,plan,channel,network)
  if(!offer)fail(503,"USDT 链上转账尚未开放")
  const key=id()
  const active=period(db,user,now)
  if(active.next && active.next.plan!==plan)fail(409,"请先确认待生效的方案")
  const quote={...offer,plan,channel,user:user.id,reference:key,policy,receiver:offer.receiver??"isolated:"+key,...(offer.walletId?{display:amountLabel(offer)}:{})}
  const row=db.query(`INSERT INTO orders(id,user_id,plan,channel,quote,created,deadline,status,client_key)
    VALUES(?,?,?,?,?,?,?,'pending',?) RETURNING *`)
    .get(key,user.id,plan,channel,JSON.stringify(quote),now,Math.min(now+15*60000,offer.expiresAt??Infinity),client)
  audit(db,user.id,"order.created",key)
  return orderView(row,now)
}

function find(ctx,key) {
  const row=ctx.db.query("SELECT * FROM orders WHERE id=?").get(key)
  if(!row)fail(404,"订单不存在")
  return row
}

// No public callback route. Only in-memory reconciliation tests provide evidence.
// A live adapter must authenticate the provider before handing evidence to this layer.
function sandbox(ctx) {
  if(ctx.config?.checkout?.sandbox!==true||ctx.db.query("PRAGMA database_list").get().file)
    fail(503,"未启用内存验收通道")
}

function mismatch(e,q) {
  if(e.channel!==q.channel || e.merchant!==q.merchant || e.user!==q.user)return "归属不匹配"
  if(e.unit!==q.unit || String(e.amount)!==q.amount)return "实收金额或单位不符"
  if(e.success!==true||e.final!==true||e.receiver!==q.receiver||e.network!==q.network||
    e.asset!==q.asset||e.decimals!==q.decimals)return "链上凭证不匹配或未最终确认"
  return ""
}

export function reconcile(ctx,e) {
  sandbox(ctx)
  if(!ctx.db.inTransaction)return ctx.db.transaction(()=>reconcile(ctx,e)).immediate()
  const {db,now}=ctx
  const refund=e.type==="refund"
  if(e.channel!=="transfer"||e.authenticated!==true)fail(403,"仅接受已验证的链上转账")
  if(!refund&&e.type!=="transfer_finalized")fail(422,"该事件不代表已付款")
  const event=hash(JSON.stringify([e.channel,e.network,label(e.merchant,100),label(e.event,180)]))
  const row=db.query("SELECT * FROM orders WHERE id=?").get(label(e.reference,128))
  if(!row)return hold(ctx,e.channel,event,"未匹配订单")
  if(e.channel!==row.channel)fail(403,"渠道不一致")
  const q=JSON.parse(row.quote)
  if(!currentTransfer(row,q))fail(409,"历史订单仅供查看")
  if(!Number.isSafeInteger(e.index)||e.index<0)fail(422,"事件序号无效")
  const amount=minorUnits(e.amount)
  if(!amount)fail(422,"无效的到账金额")
  const tx=label(e.tx,160)
  const proof=hash(JSON.stringify([e.channel,label(e.network,80),e.network==="bsc"&&/^0x[\da-f]+$/i.test(tx)?tx.toLowerCase():tx,e.index]))
  if(q.merchant==="fixed"&&(!fixedMode(ctx)||refund||!db.query(`SELECT 1 FROM fixed_matches m
    JOIN fixed_deposits d ON d.id=m.deposit_id WHERE m.order_id=? AND d.wallet_id=? AND d.tx=? AND d.idx=?
    AND d.network=? AND d.amount=? AND d.observed=?`).get(row.id,q.walletId,tx,e.index,q.network,amount,e.observedAt??null)))
    fail(409,"固定地址入账尚未核实归属")
  const key=refund?"refund:"+proof+":"+hash(label(e.refundId,180)):proof
  const prior=db.query("SELECT * FROM payments WHERE event=? OR proof=?").all(event,key)
  if(prior.length){
    if(prior.some(p=>p.order_id!==row.id||p.proof!==key))fail(409,"凭证已关联其他入账")
    if(prior.some(p=>p.amount!==amount||p.unit!==e.unit||p.outcome!=="review"&&mismatch(e,q)))
      fail(409,"与原入账凭证不一致")
    return orderView(row,now)
  }
  label(e.unit,32)
  // Provisional transfers do not consume the receipt needed at finality.
  if(!refund&&e.final===false&&!mismatch({...e,final:true},q))
    return {...orderView(row,now),confirming:true}
  const payment=refund&&db.query("SELECT 1 FROM payments WHERE proof=? AND order_id=? AND outcome='paid'").get(proof,row.id)
  if(refund&&e.refundStatus!=="succeeded"){
    if(!["pending","failed"].includes(e.refundStatus))fail(422,"未知退款状态")
    if(!payment||mismatch(e,q))return hold(ctx,e.channel,event,"退款未匹配原付款",row.id)
    db.query(`INSERT INTO refund_state VALUES(?,?,?,?,?,?)
      ON CONFLICT(reference) DO UPDATE SET status=excluded.status,at=excluded.at WHERE refund_state.status='pending'`)
      .run(key,row.id,now,e.refundStatus,amount,e.unit)
    return orderView(row,now)
  }
  // A finalized transfer can be discovered after the checkout window closes.
  const timed=e.observedAt!==undefined||ctx.config.checkout.replay===true
  const at=timed?e.observedAt:now
  if(!refund&&(!Number.isSafeInteger(at)||at<=0||at>now))fail(409,"缺少可信到账时间")
  const reason=mismatch(e,q) || (refund ? (!payment||!["active","paid"].includes(row.status)?"退款归属待核对":"") :
    row.status!=="pending"?"重复到账":timed&&at<row.created?"提前到账":at>=row.deadline?"过期到账":
    timed&&at+1000>row.deadline?"临界到账待核对":"")
  const result=reason?"review":refund?"refund":"paid"
  db.query("INSERT INTO payments VALUES(?,?,?,?,?,?,?,?)").run(event,key,row.id,now,result,amount,e.unit,reason)
  db.query("INSERT INTO receipt_sources VALUES(?,?)").run(event,e.ledgerVerified?"ledger":"transfer")
  if(reason){
    hold(ctx,e.channel,event,reason,row.id)
    if(refund&&row.status!=="refunded")
      db.query("UPDATE orders SET status='refund_review',detail=? WHERE id=?").run(reason,row.id)
    else if(row.status==="pending") db.query("UPDATE orders SET status='review',detail=? WHERE id=?").run(reason,row.id)
  }else if(refund){
    const reversed=row.status==="paid"||reverse(ctx,row)
    if(!reversed)hold(ctx,e.channel,event,"权益已有后续变更",row.id)
    db.query("UPDATE orders SET status=?,detail=? WHERE id=?")
      .run(reversed?"refunded":"refund_review",reversed?"已确认退款":"权益已有后续变更，需复核",row.id)
  }else{
    db.query("UPDATE orders SET status='paid',paid=?,amount=? WHERE id=?").run(at,amount,row.id)
  }
  if(refund)db.query("INSERT OR REPLACE INTO refund_state VALUES(?,?,?,?,?,?)")
    .run(key,row.id,now,reason?"review":"succeeded",amount,e.unit)
  audit(db,"sandbox","payment."+result,row.id)
  return orderView(find(ctx,row.id),now)
}

export function fulfill(ctx,key) {
  sandbox(ctx)
  const {db,now}=ctx
  return db.transaction(()=>{
    const row=find(ctx,key)
    const q=JSON.parse(row.quote)
    if(!currentTransfer(row,q))fail(409,"历史订单仅供查看")
    if(q.merchant==="fixed"&&(!fixedMode(ctx)||!db.query("SELECT 1 FROM fixed_matches WHERE order_id=?").get(row.id)))
      fail(409,"未验证固定地址归属")
    if(row.status==="active")return orderView(row,now)
    if(q.merchant==="fixed"&&blockedNetwork(db,q.network))fail(409,"到账凭据冲突，暂停开通")
    if(row.status!=="paid"||!db.query("SELECT 1 FROM payments WHERE order_id=? AND outcome='paid'").get(key))
      fail(409,"当前订单没有可履约的入账")
    if(db.query("SELECT 1 FROM refund_state WHERE order_id=? AND status='pending'").get(key))fail(409,"退款处理中")
    if(ctx.config.features?.quota===false)fail(503,"权益服务暂停")
    grant({...ctx,user:ctx.user?.role==="admin"?ctx.user:undefined},row.user_id,{mode:"extend",plan:row.plan,days:q.days,cycle:q.cycle,reason:"订单开通",ref:"order:"+row.id})
    db.query("UPDATE orders SET status='active',applied=? WHERE id=?").run(now,key)
    db.query("DELETE FROM fulfillment_retry WHERE order_id=?").run(key)
    audit(db,ctx.user?.role==="admin"?ctx.user.id:"sandbox","order.applied",key)
    return orderView(find(ctx,key),now)
  }).immediate()
}

export function receive(ctx,event) {
  const row=reconcile(ctx,event)
  return event.type!=="refund"&&!ctx.defer&&row.status==="paid"?fulfill(ctx,row.id):row
}

export function finance(ctx) {
  const {db,now}=ctx
  const orders=db.query(`SELECT * FROM orders ORDER BY
      CASE WHEN ? AND status='paid' THEN 0 ELSE 1 END,created DESC,rowid DESC LIMIT 200`).all(Number(fixedMode(ctx)))
    .map(row=>({...orderView(row,now),userId:row.user_id}))
  const events=db.query(`SELECT p.order_id AS orderId,p.at,p.outcome,p.amount,p.unit,p.reason,source AS evidence,
    json_extract(o.quote,'$.network') network,json_extract(o.quote,'$.decimals') decimals FROM payments p JOIN orders o ON o.id=p.order_id
    LEFT JOIN receipt_sources USING(event) ORDER BY p.at DESC LIMIT 200`).all()
    .map(e=>({...e,display:e.outcome==="review"?null:amountLabel(e)}))
  const entries=db.query("SELECT at,user_id userId,actor,kind,reason,prior,result FROM entitlements ORDER BY seq DESC LIMIT 100").all()
    .map(item=>({...item,prior:JSON.parse(item.prior),result:JSON.parse(item.result)}))
  const fixed=fixedMode(ctx)&&ctx.user?.role==="admin"?{fixed:{wallets:wallets(ctx),deposits:reviewQueue(ctx),
    ...(ctx.config.publicProbe?{probe:ctx.config.publicProbe}:{})}}:{}
  const info=report(db)
  if(fixedMode(ctx)){
    info.checks=db.query("SELECT 1 FROM sqlite_master WHERE name='fixed_watch'").get()
      ?db.query(`SELECT 'transfer' AS channel,w.network,max(s.updated) AS updated,
          max(s.failures) AS failures,count(s.problem) AS blocked,max(s.problem) AS error
        FROM fixed_watch s JOIN fixed_wallets w ON s.wallet_id=w.id
        WHERE s.updated IS NOT NULL GROUP BY w.network`).all():[]
  }
  return {orders,events,entries,...fixed,...info,readiness:readiness(ctx),plans:catalog(db)}
}
