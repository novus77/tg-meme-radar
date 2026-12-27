import {replayCheckout,replayDestination} from "./collection-assets.js"
import {audit,fail,hash,id} from "./lib.js"

const codes={bsc:["DEMO-BSC-A","DEMO-BSC-B"],solana:["DEMO-SOLANA-A","DEMO-SOLANA-B"]}
const assetNames={bsc:"USDT · Binance-Peg（模拟）",solana:"USDT · SPL（模拟）"}

export function fixedCheckout(){
  const profile=replayCheckout()
  for(const plan of Object.values(profile.offers))
    for(const offer of Object.values(plan.transfer))offer.merchant="fixed"
  return {...profile,fixed:true,replay:false}
}

export function fixedMode(ctx){
  const checkout=ctx.config?.checkout
  return ctx.config?.demo===true&&checkout?.fixed===true&&checkout.sandbox===true&&
    checkout.replay===false&&!ctx.db.query("PRAGMA database_list").get().file
}

export function requireFixed(ctx){
  if(!fixedMode(ctx))fail(503,"固定地址仅限独立内存演练")
}

function latest(db,network){
  return db.query(`SELECT w.*,s.enabled active,s.version revision FROM fixed_wallets w
    JOIN fixed_switches s ON s.network=w.network WHERE w.network=? ORDER BY w.version DESC LIMIT 1`).get(network)
}

export function fixedTarget(ctx,network){
  if(!fixedMode(ctx)||blockedNetwork(ctx.db,network))return
  const row=latest(ctx.db,network)
  if(row?.active&&row.enabled&&codes[network].includes(row.address)&&row.target===replayDestination(network,row.address))
    return row
}

export function wallets(ctx){
  requireFixed(ctx)
  const full=ctx.db.query("SELECT permission FROM admin_roles WHERE user_id=?").get(ctx.user?.id)?.permission==="full"
  return Object.keys(codes).map(network=>{
    const row=latest(ctx.db,network)
    return {network,enabled:!!row?.active,blocked:blockedNetwork(ctx.db,network),version:row?.revision??0,addressVersion:row?.version??null,address:row?
      (full?row.address:"••••"+row.address.slice(-2)):null}
  })
}

// The only accepted inputs are non-payable demo identifiers. A switch never deletes a watched version.
export function configureWallet(ctx,body){
  requireFixed(ctx)
  const db=ctx.db
  if(!db.inTransaction)return db.transaction(()=>configureWallet(ctx,body)).immediate()
  if(ctx.user?.role!=="admin"||!db.query(`SELECT 1 FROM admin_roles a JOIN users u ON u.id=a.user_id
    WHERE a.user_id=? AND a.permission='full' AND u.role='admin' AND u.disabled=0`).get(ctx.user.id))
    fail(403,"需要完整管理员权限")
  const network=body.network
  if(typeof network!=="string"||!Object.hasOwn(codes,network)||!codes[network].includes(body.address)||
    typeof body.enabled!=="boolean")fail(422,"仅可使用所选网络的模拟收款代号")
  const prior=latest(db,network)
  const current=prior?.revision??0
  if(body.version!==undefined&&body.version!==current)fail(409,"配置已变化，请先刷新")
  if(!body.enabled&&prior?.address!==body.address)fail(422,"请先核对当前地址，再停用该网络")
  if(prior?.address===body.address&&!!prior.active===body.enabled)return {version:current}
  const version=current+1
  if(prior?.address!==body.address){
    const target=replayDestination(network,body.address)
    if(db.query("SELECT 1 FROM fixed_wallets WHERE network=? AND target=?").get(network,target))
      fail(409,"已替换的旧目标需保留查账，请勿重用")
    db.query("INSERT INTO fixed_wallets VALUES(?,?,?,?,?,1,?)")
      .run(id(),network,version,body.address,target,ctx.now)
  }
  db.query("INSERT OR REPLACE INTO fixed_switches VALUES(?,?,?)").run(network,version,Number(body.enabled))
  audit(db,ctx.user.id,body.enabled?"wallet.enable":"wallet.pause",network+"#"+version)
  return {version}
}

