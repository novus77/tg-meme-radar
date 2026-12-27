import {Database} from "bun:sqlite"
import {closeSync,lstatSync,openSync,readSync} from "node:fs"
import {fail,integer} from "./lib.js"

const application=0x4d525744 // MRWD
// Keep the file outside openDb's accepted revisions (0–2), even if its path is misconfigured.
const version=1001
const schema=[
  `CREATE TABLE watch_targets(
    network TEXT NOT NULL,target TEXT NOT NULL,address TEXT NOT NULL,start INTEGER NOT NULL,
    checkpoint TEXT,error TEXT,failures INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL,
    PRIMARY KEY(network,target)) STRICT`,
  `CREATE TABLE watch_entries(
    network TEXT NOT NULL,tx TEXT NOT NULL,idx INTEGER NOT NULL,target TEXT NOT NULL,
    amount TEXT NOT NULL,observed INTEGER NOT NULL,payer TEXT,source TEXT,kind TEXT,
    PRIMARY KEY(network,tx,idx),FOREIGN KEY(network,target) REFERENCES watch_targets) STRICT`,
  "CREATE INDEX watch_by_target ON watch_entries(network,target)",
  `CREATE TABLE watch_issues(
    network TEXT NOT NULL,target TEXT NOT NULL,tx TEXT NOT NULL,reason TEXT NOT NULL,
    PRIMARY KEY(network,target,tx),FOREIGN KEY(network,target) REFERENCES watch_targets) STRICT`
]

export function openWatchStore(file){
  const db=watchDatabase(file)
  const register=db.query(`INSERT INTO watch_targets(network,target,address,start,updated)
    VALUES(?,?,?,?,?) ON CONFLICT(network,target) DO NOTHING`)
  const state=db.query("SELECT address,start,checkpoint FROM watch_targets WHERE network=? AND target=?")
  const insert=db.query(`INSERT INTO watch_entries(network,tx,idx,target,amount,observed,payer,source,kind)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(network,tx,idx) DO NOTHING`)
  const duplicate=db.query(`SELECT 1 FROM watch_entries WHERE network=? AND tx=? AND idx=? AND target=?
    AND amount=? AND observed=? AND payer IS ? AND source IS ? AND kind IS ?`)
  const credited=db.query("SELECT 1 FROM watch_entries WHERE network=? AND target=? AND tx=?")
  const issue=db.query("SELECT reason FROM watch_issues WHERE network=? AND target=? AND tx=?")
  const record=db.query("INSERT INTO watch_issues(network,target,tx,reason) VALUES(?,?,?,?)")
  const save=db.query(`UPDATE watch_targets SET checkpoint=?,error=NULL,failures=0,updated=?
    WHERE network=? AND target=?`)
  const problem=db.query(`UPDATE watch_targets SET error=?,failures=failures+1,updated=?
    WHERE network=? AND target=? RETURNING failures`)
  const summary=db.query(`SELECT network,
    (SELECT count(*) FROM watch_entries e WHERE e.network=w.network AND e.target=w.target) processed,
    (SELECT count(*) FROM watch_issues i WHERE i.network=w.network AND i.target=w.target) issues,
    failures,error,updated FROM watch_targets w ORDER BY network,target`)

  function current(spec){
    if(!["bsc","solana"].includes(spec.network)||!text(spec.address)||!text(spec.target))
      fail(422,"观察目标无效")
    integer(spec.start,0,Number.MAX_SAFE_INTEGER)
    register.run(spec.network,spec.target,spec.address,spec.start,Date.now())
    const row=state.get(spec.network,spec.target)
    if(row.address!==spec.address||row.start!==spec.start)fail(422,"观察目标归属或起点不一致")
    return row.checkpoint
  }

  const commit=db.transaction((spec,previous,page)=>{
    const network=spec.network
    const target=spec.target
    const saved=current(spec)
    if(saved!==encode(network,previous)||page.conflict)conflict()
    const issues=page.issues??[]
    if(!Array.isArray(page.entries)||!Array.isArray(issues))conflict()
    const checkpoint=encode(network,page.checkpoint)
    if(!checkpoint&&(saved||page.entries.length||issues.length))conflict()
    if(checkpoint)checkProgress(spec,previous,page.checkpoint)

    let processed=0
    for(const entry of page.entries){
      if(!text(entry.tx)||!position(entry.index)||!text(entry.amount)||!position(entry.observedAt)||
        issue.get(network,target,entry.tx))conflict()
      const values=[network,entry.tx,entry.index,target,entry.amount,entry.observedAt,
        entry.payer??null,entry.source??null,entry.type??null]
      const changes=insert.run(...values).changes
      if(!changes&&!duplicate.get(...values))conflict()
      processed+=changes
    }
    // Solana's "before" is relative to this page. Only the reason belongs to the transaction.
    for(const item of issues){
      if(!text(item.tx)||!text(item.reason)||credited.get(network,target,item.tx))conflict()
      const existing=issue.get(network,target,item.tx)
      if(existing&&existing.reason!==item.reason)conflict()
      if(!existing)record.run(network,target,item.tx,item.reason)
    }
    save.run(checkpoint,Date.now(),network,target)
    return processed
  })

  return {
    registered(source){
      const rows=db.query(`SELECT network,address,target,start FROM watch_targets
        WHERE network=? AND address=? AND start=? LIMIT 2`).all(source.network,source.address,source.start)
      return rows.length===1?rows[0]:null
    },
    load:db.transaction(spec=>JSON.parse(current(spec))).immediate,
    commit:commit.immediate,
    problem:db.transaction((spec,category)=>{
      if(!["identity","evidence","unavailable"].includes(category))fail(422,"观察错误分类无效")
      current(spec)
      return problem.get(category,Date.now(),spec.network,spec.target).failures
    }).immediate,
    summary:()=>summary.all(),
    close:()=>db.close()
  }
}

