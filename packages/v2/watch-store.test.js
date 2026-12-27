import {afterEach,beforeEach,expect,test} from "bun:test"
import {Database} from "bun:sqlite"
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {bscPage} from "./bsc-reader.js"
import {solanaPage} from "./solana-reader.js"
import {replayDestination} from "./collection-assets.js"
import {bscFixture,solFixture,sig,word} from "./collection-fixtures.js"
import {openWatchStore} from "./watch-store.js"

const time=1700000000000
const bscRow={network:"bsc",id:"watch-bsc",amount:"9900000000000000001"}
const solRow={network:"solana",id:"watch-sol",amount:"9900000"}
const destination=replayDestination("bsc",bscRow.id)
const bsc={network:"bsc",address:destination,target:destination,start:100}
const sol={network:"solana",address:"owner",target:replayDestination("solana",solRow.id),start:100}
const options={fixed:true,includePayer:true}
const block={height:100,hash:word(200)}
const next={height:101,hash:word(201)}

let folder,file
const stores=[]
beforeEach(()=>{
  folder=mkdtempSync(tmpdir()+"/radar-watch-")
  file=folder+"/watch.sqlite"
})
afterEach(()=>{
  while(stores.length)stores.pop().close()
  rmSync(folder,{recursive:true,force:true})
})
function open(){
  const store=openWatchStore(file)
  stores.push(store)
  return store
}
function reopen(){
  stores.pop().close()
  return open()
}

test("独立文件只接收本版观察库，不改动已有空文件、非库文件或模拟业务表",()=>{
  for(const data of ["","not a database"]){
    writeFileSync(file,data)
    expect(()=>open()).toThrow()
    expect(readFileSync(file,"utf8")).toBe(data)
  }
  const other=folder+"/other.sqlite"
  const db=new Database(other)
  db.exec("PRAGMA user_version=1; CREATE TABLE orders(id TEXT); INSERT INTO orders VALUES('fixture')")
  db.close()
  const before=readFileSync(other)
  expect(()=>openWatchStore(other)).toThrow()
  expect(readFileSync(other)).toEqual(before)
})

test("重开校验库标识、版本和表结构，不能在不兼容库补表、升级或降级",()=>{
  const changes=["PRAGMA application_id=0","PRAGMA user_version=0","PRAGMA user_version=9999",
    "CREATE TABLE orders(id TEXT)","DROP TABLE watch_entries"]
  for(const [index,sql] of changes.entries()){
    const path=folder+"/incompatible-"+index+".sqlite"
    openWatchStore(path).close()
    const db=new Database(path)
    // V2's business opener refuses revisions above 2 before creating any tables.
    expect(db.query("PRAGMA user_version").get().user_version).toBeGreaterThan(2)
    db.exec(sql)
    db.close()
    const before=readFileSync(path)
    expect(()=>openWatchStore(path)).toThrow()
    expect(readFileSync(path)).toEqual(before)
  }
})

test("首次读取固定每链目标归属和起点，未成功过也不能换起点或改归属",()=>{
  const initial=open()
  expect(initial.summary()).toEqual([])
  expect(initial.load(sol)).toBeNull()
  const store=reopen()
  for(const invalid of [{...sol,start:101},{...sol,address:"other"}]){
    expect(()=>store.load(invalid)).toThrow()
    expect(()=>store.problem(invalid,"identity")).toThrow()
    expect(()=>store.commit(invalid,null,{entries:[],checkpoint:null})).toThrow()
  }
  for(const start of [-1,0.5,undefined,Number.MAX_SAFE_INTEGER+1])
    expect(()=>store.load({...bsc,start})).toThrow()
  expect(store.load({...sol,network:"bsc",address:"other",start:0})).toBeNull()
  expect(store.load({...sol,target:"another",address:"other",start:1})).toBeNull()
  expect(store.load(sol)).toBeNull()
  expect(store.summary().every(row=>row.failures===0)).toBe(true)
})

