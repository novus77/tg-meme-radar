import {schedule} from "./watch-cycle.js"
import {networks} from "./billing.js"
import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
import {requireFixed} from "./fixed-wallet.js"
import {fail,hash,id,integer} from "./lib.js"
import {hold} from "./reviews.js"

export function createFixedMonitor(ctx,options={}){
  requireFixed(ctx)
  const db=ctx.db
  db.exec(`CREATE TABLE IF NOT EXISTS fixed_watch(
    wallet_id TEXT PRIMARY KEY REFERENCES fixed_wallets,checkpoint TEXT,problem TEXT,
    failures INTEGER NOT NULL DEFAULT 0,updated INTEGER);
    CREATE TABLE IF NOT EXISTS fixed_transfer_accounts(
      deposit_id TEXT PRIMARY KEY REFERENCES fixed_deposits,digest TEXT NOT NULL)`)
  // fixed_wallets has one version per (network,target). Pausing checkout only changes fixed_switches.
  const register=db.query(`INSERT INTO fixed_watch(wallet_id)
    SELECT id FROM fixed_wallets WHERE network=? AND enabled=1 ON CONFLICT(wallet_id) DO NOTHING`)
  const targets=db.query(`SELECT wallet_id,target,checkpoint FROM fixed_wallets JOIN fixed_watch ON wallet_id=id
    WHERE network=? AND enabled=1 ORDER BY version`)
  const insert=db.query(`INSERT INTO fixed_deposits(id,network,wallet_id,tx,idx,amount,observed,payer,created)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(network,tx,idx) DO NOTHING`)
  const accounts=db.query("INSERT INTO fixed_transfer_accounts(deposit_id,digest) VALUES(?,?)")
  const duplicate=db.query(`SELECT 1 FROM fixed_deposits d JOIN fixed_transfer_accounts a ON a.deposit_id=d.id
    WHERE network=? AND tx=? AND idx=? AND wallet_id=? AND amount=? AND observed=? AND payer IS ? AND digest=?`)
  const save=db.query(`UPDATE fixed_watch SET checkpoint=?,problem=NULL,failures=0,updated=? WHERE wallet_id=?`)
  const issue=db.query(`UPDATE fixed_watch SET problem=?,failures=failures+1,updated=? WHERE wallet_id=? RETURNING failures`)
  const commit=db.transaction((network,wallet,page)=>{
    const now=Date.now()
    const held=db.query("SELECT tx,idx FROM fixed_holds WHERE wallet_id=?").get(wallet.wallet_id)
    if(held?.tx&&!page.entries.some(e=>e.tx===held.tx&&e.index===held.idx))
      fail(409,"原冲突流水尚未核实")
    let processed=0
    for(const entry of page.entries){
      // The source token account can change even when the verified owner is the same or unknown.
      const digest=hash(JSON.stringify([entry.source??entry.payer,wallet.target]))
      const key=id()
      const result=insert.run(key,network,wallet.wallet_id,entry.tx,entry.index,entry.amount,entry.observedAt,entry.payer,now)
      if(!result.changes){
        if(!duplicate.get(network,entry.tx,entry.index,wallet.wallet_id,entry.amount,entry.observedAt,entry.payer,digest))
          throw Object.assign(new Error("重放入账凭证不一致"),{status:409,tx:entry.tx,idx:entry.index})
        continue
      }
      accounts.run(key,digest)
      processed++
    }
    for(const item of page.issues??[])
      hold({db,now},"transfer",["fixed",network,wallet.wallet_id,item.tx],item.reason)
    if(held)db.query("DELETE FROM fixed_holds WHERE wallet_id=?").run(wallet.wallet_id)
    save.run(JSON.stringify(page.checkpoint??null),now,wallet.wallet_id)
    return processed
  })

  async function collect(network,stats){
    const reader=network==="bsc"?bscPage:solanaPage
    register.run(network)
    for(const row of targets.all(network)){
      try{
        if(typeof options[network]!=="function")fail(503,"缺少只读回放源")
        integer(network==="bsc"?options.fromBlock:options.fromSlot,0,Number.MAX_SAFE_INTEGER)
        const page=await reader({...options,rpc:options[network],target:row.target,
          checkpoint:JSON.parse(row.checkpoint),includePayer:true,fixed:true})
        if(page.conflict)fail(409,"签名与交易状态冲突")
        requireFixed(ctx)
        stats.processed+=commit.immediate(network,row,page)
      }catch(error){
        stats.error=error?.status===422?"identity":error?.status===409?"evidence":"unavailable"
        if(stats.error!=="unavailable"){
          db.query(`INSERT INTO fixed_holds VALUES(?,?,?,?,?)
            ON CONFLICT(wallet_id) DO UPDATE SET tx=coalesce(tx,excluded.tx),idx=coalesce(idx,excluded.idx)`)
            .run(row.wallet_id,network,error.tx??null,error.idx??null,Date.now())
        }
        stats.retry=Math.max(stats.retry,issue.get(stats.error,Date.now(),row.wallet_id).failures)
      }
    }
  }

  async function scan(network){
    requireFixed(ctx)
    const stats={processed:0,fulfilled:0,deferred:0,retry:0}
    try{
      await collect(network,stats)
    }catch{
      stats.error="unavailable"
      stats.retry||=1
    }
    // Previously recorded deposits may still need attention even when every source failed.
    try{
      const result=options.afterScan?.(network)
      stats.fulfilled=result?.fulfilled??0
      stats.deferred=result?.deferred??0
    }catch{
      stats.error??="unavailable"
      stats.retry||=1
    }
    return stats
  }

  const jobs=networks.map(network=>schedule(()=>scan(network)))
  return {
    async tick(){
      const results=await Promise.all(jobs.map(job=>job.tick()))
      return Object.fromEntries(networks.map((network,i)=>[network,results[i]]))
    },
    start(interval){jobs.forEach(job=>job.start(interval))},
    async stop(){await Promise.all(jobs.map(job=>job.stop()))}
  }
}
