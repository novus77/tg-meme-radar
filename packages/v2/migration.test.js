import {copyDatabase} from "./migrate.js"
import {test,expect} from "bun:test"
import {Database} from "bun:sqlite"
import {mkdtempSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {openDb,seed} from "./db.js"
import {receiver} from "./polling.js"
import {createHandler} from "./server.js"

test("E20 升级和重复打开旧库，区分自动、显式、过期和缺失的开关",async()=>{
  const folder=mkdtempSync(tmpdir()+"/radar-upgrade-")
  const file=folder+"/fixture.db"
  try{
    const old=new Database(file)
    old.exec(await Bun.file(import.meta.dir+"/schema.sql").text())
    seed(old)
    old.exec(`PRAGMA user_version=1;
      ALTER TABLE quotes DROP COLUMN dispute;
      INSERT INTO audit(at,actor,action,target) VALUES(unixepoch()*1000,'u1','monitor.1','s1'),(unixepoch()*1000,'u1','monitor.1','s3');
      UPDATE members SET valid_until=0 WHERE user_id='u1' AND chat_id='c3';
      DELETE FROM monitors WHERE user_id='u2';
      UPDATE monitors SET enabled=0 WHERE user_id='u3';
      INSERT INTO sessions VALUES('revoked','u1','disabled','web',1,1,5000000000000,2);`)
    old.close()
    for(const phase of ["升级","重启"]){
      const db=openDb(file)
      expect(db.query("SELECT cap,dispute FROM quotes WHERE cap>0 LIMIT 1").get()).toMatchObject({dispute:null})
      expect(db.query("PRAGMA user_version").get().user_version).toBe(2)
      expect(db.query("SELECT source_id FROM monitors WHERE enabled AND source_id IN ('s1','s2','s3') ORDER BY source_id").all())
        .toEqual(phase==="升级"?[{source_id:"s1"}]:[{source_id:"s1"},{source_id:"s2"}])
      expect(db.query("SELECT revoked_at FROM sessions").get().revoked_at).toBe(2)
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([])
      db.run("UPDATE monitors SET enabled=1 WHERE user_id='u1' AND source_id='s2'")
      db.close()
    }
  }finally{rmSync(folder,{recursive:true,force:true})}
})

test("轮询与 Webhook 互斥，接收器重启延续已提交的更新位置",async()=>{
  const db=openDb()
  const config={origin:"http://localhost",polling:true,features:{quota:true},botUrl:"https://t.me/RadarTestBot"}
  const calls=[]
  const call=async(method,body)=>{
    if(method==="getMe")return {id:80,is_bot:true,username:"RadarTestBot",can_read_all_group_messages:true}
    if(method==="getWebhookInfo")return {url:""}
    if(method==="getUpdates"){
      calls.push(body)
      return [{update_id:27,message:{chat:{id:9,type:"private"},from:{id:9,first_name:"丙"},text:"/start"}}]
    }
    return {message_id:1}
  }
  await expect(receiver(db,config,(method,body)=>method==="getWebhookInfo"?{url:"https://example.invalid"}:call(method,body)))
    .rejects.toMatchObject({status:409})
  await (await receiver(db,config,call))()
  await (await receiver(db,config,call))()
  expect(calls[0].allowed_updates).toContain("callback_query")
  expect(calls[1].offset).toBe(28)
  expect(db.query("SELECT count(*) n FROM updates").get().n).toBe(1)
  const res=await createHandler(db,config)(new Request(config.origin+"/api/v2/telegram/webhook",{method:"POST"}))
  expect(res.status).toBe(404)
  db.close()
})

test("回退副本保留来源和轮询进度，吊销会话及未消费码，源库不变",()=>{
  const folder=mkdtempSync(tmpdir()+"/radar-copy-")
  const file=folder+"/source.db"
  try{
    const db=openDb(file)
    seed(db)
    db.run("INSERT INTO poll_offsets VALUES('123',42)")
    db.run("INSERT INTO sessions VALUES('one','u1','digest','web',1,1,9999999999999,NULL)")
    db.run("INSERT INTO device_codes VALUES('test','u1','web','fixture',1,9999999999999,NULL,NULL,NULL)")
    copyDatabase("upgrade",file,folder+"/upgrade.db")
    copyDatabase("rollback",folder+"/upgrade.db",folder+"/safe.db")
    expect(()=>copyDatabase("rollback",file,folder+"/safe.db")).toThrow()
    const safe=openDb(folder+"/safe.db")
    expect(safe.query("SELECT next_update FROM poll_offsets").get().next_update).toBe(42)
    expect(safe.query("SELECT 1 FROM monitors WHERE enabled").get()).toBeNull()
    expect(safe.query("SELECT 1 FROM sessions WHERE revoked_at IS NULL").get()).toBeNull()
    expect(safe.query("SELECT 1 FROM device_codes WHERE invalidated_at IS NULL").get()).toBeNull()
    expect(db.query("SELECT 1 FROM monitors WHERE enabled").get()).toBeTruthy()
    safe.close()
    db.close()
  }finally{rmSync(folder,{recursive:true,force:true})}
})