const text=value=>typeof value==="string"&&value.length>0
const position=value=>Number.isSafeInteger(value)&&value>=0
const conflict=()=>fail(409,"观察凭证或断点不一致")

function encode(network,point){
  if(point==null)return null
  if(network==="solana"){
    if(!position(point.slot)||!text(point.signature))conflict()
    if(point.failed!==undefined&&typeof point.failed!=="boolean")conflict()
    return JSON.stringify({slot:point.slot,signature:point.signature,failed:point.failed})
  }
  if(!position(point.height)||!text(point.hash)||point.index!==undefined&&!position(point.index))conflict()
  return JSON.stringify({height:point.height,hash:point.hash,index:point.index})
}

function checkProgress(spec,previous,next){
  if(spec.network==="solana"){
    // More than one finalized signature can share a slot.
    if(next.slot<(previous?.slot??spec.start))conflict()
    if(next.signature===previous?.signature&&(next.slot!==previous.slot||
      previous.failed!==undefined&&next.failed!==previous.failed))conflict()
    return
  }
  if(next.height<(previous?.height??spec.start))conflict()
  if(next.height!==previous?.height)return
  if(next.hash!==previous.hash||
    next.index!==undefined&&(previous.index===undefined||next.index<previous.index))conflict()
}

function watchDatabase(file){
  if(!text(file)||file===":memory:"||file.startsWith("file:")||file.includes("\0"))
    fail(422,"需要独立观察库文件")
  const existing=lstatSync(file,{throwIfNoEntry:false})
  if(!existing)closeSync(openSync(file,"wx",0o600))
  if(existing){
    // Check the SQLite application ID before SQLite can open another database's journal.
    if(!existing.isFile())fail(422,"观察库文件无效")
    const fd=openSync(file,"r")
    try{
      const header=Buffer.alloc(72)
      if(readSync(fd,header,0,header.length,0)!==header.length||header.readUInt32BE(68)!==application)
        fail(409,"非独立观察库")
    }finally{closeSync(fd)}
  }

  const db=new Database(file,{readwrite:true,strict:true})
  try{
    db.exec("PRAGMA foreign_keys=ON")
    if(!existing)db.transaction(()=>{
      db.exec(`PRAGMA application_id=${application}; PRAGMA user_version=${version}`)
      for(const sql of schema)db.exec(sql)
    }).immediate()
    const objects=db.query("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL").all()
    if(db.query("PRAGMA application_id").get().application_id!==application||
      db.query("PRAGMA user_version").get().user_version!==version||
      objects.length!==schema.length||objects.some(row=>!schema.includes(row.sql)))
      fail(409,"观察库版本或结构不兼容")
    return db
  }catch(error){
    db.close()
    throw error
  }
}