export function changeWallet(ctx){
  const body=ctx.body
  if(Object.keys(body).some(key=>!["network","enabled","version","confirmed","address"].includes(key))||
    !Number.isSafeInteger(body.version)||body.confirmed!==true)fail(422,"请核对网络和完整模拟代号")
  const session=ctx.session
  if(session?.kind!=="admin"||session.user_id!==ctx.user.id||session.created_at>ctx.now||
    ctx.now-session.created_at>300000)fail(403,"更改收款配置前请重新登录管理员账号")
  return configureWallet(ctx,body)
}

export function transferDifference(order,deposit,expected){
  if(deposit.observed>=order.deadline)return "迟付"
  if(deposit.observed+1000>order.deadline)return "跨截止秒"
  if(deposit.amount!==expected)return BigInt(deposit.amount)<BigInt(expected)?"少付":"多付"
  return null
}

export function fixedInstructions(ctx,key){
  requireFixed(ctx)
  if(ctx.user?.role!=="user"||ctx.user.disabled||ctx.session&&ctx.session.kind!=="web")
    fail(403,"请使用会员本人工作台")
  const db=ctx.db
  const row=db.query(`SELECT o.*,w.address,w.network FROM orders o
    JOIN fixed_wallets w ON w.id=json_extract(o.quote,'$.walletId')
    WHERE o.id=? AND o.user_id=? AND json_extract(o.quote,'$.merchant')='fixed'`).get(key,ctx.user.id)
  if(!row)fail(404,"没有这张订单")
  const q=JSON.parse(row.quote)
  if(q.network!==row.network||q.user!==row.user_id||q.reference!==row.id||
    q.receiver!==replayDestination(row.network,row.address))fail(409,"订单收款快照异常")
  const status=row.status==="pending"&&row.deadline<=ctx.now?"expired":row.status
  if(ctx.method==="POST"){
    const tx=ctx.body.tx??""
    if(Object.keys(ctx.body).some(k=>k!=="tx")||typeof tx!=="string")fail(422,"仅可提交查询线索")
    if(tx){
      const valid=row.network==="bsc"?/^0x[0-9a-f]{64}$/i:/^[1-9A-HJ-NP-Za-km-z]{64,88}$/
      if(!valid.test(tx))fail(422,"交易标识格式不正确")
      if(["pending","expired"].includes(status)){
        db.query("INSERT OR REPLACE INTO fixed_queries VALUES(?,?,?)")
          .run(key,hash(row.network==="bsc"?tx.toLowerCase():tx),ctx.now)
        audit(db,ctx.user.id,"wallet.lookup",key)
      }
    }
  }
  const query=db.query("SELECT tx_hash FROM fixed_queries WHERE order_id=?").get(key)
  const submitted=!!query
  const candidates=submitted?db.query(`SELECT tx,amount,observed FROM fixed_deposits WHERE wallet_id=? AND network=?
    AND observed>=? AND observed<=?
    AND NOT EXISTS(SELECT 1 FROM fixed_matches m WHERE m.deposit_id=fixed_deposits.id AND m.order_id<>?)
    AND NOT EXISTS(SELECT 1 FROM fixed_evidence e WHERE e.deposit_id=fixed_deposits.id AND e.order_id<>?)
    `).all(q.walletId,row.network,row.created,ctx.now,key,key)
    .filter(item=>hash(item.tx)===query.tx_hash):[]
  const located=candidates.length>0
  const proof=db.query(`SELECT d.amount,d.observed,e.kind FROM fixed_evidence e JOIN fixed_deposits d
    ON d.id=e.deposit_id WHERE e.order_id=? ORDER BY e.created LIMIT 1`).get(key)
  const pendingReview=["pending","expired"].includes(status)&&!!proof
  const discrepancy=proof?transferDifference(row,proof,q.amount):
    candidates.length===1?transferDifference(row,candidates[0],q.amount):null
  const networkBlocked=blockedNetwork(db,row.network)&&["pending","paid"].includes(status)
  return {id:key,networkBlocked,network:row.network,plan:row.plan,beneficiary:ctx.user.name,
    address:status==="pending"&&!networkBlocked&&!submitted&&!pendingReview?row.address:null,assetLabel:assetNames[row.network],
    deadline:row.deadline,now:ctx.now,status,submitted,located,pendingReview,discrepancy,display:q.display}
}

export function blockedNetwork(db,network){
  return !!db.query("SELECT 1 FROM fixed_holds WHERE network=? LIMIT 1").get(network)
}
