import {beforeEach,afterEach,test,expect} from "bun:test"
import {openDb,seed} from "./db.js"
import {orders} from "./orders.js"
import {fixedCheckout,configureWallet,wallets,fixedInstructions} from "./fixed-wallet.js"

let db,ctx
beforeEach(()=>{
  db=openDb()
  seed(db)
  ctx={db,now:Date.now()-10000,user:db.query("SELECT * FROM users WHERE id='ops'").get(),config:{demo:true,checkout:fixedCheckout()}}
})
afterEach(()=>db.close())
const setup=(address="DEMO-BSC-A",enabled=true,network="bsc")=>configureWallet(ctx,{network,address,enabled})
const customer=()=>({...ctx,user:db.query("SELECT * FROM users WHERE id='u2'").get()})
const buy=(network="bsc",key="one")=>orders({...customer(),path:"/orders",method:"POST",
  body:{plan:"plus",channel:"transfer",network},req:new Request("http://localhost",{headers:{"Idempotency-Key":key}})})
const account=()=>orders({...customer(),path:"/membership",method:"GET"})
const instructions=row=>fixedInstructions({...customer(),method:"GET"},row.id)

test("模拟配置默认关闭，严格隔离网络、资产和敏感值",()=>{
  expect(account().networks).toEqual([])
  expect(()=>buy()).toThrow()
  for(const address of ["DEMO-SOLANA-A","DEMO-BSC-C","0x"+"a".repeat(40),"z".repeat(64),"","DEMO-BSC-A "])
    expect(()=>setup(address)).toThrow()
  expect(wallets(ctx)[0].version).toBe(0)
  setup()
  expect(account().networks).toEqual(["bsc"])
  expect(()=>buy("solana")).toThrow()
  expect(buy().display).toBe("9.9 USDT")
  ctx.config.demo=false
  expect(()=>setup("DEMO-BSC-B")).toThrow()
  expect(()=>buy("bsc","other")).toThrow()
})
test("按版本冻结旧单，禁用后仅阻止新单，重复点击不变更目标",()=>{
  setup()
  const a=buy()
  const old=JSON.parse(db.query("SELECT quote FROM orders WHERE id=?").get(a.id).quote)
  expect(old.merchant).toBe("fixed")
  expect(a.fixed).toBe(true)
  expect(JSON.stringify(a)).not.toContain(old.receiver)
  setup("DEMO-BSC-B")
  expect(instructions(a).address).toBe("DEMO-BSC-A")
  expect(instructions(buy("bsc","new")).address).toBe("DEMO-BSC-B")
  expect(buy().id).toBe(a.id)
  setup("DEMO-BSC-B",false)
  expect(account().networks).toEqual([])
  expect(()=>buy("bsc","disabled")).toThrow()
  expect(instructions(a).address).toBe("DEMO-BSC-A")
  setup("DEMO-BSC-B")
  expect(wallets(ctx)[0]).toMatchObject({version:4,addressVersion:2})
  expect(()=>setup("DEMO-BSC-A")).toThrow()
  ctx.now=a.deadline
  expect(instructions(a)).toMatchObject({address:null,status:"expired"})
})
