import {afterEach,beforeEach,expect,test} from "bun:test"
import {existsSync,mkdtempSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {Database} from "bun:sqlite"
import {startObservation} from "./watch.js"
import {solana,replayDestination} from "./collection-assets.js"
import {bscFixture,solFixture,word} from "./collection-fixtures.js"
import {testPayer} from "./payer-fixture.js"

const now=1700000000000
const b={network:"bsc",id:"watch",amount:"9900000000000000000"}
const s={network:"solana",id:"watch-sol",amount:"19900000"}
const bsc={network:"bsc",address:replayDestination("bsc",b.id),start:100,provider:"publicnode"}
const sol={network:"solana",address:testPayer("solana").address,start:100,provider:"official"}
let dir,file
const tasks=[]
beforeEach(()=>{
  dir=mkdtempSync(tmpdir()+"/meme-watch-")
  file=dir+"/only.sqlite"
})
afterEach(async()=>{
  for(const task of tasks.splice(0))await task.stop()
  rmSync(dir,{recursive:true,force:true})
})

function run(targets,read,notify){
  const task=startObservation({file,targets,read,notify})
  tasks.push(task)
  return task
}

function fixture(){
  const a=bscFixture(b,now)
  const z=solFixture(s,now)
  const state={offline:false,frozen:false}
  const read={
    async bsc(method,params){
      if(state.offline)throw Error("confidential")
      return method==="eth_getCode"?"0x":a.rpc(method,params)
    },
    async solana(method,params){
      if(method==="getSignaturesForAddress"){
        expect(params[0]).toBe(z.data.ix.parsed.info.destination)
        return z.data.lines
      }
      if(method!=="getAccountInfo")return z.rpc(method,params)
      const mint=params[0]===solana.mint
      if(!mint){
        z.data.ix.parsed.info.destination=params[0]
        z.data.tx.transaction.message.accountKeys[1].pubkey=params[0]
      }
      return {value:{executable:false,owner:solana.program,data:{program:"spl-token",
        parsed:{type:mint?"mint":"account",info:mint?{decimals:6,isInitialized:true}:
          {owner:sol.address,mint:solana.mint,state:state.frozen?"frozen":"initialized",
            tokenAmount:{decimals:6,amount:"0"},isNative:false}}}}}
    }
  }
  return {read,state,a}
}

test("非法配置、额外字段、重复网络、空地址不能建库或发请求",()=>{
  let calls=0
  for(const targets of [null,[],[bsc,bsc],[{...bsc,address:null}],[{...sol,address:"DEMO-SOLANA-A"}],
    [{...bsc,provider:"other"}],[{...bsc,extra:true}],[{...sol,start:-1}],[{...sol,start:1.2}]]){
    expect(()=>run(targets,{bsc:()=>calls++,solana:()=>calls++})).toThrow()
  }
  expect(existsSync(file)).toBe(false)
  expect(calls).toBe(0)
})

test("按目标分链落盘，重启不重记，账户冻结与离线分别降级，不写任何业务表",async()=>{
  const {read,state,a}=fixture()
  const result=[]
  const first=run([bsc,sol],read,row=>result.push(row))
  const batch=await first.tick()
  expect(batch.bsc.added).toBe(1)
  expect(batch.solana.added).toBe(1)
  expect(first.summary().map(row=>row.processed)).toEqual([1,1])
  await first.stop()
  const other=run([sol,bsc],read,row=>result.push(row))
  expect((await other.tick()).bsc.added).toBe(0)
  state.offline=true
  state.frozen=true
  const errors=await other.tick()
  expect(errors.bsc.error).toBe("unavailable")
  expect(errors.solana.error).toBe("identity")
  state.offline=false
  state.frozen=false
  a.data.block.hash=word(42)
  expect((await other.tick()).bsc.error).toBe("evidence")
  a.data.block.hash=word(200)
  await other.tick()
  expect(other.summary().map(row=>[row.processed,row.error])).toEqual([[1,null],[1,null]])
  expect(result.length).toBe(10)
  for(const value of [bsc.address,sol.address,"confidential",word(999)])expect(JSON.stringify(result)).not.toContain(value)
  await other.stop()
  const db=new Database(file,{readonly:true})
  expect(db.query("SELECT name FROM sqlite_master WHERE type='table'").all().every(row=>row.name.startsWith("watch_"))).toBe(true)
  expect(db.query("SELECT COUNT(*) n FROM watch_entries").get().n).toBe(2)
  db.close()
})

test.each([["offline",bsc,"unavailable"],["frozen",sol,"identity"]])(
  "重启首轮核验失败立即落盘，再次重启累计失败，恢复后不重记 %s",async(flag,target,error)=>{
    const data=fixture()
    const first=run([target],data.read)
    expect((await first.tick())[target.network].added).toBe(1)
    await first.stop()

    data.state[flag]=true
    const second=run([target],data.read)
    expect((await second.tick())[target.network]).toMatchObject({error,retry:1,added:0})
    expect(second.summary()).toMatchObject([{network:target.network,error,failures:1,processed:1}])
    await second.stop()

    const resumed=run([target],data.read)
    expect(resumed.summary()).toMatchObject([{error,failures:1,processed:1}])
    expect((await resumed.tick())[target.network]).toMatchObject({error,retry:2,added:0})
    expect(resumed.summary()).toMatchObject([{error,failures:2,processed:1}])
    data.state[flag]=false
    expect((await resumed.tick())[target.network]).toMatchObject({retry:0,added:0})
    expect(resumed.summary()).toMatchObject([{error:null,failures:0,processed:1}])
  })

test("首轮核验失败不登记新目标，也不改写其他地址或起点的记录",async()=>{
  const data=fixture()
  const first=run([bsc],data.read)
  expect((await first.tick()).bsc.added).toBe(1)
  const saved=first.summary()
  await first.stop()

  data.state.offline=true
  data.state.frozen=true
  for(const target of [{...bsc,address:replayDestination("bsc","other")},{...bsc,start:101}]){
    const task=run([target,sol],data.read)
    const result=await task.tick()
    expect(result.bsc.error).toBe("unavailable")
    expect(result.solana.error).toBe("identity")
    expect(task.summary()).toEqual(saved)
    await task.stop()
  }
})

test("后台持续调度可从网络故障恢复，重叠 tick 不二次请求，stop 后不再扫描",async()=>{
  const {read}=fixture()
  const gate=Promise.withResolvers()
  const recovery=Promise.withResolvers()
  let calls=0
  const job=run([bsc],{async bsc(method,params){
    if(++calls===1){await gate.promise;throw Error("offline")}
    return read.bsc(method,params)
  }},row=>{if(row.added===1)recovery.resolve()})
  job.start(15)
  job.start(15)
  expect((await job.tick()).bsc.busy).toBe(true)
  gate.resolve()
  await recovery.promise
  expect(job.summary()[0]).toMatchObject({failures:0,error:null,processed:1})
  await job.stop()
  const final=calls
  await Bun.sleep(55)
  expect(calls).toBe(final)
  await expect(job.tick()).rejects.toThrow()
})