test("两链真实 reader 的合成页落盘，重开续读，空轮不重复计数，汇总只含计数及状态",async()=>{
  const a=bscFixture(bscRow,time)
  const b=solFixture(solRow,time)
  const readBsc=checkpoint=>bscPage({...options,rpc:a.rpc,target:bsc.target,fromBlock:bsc.start,checkpoint})
  const readSol=checkpoint=>solanaPage({...options,rpc:b.rpc,target:sol.target,fromSlot:sol.start,checkpoint})
  const store=open()
  const before=Date.now()
  const first=await readBsc(store.load(bsc))
  const second=await readSol(store.load(sol))
  expect(store.commit(bsc,null,first)).toBe(1)
  expect(store.commit(sol,null,second)).toBe(1)
  const resumed=reopen()
  expect(resumed.load(bsc)).toEqual(block)
  expect(resumed.load(sol)).toEqual({slot:102,signature:sig(1),failed:false})
  for(const [spec,read,page] of [[bsc,readBsc,first],[sol,readSol,second]]){
    const previous=resumed.load(spec)
    expect(resumed.commit(spec,previous,page)).toBe(0)
    expect(resumed.commit(spec,previous,await read(previous))).toBe(0)
    expect(resumed.load(spec)).toEqual(previous)
  }
  const rows=resumed.summary()
  expect(rows).toEqual(["bsc","solana"].map(network=>({
    network,processed:1,issues:0,failures:0,error:null,updated:expect.any(Number)
  })))
  for(const row of rows){
    expect(row.updated).toBeGreaterThanOrEqual(before)
    expect(row.updated).toBeLessThanOrEqual(Date.now())
  }
})

test("同链按交易和序号去重，保留不同序号，不能把同一事件重放到另一目标",async()=>{
  const store=open()
  const page=await bscPage({...options,rpc:bscFixture(bscRow,time).rpc,target:bsc.target,fromBlock:100})
  const entry=page.entries[0]
  expect(store.commit(bsc,null,{...page,entries:[entry,entry,{...entry,index:3}]})).toBe(2)
  const changed={...entry,amount:String(BigInt(entry.amount)+1n)}
  expect(()=>store.commit(bsc,block,{entries:[changed],checkpoint:next})).toThrow()
  const other={...bsc,address:"other",target:"other"}
  expect(store.load(other)).toBeNull()
  expect(()=>store.commit(other,null,page)).toThrow()
  expect(store.load(other)).toBeNull()
  expect(store.load(bsc)).toEqual(block)
  expect(store.commit(other,null,{...page,entries:[{...entry,tx:word(998)}],checkpoint:next})).toBe(1)
  expect(store.load(other)).toEqual(next)
  expect(store.summary().map(row=>row.processed).sort()).toEqual([1,2])
})

test("跨链同名目标和相同事件键独立计数，单链恢复不清除另一链的失败",()=>{
  const store=open()
  const other={...sol,target:bsc.target}
  const entries=[{tx:"synthetic",index:0,amount:"10",observedAt:time,payer:null}]
  store.problem(bsc,"identity")
  store.problem(other,"unavailable")
  expect(store.commit(bsc,null,{entries,checkpoint:block})).toBe(1)
  expect(store.summary()).toMatchObject([
    {network:"bsc",processed:1,error:null,failures:0},
    {network:"solana",processed:0,error:"unavailable",failures:1}
  ])
  const checkpoint={slot:102,signature:sig(1)}
  expect(store.commit(other,null,{entries,checkpoint})).toBe(1)
  const resumed=reopen()
  expect(resumed.load(bsc)).toEqual(block)
  expect(resumed.load(other)).toEqual(checkpoint)
})

