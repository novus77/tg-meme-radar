import {Database} from "bun:sqlite"
import {readFileSync} from "node:fs"
import {hash,id} from "./lib.js"

export function openDb(file=":memory:"){
  const db=new Database(file,{create:true,strict:true})
  const revision=db.query("PRAGMA user_version").get().user_version
  if(revision>2){
    db.close()
    throw Error("此数据库版本高于 V2.1，请使用匹配的服务")
  }
  const sql=name=>readFileSync(import.meta.dir+"/"+name+".sql","utf8")
  db.exec(sql("schema"))
  db.transaction(()=>{
    const columns=db.query("PRAGMA table_info(quotes)").all()
    for(const field of ["dispute","name","icon"]){
      if(!columns.some(column=>column.name===field))db.run("ALTER TABLE quotes ADD COLUMN "+field+" TEXT")
    }
    if(revision<2){
      // V2.0 也会在验证后自动插入监控。只有显式开启的审计记录能证明用户意愿。
      db.query(`UPDATE monitors AS p SET enabled=0 WHERE enabled=1
        AND EXISTS(SELECT 1 FROM sources WHERE id=p.source_id AND visibility='private')
        AND NOT EXISTS(
          SELECT 1 FROM sources s JOIN chats c ON c.id=s.chat_id
          JOIN members m ON m.chat_id=c.id AND m.user_id=p.user_id
          WHERE s.id=p.source_id AND s.enabled AND c.bot_ok AND c.consent_at>0
          AND c.revoked_at IS NULL AND s.revoked_at IS NULL AND m.valid AND m.valid_until>?
          AND (SELECT action FROM audit WHERE actor=p.user_id AND target=p.source_id
          AND action IN ('monitor.0','monitor.1') AND at>=p.since ORDER BY id DESC LIMIT 1)='monitor.1'
        )`).run(Date.now())
      db.run("DELETE FROM receipts WHERE op IN ('/membership/redeem','/source-requests')")
      db.run("UPDATE users SET version=version+1")
    }
    for(const file of ["auth21","bot21","quota21","commerce"]){
      const ddl=sql(file)
      if(ddl.trim())db.exec(ddl)
    }
    if(!db.query("PRAGMA database_list").get().file)db.exec(sql("fixed"))
    db.exec("PRAGMA user_version=2")
  }).immediate()
  return db
}

const samples=[
  ["solana","So11111111111111111111111111111111111111112","SOL",284000],
  ["bsc","0x"+"1".repeat(40),"金豆",18100],
  ["ethereum","0x"+"1".repeat(40),"MOON",73100],
  ["solana","11111111111111111111111111111111","TIDE",12100],
  ["bsc","0x"+"2".repeat(40),"小虎",92000],
  ["ethereum","0x"+"3".repeat(40),"PICO",63500],
]
export function sample(db,i,at){
  const [chain,ca]=samples[i%7%6]
  const n=i%4
  const actor=["阿屿","林舟","小北","鲸落"][n]
  db.query("INSERT INTO mentions(id,chat_id,message_id,chain,ca,actor_id,actor,at,received) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(id(),"c"+(1+i%5),id(),chain,ca,String(501+n),actor,at,at)
}
export function seed(db){
  db.transaction(()=>{
    if(db.query("SELECT 1 FROM users LIMIT 1").get())return
    const now=Date.now(),start=now-86400000,end=now+30*86400000
    for(const [i,name] of ["陆遥","陈安","许夏","管理员"].entries()){
      db.query("INSERT INTO users(id,name,telegram_id,role,vip_from,vip_until) VALUES(?,?,?,?,?,?)")
        .run(i===3?"ops":"u"+(i+1),name,String(101+i),i===3?"admin":"user",start,i===0||i===2?end:0)
    }
    for(const [i,name] of ["链上研究所","早鸟交流群","深海俱乐部","北极星精选","鲸鱼观察站","夜航研究社","月光研究社"].entries()){
      const n=i+1,chat="c"+n,source="s"+n,pub=n===4||n===5
      db.query("INSERT INTO chats(id,telegram_id,owner_id,consent_at) VALUES(?,?,?,?)").run(chat,"-100000"+n,n===1?"101":"901",start)
      if(n===7)continue
      db.query("INSERT INTO sources(id,chat_id,name,visibility,granted_at) VALUES(?,?,?,?,?)").run(source,chat,name,pub?"public":"private",start)
      for(const u of ["u1",...(n===2?["u2"]:[]),...([3,5].includes(n)?["u3"]:[])]){
        if(n===6)continue
        db.query("INSERT INTO monitors VALUES(?,?,1,?,?)").run(u,source,Number(pub),start)
        if(!pub)db.query("INSERT INTO members(user_id,chat_id,valid,since,valid_until) VALUES(?,?,1,?,?)").run(u,chat,start,end)
      }
    }
    db.run("INSERT INTO admin_roles VALUES('ops','full')")
    db.query("INSERT INTO requests VALUES('r1','u2','月光研究社','pending',NULL,?,'c7',?)").run(end,now)
    db.query("INSERT INTO codes(id,mask,digest,days,expires_at) VALUES('demo','DEMO-••••',?,30,?)").run(hash("DEMO-2026"),end)
    for(const row of samples)db.query("INSERT INTO quotes(chain,ca,symbol,cap,updated) VALUES(?,?,?,?,?)").run(...row,now)
    for(let i=0;i<135;i++)sample(db,i,now-4000-i*(i<50?5500:45000))
  })()
}
