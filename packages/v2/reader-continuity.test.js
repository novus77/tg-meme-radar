import {expect,test} from "bun:test"
import {bscFixture,solFixture,word} from "./collection-fixtures.js"

const time=1700000000000
const bsc={network:"bsc",id:"continuity",amount:"9900000000000000000"}
const sol={network:"solana",id:"continuity",amount:"9900000"}

test("BSC 无新块时终局头与同高度查询冲突也必须暂停，恢复后不重记",async()=>{
  const fixture=bscFixture(bsc,time)
  const first=await fixture.read()
  expect(first.entries).toHaveLength(1)
  fixture.data.head.hash=word(201)
  await expect(fixture.read(first.checkpoint)).rejects.toMatchObject({status:409})
  fixture.data.head.hash=word(200)
  expect(await fixture.read(first.checkpoint)).toEqual({entries:[],checkpoint:first.checkpoint})
})

test.each([
  ["缺地址",log=>delete log.address],
  ["缺主题",log=>delete log.topics],
  ["主题为空",log=>log.topics=[]],
  ["目标缺失",log=>log.topics.pop()],
  ["目标截断",log=>log.topics[2]="0x01"]
])("BSC 过滤页%s不能按空页推进，补齐后能读回原事件",async(_,change)=>{
  const fixture=bscFixture(bsc,time)
  const broken=structuredClone(fixture.data.log)
  change(broken)
  fixture.data.logs=[broken]
  await expect(fixture.read()).rejects.toMatchObject({status:409})
  fixture.data.logs=[fixture.data.log]
  const page=await fixture.read()
  expect(page.entries).toHaveLength(1)
  expect((await fixture.read(page.checkpoint)).entries).toEqual([])
})

test("BSC 回执中其他合约的无主题日志不干扰目标转账",async()=>{
  const fixture=bscFixture(bsc,time)
  fixture.data.receipt.logs.unshift({...fixture.data.log,address:"0x"+"f".repeat(40),logIndex:"0x1",topics:[]})
  expect((await fixture.read()).entries).toHaveLength(1)
})

test("Solana 已成功的断点签名改报失败时阻断整页，恢复后不重记",async()=>{
  const fixture=solFixture(sol,time)
  const first=await fixture.read()
  expect(first.entries).toHaveLength(1)
  const saved=JSON.parse(JSON.stringify(first.checkpoint))
  fixture.data.lines[0].err={InstructionError:[0,"InvalidArgument"]}
  fixture.data.tx.meta.err=fixture.data.lines[0].err
  await expect(fixture.read(saved)).rejects.toMatchObject({status:409})
  fixture.data.lines[0].err=null
  fixture.data.tx.meta.err=null
  expect((await fixture.read(saved)).entries).toEqual([])
})

test("Solana 失败交易正常推进，重启后同签名改报成功不可跳过",async()=>{
  const fixture=solFixture(sol,time)
  fixture.data.lines[0].err="AccountInUse"
  fixture.data.tx.meta.err="AccountInUse"
  const page=await fixture.read()
  expect(page.entries).toEqual([])
  const saved=JSON.parse(JSON.stringify(page.checkpoint))
  expect((await fixture.read(saved)).checkpoint).toEqual(saved)
  fixture.data.lines[0].err=null
  fixture.data.tx.meta.err=null
  await expect(fixture.read(saved)).rejects.toMatchObject({status:409})
})

test.each([false,true,0,"",[],{}].map(value=>[JSON.stringify(value),value]))(
  "Solana 签名 err=%s 不是有效的失败记录，恢复后不能漏读",async(_,value)=>{
    const fixture=solFixture(sol,time)
    fixture.data.lines[0].err=value
    await expect(fixture.read()).rejects.toMatchObject({status:409})
    fixture.data.lines[0].err=null
    const page=await fixture.read()
    expect(page.entries).toHaveLength(1)
    expect((await fixture.read(page.checkpoint)).entries).toEqual([])
  })

test("Solana 旧断点可在空轮补齐成功状态，之后能拦截状态变化",async()=>{
  const fixture=solFixture(sol,time)
  const line=fixture.data.lines[0]
  const legacy={slot:line.slot,signature:line.signature}
  const page=await fixture.read(legacy)
  expect(page.entries).toEqual([])
  expect(page.checkpoint).toEqual({...legacy,failed:false})
  line.err="AccountInUse"
  await expect(fixture.read(page.checkpoint)).rejects.toMatchObject({status:409})
})

test("Solana 旧断点报失败时核对交易详情，确认失败才能续读",async()=>{
  const fixture=solFixture(sol,time)
  const line=fixture.data.lines[0]
  const legacy={slot:line.slot,signature:line.signature}
  line.err={InstructionError:[0,"InvalidArgument"]}
  await expect(fixture.read(legacy)).rejects.toMatchObject({status:409})
  fixture.data.tx.meta.err=line.err
  const page=await fixture.read(legacy)
  expect(page.entries).toEqual([])
  expect(page.checkpoint).toEqual({...legacy,failed:true})
})