test("旧断点在写事务内校验，拒绝过期页面、回退和同一已终局块改哈希",()=>{
  const writer=open()
  const stale=open()
  const previous=stale.load(bsc)
  expect(writer.commit(bsc,null,{entries:[],checkpoint:null})).toBe(0)
  expect(()=>writer.commit(bsc,null,{entries:[],checkpoint:{...block,height:99}})).toThrow()
  expect(writer.commit(bsc,null,{entries:[],checkpoint:block})).toBe(0)
  expect(()=>stale.commit(bsc,previous,{entries:[],checkpoint:next})).toThrow()
  expect(()=>stale.commit(bsc,{...block,hash:word(9)},{entries:[],checkpoint:next})).toThrow()
  for(const checkpoint of [null,{...block,hash:word(9)},{...block,index:1},{slot:101,signature:sig(1)}])
    expect(()=>writer.commit(bsc,block,{entries:[],checkpoint})).toThrow()
  expect(stale.load(bsc)).toEqual(block)
  expect(stale.commit(bsc,{hash:block.hash,height:100},{entries:[],checkpoint:next})).toBe(0)
  expect(()=>writer.commit(bsc,next,{entries:[],checkpoint:block})).toThrow()
  expect(writer.load(bsc)).toEqual(next)
})

test("BSC 页内序号参与旧断点核对，只允许同块前进或整块完成",()=>{
  const store=open()
  const partial={...block,index:0}
  store.commit(bsc,null,{entries:[],checkpoint:partial})
  const resumed=reopen()
  expect(resumed.load(bsc)).toEqual(partial)
  expect(()=>resumed.commit(bsc,block,{entries:[],checkpoint:next})).toThrow()
  const later={...block,index:5}
  resumed.commit(bsc,partial,{entries:[],checkpoint:later})
  expect(()=>resumed.commit(bsc,later,{entries:[],checkpoint:partial})).toThrow()
  resumed.commit(bsc,later,{entries:[],checkpoint:block})
  expect(resumed.load(bsc)).toEqual(block)
})

test("重放金额、时间、付款人、源账户或类型改变均拒绝，整页及已有错误状态回滚",async()=>{
  const store=open()
  const page=await solanaPage({...options,rpc:solFixture(solRow,time).rpc,target:sol.target,fromSlot:100})
  const entry=page.entries[0]
  const checkpoint={slot:103,signature:sig(2)}
  store.commit(sol,null,page)
  store.problem(sol,"evidence")
  const saved=store.summary()
  for(const change of [{amount:"1"},{observedAt:time},{payer:"another"},{source:"changed"},{type:"Transfer"}]){
    const entries=[{...entry,tx:sig(2)},{...entry,...change}]
    expect(()=>store.commit(sol,page.checkpoint,{entries,checkpoint})).toThrow()
    expect(store.summary()).toEqual(saved)
    expect(store.load(sol)).toEqual(page.checkpoint)
  }
  expect(store.commit(sol,page.checkpoint,{entries:[{...entry,tx:sig(2)}],checkpoint})).toBe(1)
  expect(store.summary()[0]).toMatchObject({processed:2,failures:0,error:null})
})

test("SPL 异常按目标与交易重放，忽略页内位置，原因冲突时回滚此前的新事件和异常",async()=>{
  const fixture=solFixture(solRow,time)
  fixture.data.tx.meta.postTokenBalances[0].uiTokenAmount.amount="41"
  const page=await solanaPage({...options,rpc:fixture.rpc,target:sol.target,fromSlot:100})
  const issue=page.issues[0]
  const store=open()
  expect(store.commit(sol,null,page)).toBe(0)
  const resumed=reopen()
  expect(resumed.commit(sol,page.checkpoint,{...page,issues:[{...issue,before:1}]})).toBe(0)
  expect(resumed.summary()[0]).toMatchObject({processed:0,issues:1})
  const good=await solanaPage({...options,rpc:solFixture(solRow,time).rpc,target:sol.target,fromSlot:100})
  const mixed={entries:[{...good.entries[0],tx:sig(2)}],checkpoint:{slot:103,signature:sig(3)},
    issues:[{...issue,tx:sig(3)},{...issue,reason:"SPL 账户证据不完整"}]}
  expect(()=>resumed.commit(sol,page.checkpoint,mixed)).toThrow()
  expect(()=>resumed.commit(sol,page.checkpoint,good)).toThrow()
  expect(resumed.summary()[0]).toMatchObject({processed:0,issues:1})
  expect(resumed.load(sol)).toEqual(page.checkpoint)
  expect(resumed.commit(sol,page.checkpoint,{...mixed,issues:mixed.issues.slice(0,1)})).toBe(1)
  expect(resumed.summary()[0]).toMatchObject({processed:1,issues:2})
})

