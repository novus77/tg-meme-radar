import {afterEach,beforeEach,expect,test} from "bun:test"
import {access,preferences,quota,scope,version} from "./access.js"
import {admin} from "./admin.js"
import {openDb,seed} from "./db.js"

let db
let now
beforeEach(()=>{
  db=openDb()
  seed(db)
  now=Date.now()
  db.query(`INSERT INTO members(user_id,chat_id,valid,since,valid_until)
    SELECT 'u2',id,1,?,? FROM chats WHERE id IN ('c1','c3','c6')`).run(now,now+5*86400000)
})
afterEach(()=>db.close())

const ctx=(id="u2")=>({db,now,user:db.query("SELECT * FROM users WHERE id=?").get(id),config:{demo:true}})
const list=(context=ctx())=>access({...context,path:"/sources",method:"GET"})
const monitor=(id,enabled=true,version,context=ctx())=>access({...context,path:"/sources/"+id+"/monitor",method:"PUT",body:{enabled,version}})
const set=days=>admin({...ctx("ops"),method:"POST",path:"/admin/users/u2/entitlements",body:{days}})

test("two clients share the final slot, duplicate targets are inert and stale changes conflict",()=>{
  monitor("s1")
  const web={...ctx(),req:{method:"PUT"}}
  const bot={...ctx(),req:{method:"POST"}}
  const view=list(web)
  expect(view.quota).toEqual({plan:"free",used:2,limit:3,remaining:1})
  const revision=view.items.find(s=>s.id==="s3").version
  const result=monitor("s3",true,revision,web)
  expect(result.quota.remaining).toBe(0)
  expect(monitor("s3",true,revision,web)).toEqual(result)
  expect(()=>monitor("s6",true,undefined,bot)).toThrow(expect.objectContaining({status:409,code:"QUOTA_FULL",quota:result.quota}))
  expect(()=>monitor("s3",false,revision,web)).toThrow("重新读取")
  expect(()=>monitor("s3",false,undefined,web)).toThrow("版本")
  expect(db.query("SELECT count(*) n FROM audit WHERE action='monitor.1' AND target='s3'").get().n).toBe(1)
  expect(version(bot)).toBe(result.accessVersion)
})

test("private switches are explicit and independent, public subscriptions cost no slots",()=>{
  expect(scope(ctx()).map(s=>s.id)).toEqual(["s2"])
  expect(quota(ctx("u1"))).toEqual({plan:"vip",limit:20,used:3,remaining:17})
  const other=version(ctx("u1"))
  monitor("s2",false)
  expect(scope(ctx())).toHaveLength(0)
  expect(version(ctx("u1"))).toBe(other)
  now+=100
  monitor("s2")
  expect(scope(ctx())[0].since).toBe(now)
  expect(()=>monitor("s4")).toThrow("无权限")
  expect(()=>monitor("s1",true,undefined,ctx("u3"))).toThrow("来源不可用")
  const url=new URL("http://localhost/sources?visibility=private&status=enabled&q=早鸟")
  expect(list({...ctx(),url}).items.map(s=>s.id)).toEqual(["s2"])
})

test("expiry releases slots and revalidation alone cannot restore a switch",()=>{
  const old=version(ctx())
  db.query("UPDATE members SET valid_until=? WHERE user_id='u2'").run(now)
  expect(quota(ctx()).used).toBe(0)
  expect(version(ctx())).not.toBe(old)
  expect(()=>monitor("s2")).toThrow("验证")
  db.query("UPDATE members SET valid_until=?,since=? WHERE user_id='u2'").run(now+5000,now)
  expect(scope(ctx())).toHaveLength(0)
  monitor("s2")
  db.run("UPDATE chats SET bot_ok=0 WHERE id='c2'; UPDATE chats SET bot_ok=1 WHERE id='c2'")
  expect(scope(ctx())).toHaveLength(0)
})

test("downgrade retains oldest then stable ID, renewal never reopens excess",()=>{
  set(1)
  monitor("s6")
  monitor("s3")
  monitor("s1")
  expect(quota(ctx()).used).toBe(4)
  const result=set(0)
  expect(result.affected).toEqual(["s6"])
  expect(result.quota.used).toBe(3)
  expect(list().items.find(s=>s.id==="s6").pauseReason).toBe("QUOTA_FULL")
  set(1)
  expect(quota(ctx()).used).toBe(3)
  now++
  monitor("s6")
  now+=86400000
  expect(access({...ctx(),method:"GET",path:"/me"}).quota.used).toBe(3)
  expect(set(1).quota.used).toBe(3)
})

test("preferences merge legacy data, preserve sites and reject outdated edits",()=>{
  db.run(`INSERT INTO prefs VALUES('u2',3,'{"alerts":{"gmgn":false},"theme":"dark"}')`)
  const patch=()=>access({...ctx(),method:"PATCH",path:"/preferences",body:{version:3,prefs:{alertsEnabled:false,alerts:{dex:true}}}})
  expect(patch().prefs).toMatchObject({theme:"dark",alertsEnabled:false,alerts:{gmgn:false,debot:true,dex:true}})
  expect(()=>patch()).toThrow("重新读取")
  expect(preferences(ctx()).version).toBe(4)
})

test("quota shutdown blocks synthetic writes and visibility without deleting switches",()=>{
  const off={...ctx(),config:{features:{quota:false}}}
  expect(()=>monitor("s1",true,undefined,off)).toThrow("暂停")
  expect(()=>list(off)).toThrow("暂停")
  expect(scope(off)).toHaveLength(0)
  expect(()=>monitor("s1",true,undefined,{...ctx(),config:{features:{groups:false}}})).toThrow("暂停")
  expect(quota(ctx()).used).toBe(1)
})

test("monitor and revision roll back with audit",()=>{
  const before=list()
  db.run("CREATE TRIGGER reject_write BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'rollback'); END")
  expect(()=>monitor("s1")).toThrow("rollback")
  expect(list()).toEqual(before)
})
