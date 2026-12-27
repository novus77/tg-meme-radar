import {Database} from "bun:sqlite"
import {writeFileSync} from "node:fs"
import {openDb} from "./db.js"
import {audit} from "./lib.js"

// Keep the source and its WAL intact. A rollback copy remains on the guarded
// schema so the pre-2.1 implicit monitor fallback cannot expose private data.
export function copyDatabase(action,source,target){
  if(!["upgrade","rollback"].includes(action)||!source||!target)
    throw Error("bun migrate.js upgrade|rollback <输入库> <全新输出路径>")
  const input=new Database(source,{readonly:true})
  try{
    if(!input.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='monitors'").get())
      throw Error("请选择 V2 数据库")
    writeFileSync(target,input.serialize(),{flag:"wx",mode:0o600})
  }finally{input.close()}
  const db=openDb(target)
  try{
    db.transaction(()=>{
      if(action==="rollback"){
        const now=Date.now()
        db.run("UPDATE services SET enabled=0 WHERE id='bot'")
        db.run("UPDATE sessions SET revoked_at=? WHERE revoked_at IS NULL",[now])
        db.run("UPDATE device_codes SET invalidated_at=? WHERE invalidated_at IS NULL",[now])
        db.run("UPDATE monitors SET enabled=0")
        db.run("UPDATE members SET valid=0")
        db.run("UPDATE bot_requests SET state='cancelled',challenge_digest=NULL WHERE consumed_at IS NULL")
        db.run("DELETE FROM bot_redeem")
        db.run("DELETE FROM receipts")
        db.run("UPDATE users SET version=version+1")
      }
      audit(db,"migration",action,"v2.1")
      if(db.query("PRAGMA integrity_check").get().integrity_check!=="ok"||db.query("PRAGMA foreign_key_check").get())
        throw Error("副本完整性检查失败，请勿使用")
    }).immediate()
  }finally{db.close()}
}
if(import.meta.main){
  copyDatabase(...Bun.argv.slice(2))
  console.log("副本已生成并通过完整性检查，未切换运行服务")
}