test("终局冲突不写入，节点故障仅持久化枚举，关闭重开后成功空页清除连续失败",async()=>{
  const store=open()
  const checkpoint={slot:101,signature:sig(3)}
  store.commit(sol,null,{entries:[],checkpoint})
  const before=store.summary()
  const fixture=solFixture(solRow,time)
  fixture.data.lines.push({...fixture.data.lines[0],...checkpoint})
  fixture.data.tx.meta.err={InstructionError:1}
  const page=await solanaPage({...options,rpc:fixture.rpc,target:sol.target,fromSlot:100,checkpoint})
  expect(page.conflict).toBe(true)
  expect(()=>store.commit(sol,checkpoint,page)).toThrow()
  expect(store.summary()).toEqual(before)
  const detail="private-node-response"
  expect(()=>store.problem(sol,detail)).toThrow()
  expect(()=>store.problem(sol,{message:detail})).toThrow()
  for(const category of ["identity","evidence","unavailable"])store.problem(sol,category)
  const resumed=reopen()
  expect(resumed.summary()[0]).toMatchObject({error:"unavailable",failures:3,processed:0,issues:0})
  expect(readFileSync(file).includes(detail)).toBe(false)
  expect(resumed.load(sol)).toEqual(checkpoint)
  expect(resumed.commit(sol,checkpoint,{entries:[],checkpoint:{slot:101,signature:sig(2)}})).toBe(0)
  expect(resumed.summary()[0]).toMatchObject({failures:0,error:null})
})

test("SQLite 在最后保存断点时中止，事件、异常和失败计数一起回滚，重启重试只记一次",async()=>{
  const store=open()
  const page=await solanaPage({...options,rpc:solFixture(solRow,time).rpc,target:sol.target,fromSlot:100})
  page.issues.push({tx:sig(2),reason:"SPL 资产或数量不符",before:0})
  store.problem(sol,"unavailable")
  const saved=store.summary()
  const db=new Database(file)
  try{
    db.exec(`CREATE TRIGGER interrupt BEFORE UPDATE OF checkpoint ON watch_targets
      BEGIN SELECT RAISE(ABORT,'checkpoint interrupted'); END`)
    expect(()=>store.commit(sol,null,page)).toThrow("checkpoint interrupted")
    db.exec("DROP TRIGGER interrupt")
  }finally{db.close()}
  const resumed=reopen()
  expect(resumed.summary()).toEqual(saved)
  expect(resumed.load(sol)).toBeNull()
  expect(resumed.commit(sol,null,page)).toBe(1)
  expect(resumed.commit(sol,page.checkpoint,page)).toBe(0)
  expect(resumed.summary()[0]).toMatchObject({processed:1,issues:1,failures:0,error:null})
})

test("按地址和起点查找既有目标不创建、混用或猜选断点",()=>{
  const store=open()
  expect(store.registered(sol)).toBeNull()
  expect(store.summary()).toEqual([])
  store.load(sol)
  expect(store.registered({...sol,start:101})).toBeNull()
  expect(store.registered({...sol,address:"other"})).toBeNull()
  expect(store.registered(sol)).toEqual(sol)
  store.load({...sol,target:"ambiguous"})
  expect(store.registered(sol)).toBeNull()
})
test("Solana 旧断点补充终局状态，重启后同一签名禁止状态反转或丢失",()=>{
  const store=open()
  const legacy={slot:102,signature:sig(1)}
  const known={...legacy,failed:true}
  store.commit(sol,null,{entries:[],checkpoint:legacy})
  store.commit(sol,legacy,{entries:[],checkpoint:known})
  const resumed=reopen()
  expect(resumed.load(sol)).toEqual(known)
  for(const failed of [false,undefined,0,"true",null]){
    expect(()=>resumed.commit(sol,known,{entries:[],checkpoint:{...legacy,failed}})).toThrow()
    expect(resumed.load(sol)).toEqual(known)
  }
})
