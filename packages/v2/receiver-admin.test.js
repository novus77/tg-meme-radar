import {afterEach,beforeEach,test,expect} from "bun:test"
import {mkdtempSync,rmSync,statSync,readFileSync} from "node:fs"
import {base58} from "@scure/base"
import {tmpdir} from "node:os"
import {issue} from "./auth.js"
import {openDb,seed} from "./db.js"
import {createHandler} from "./server.js"
import {testPayer} from "./payer-fixture.js"
import {solana} from "./collection-assets.js"
import {word} from "./collection-fixtures.js"

const origin="http://127.0.0.1:4319"
const b=testPayer("bsc")
const s=testPayer("solana")
const bsc={network:"bsc",address:b.address,version:0}
const sol={network:"solana",address:s.address,version:0}
const check={network:"bsc",provider:"publicnode",version:1}
let folder,db,settings,api
const external=[]
beforeEach(()=>{
  folder=mkdtempSync(tmpdir()+"/radar-owner-")
  db=openDb()
  seed(db)
  db.run("INSERT INTO users(id,name,role) VALUES('fin','财务','admin'),('rev','审核','admin')")
  db.run("INSERT INTO admin_roles VALUES ('fin','billing'),('rev','review')")
  external.length=0
  settings={origin,demo:true,receivers:{file:folder+"/local.sqlite",read:(network,provider)=>async(method,params)=>{
    external.push({network,provider,method,params})
    if(method==="eth_chainId")return "0x38"
    if(method==="eth_getCode")return "0x"
    if(method==="eth_call")return word(18)
    if(method==="getGenesisHash")return solana.genesis
    if(method==="getAccountInfo"){
      const mint=params[0]===solana.mint
      return {value:{owner:solana.program,executable:false,data:{program:"spl-token",parsed:{
        type:mint?"mint":"account",info:mint?{isInitialized:true,decimals:6}:
          {owner:s.address,mint:solana.mint,state:"initialized",isNative:false,tokenAmount:{decimals:6}}}}}}
    }
    throw Error("unexpected method")
  }}}
  api=createHandler(db,settings)
})
afterEach(()=>{db.close();rmSync(folder,{recursive:true,force:true})})

function client(name="ops",age=0,profile=""){
  const row=db.query("SELECT * FROM users WHERE id=?").get(name)
  const login=issue({db,now:Date.now()-age,config:settings},row,row.role==="user"?"web":"admin")
  const auth=login.headers.get("set-cookie").split(";")[0]
  const send=async(path="",body,overrides={})=>{
    const headers={"X-Radar":"v2","content-type":"application/json",origin,"Idempotency-Key":"same-key",
      cookie:auth+"; "+profile,...(row.role==="admin"?{"X-Radar-Admin":"1"}:{}),...overrides}
    const response=await api(new Request(origin+"/api/v2/admin/receivers"+path,
      {method:body?"POST":"GET",headers,body:JSON.stringify(body)}))
    const updated=response.headers.get("set-cookie")
    if(updated)profile=updated.split(";")[0]
    return {status:response.status,body:await response.json(),profile,updated}
  }
  return send
}

async function setup(input=bsc){
  const owner=client()
  expect((await owner()).status).toBe(200)
  expect((await owner("/save",input)).status).toBe(200)
  return owner
}

test("未开启时不可用，普通用户、财务、审核和跨源请求不能接触地址",async()=>{
  for(const role of ["u2","fin","rev"]){
    expect((await client(role)()).status).toBe(403)
    expect((await client(role)("/save",bsc)).status).toBe(403)
  }
  expect((await client()("/save",bsc,{origin:"https://example.invalid"})).status).toBe(403)
  const owner=client()
  const first=await owner()
  expect(first.status).toBe(200)
  expect(first.updated).toContain("HttpOnly")
  expect(first.updated).toContain("SameSite=Strict")
  expect((await client("ops",301000,first.profile)("/save",bsc)).status).toBe(403)
  expect((await owner("/save",bsc,{origin:""})).status).toBe(403)
  settings={demo:true,origin}
  api=createHandler(db,settings)
  expect((await owner()).status).toBe(401)
  expect((await client()()).status).toBe(404)
  expect(external).toHaveLength(0)
})

test("保存只写独立本机库，重开可见，其他浏览器不共享，不能写入订单和幂等缓存",async()=>{
  const owner=await setup()
  expect((await owner("/save",sol)).status).toBe(200)
  expect(statSync(settings.receivers.file).mode&0o777).toBe(0o600)
  api=createHandler(db,settings)
  const result=(await owner()).body
  expect(result.live).toBe(false)
  expect(result.items.map(w=>w.address)).toEqual([b.address,s.address])
  expect((await client()()).body.items.map(w=>w.address)).toEqual([null,null])
  expect(external).toHaveLength(0)
  for(const table of ["receipts","orders","payments","fixed_wallets","entitlements"])
    expect(db.query("SELECT count(*) n FROM "+table).get().n).toBe(0)
  expect(JSON.stringify(db.query("SELECT * FROM audit").all())).not.toContain(b.address)
})
test("错误链、畸形地址、私密格式、额外字段和未登记的节点一律在联网前拒绝",async()=>{
  const owner=client()
  await owner()
  for(const invalid of [{...bsc,network:"eth"},{...sol,address:b.address},{...bsc,address:"0x"+"a".repeat(64)},
    {...bsc,address:"0x"+"0".repeat(40)},{...sol,address:"wrong words ".repeat(8)},
    {...bsc,enabled:true},{...bsc,version:"0"}])
    expect((await owner("/save",invalid)).status).toBe(422)
  expect((await owner("/save",bsc)).status).toBe(200)
  expect((await owner("/check",{...check,provider:"http://localhost"})).status).toBe(422)
  expect(external).toHaveLength(0)
})
test("分别核对主网、精度和 Solana 关联账户，核验不代表控制权",async()=>{
  const owner=await setup()
  await owner("/save",sol)
  expect((await owner("/check",check)).status).toBe(200)
  expect((await owner("/check",{network:"solana",provider:"official",version:1})).status).toBe(200)
  const rows=(await owner()).body.items
  expect(rows[0]).toMatchObject({status:"ok",target:b.address,verified:null})
  expect(rows[1]).toMatchObject({status:"ok",address:s.address,verified:null})
  expect(rows[1].target).not.toBe(s.address)
  expect(rows[1].target).toBe(external.at(-1).params[0])
  expect(external.map(r=>r.method).sort()).toEqual(["eth_call","eth_chainId","eth_getCode","getAccountInfo","getAccountInfo","getGenesisHash"])
})
test("重查遇到断网、异常精度或账户冻结，替换过时的成功结论，不透出 RPC 原文",async()=>{
  const owner=await setup()
  await owner("/check",check)
  const read=settings.receivers.read
  for(const [method,value,status] of [["eth_call",word(6),"invalid"],["eth_getCode","0x1234","invalid"],["eth_chainId",null,"offline"]]){
    settings.receivers.read=(n,p)=>async(m,args)=>{
      if(m!==method)return read(n,p)(m,args)
      if(value===null)throw Error("sensitive details")
      return value
    }
    const result=await owner("/check",check)
    expect(result.body).toMatchObject({status,target:null})
    expect(JSON.stringify(result.body)).not.toContain("sensitive")
  }
})
test.each([["bsc",b,bsc],["solana",s,sol]])("一次性文本签名只能证明对应站点、会话、地址和版本 %s",async(network,wallet,input)=>{
  const owner=await setup(input)
  const key={network,version:1}
  const first=await owner("/challenge",key)
  const proof=first.body
  expect(first.status).toBe(200)
  for(const literal of [origin,wallet.address,network,proof.nonce,"Meme Radar"])expect(proof.message).toContain(literal)
  const verify={...key,nonce:proof.nonce,signature:wallet.sign(proof.message)}
  expect((await client("ops",0,first.profile)("/verify",verify)).status).toBe(409)
  for(const signature of [testPayer(network).sign(proof.message),wallet.sign(proof.message+"X"),"bad"])
    expect((await owner("/verify",{...verify,signature})).status).toBe(422)
  expect((await owner("/verify",verify)).status).toBe(200)
  expect((await owner("/verify",verify)).status).toBe(409)
  expect((await owner()).body.items.find(row=>row.network===network)).toMatchObject({verified:expect.any(Number),status:null})
  expect(readFileSync(settings.receivers.file).includes(Buffer.from(verify.signature))).toBe(false)
  expect(external).toHaveLength(0)
})
test("更换或移除使旧签名、证明与核验结果失效，旧页面不得覆盖新版本",async()=>{
  const owner=await setup()
  const key={network:"bsc",version:1}
  await owner("/check",check)
  const proof=(await owner("/challenge",key)).body
  await owner("/verify",{...key,nonce:proof.nonce,signature:b.sign(proof.message)})
  const stale=(await owner("/challenge",key)).body
  const update=await owner("/save",{...key,address:testPayer("bsc").address})
  expect(update.body).toMatchObject({status:null,verified:null,version:2,target:null})
  expect((await owner("/verify",{...key,nonce:stale.nonce,signature:b.sign(stale.message)})).status).toBe(409)
  expect((await owner("/clear",key)).status).toBe(409)
  expect((await owner("/clear",{...key,version:2})).body).toMatchObject({version:3,address:null})
  expect((await owner("/save",bsc)).status).toBe(409)
})
test("检查期间变更地址或撤销会话，禁止晚到的响应覆盖",async()=>{
  const owner=await setup()
  const read=settings.receivers.read
  for(const change of ["address","session"]){
    const gate=Promise.withResolvers()
    const began=Promise.withResolvers()
    settings.receivers.read=(n,p)=>async(m,args)=>{
      began.resolve()
      await gate.promise
      return read(n,p)(m,args)
    }
    const pending=owner("/check",{...check,version:change==="address"?1:2})
    await began.promise
    if(change==="address")await owner("/save",{...bsc,version:1,address:testPayer("bsc").address})
    else db.run("UPDATE sessions SET revoked_at=1")
    gate.resolve()
    expect((await pending).status).toBe(change==="address"?409:401)
  }
})


test("本机配置登录不覆盖其他后台的会话，普通演示不能使用收款地址功能",async()=>{
  const user=db.query("SELECT * FROM users WHERE id='ops'").get()
  const token=issue({db,now:Date.now(),config:settings},user,"admin").headers.get("set-cookie")
  expect(token).not.toStartWith("radar_admin=")
  const get=()=>api(new Request(origin+"/api/v2/config")).then(r=>r.json())
  expect((await get()).receivers).toBe(true)
  api=createHandler(db,{demo:true,origin})
  expect((await get()).receivers).toBeUndefined()
})
test("重发及到期后的挑战失效，不能注入签名原文",async()=>{
  let time=Date.now()
  settings.receivers.now=()=>time
  const owner=await setup()
  const key={network:"bsc",version:1}
  const request=async()=>{
    const proof=(await owner("/challenge",key)).body
    return {...key,nonce:proof.nonce,signature:b.sign(proof.message)}
  }
  const old=await request()
  const next=await request()
  expect((await owner("/verify",old)).status).toBe(409)
  expect((await owner("/verify",{...next,message:"changed"})).status).toBe(422)
  time+=120001
  expect((await owner("/verify",next)).status).toBe(409)
  expect((await owner()).body.items[0].verified).toBeNull()
})
test("Solana 持有人账户未建立时只报告不可用，不创建账户或冒认控制权",async()=>{
  const owner=await setup(sol)
  const read=settings.receivers.read
  settings.receivers.read=(n,p)=>(m,params)=>m==="getAccountInfo"&&params[0]!==solana.mint?{value:null}:read(n,p)(m,params)
  const result=await owner("/check",{network:"solana",provider:"legacy",version:1})
  expect(result.body).toMatchObject({status:"invalid",target:null,verified:null})
})

test("Solana 浏览器返回的 64 字节签名可直接验证，错误长度不可用",async()=>{
  const owner=await setup(sol)
  const key={network:"solana",version:1}
  const proof=(await owner("/challenge",key)).body
  const bytes=base58.decode(s.sign(proof.message))
  const submit=value=>owner("/verify",{...key,nonce:proof.nonce,signature:"base64:"+Buffer.from(value).toString("base64")})
  expect((await submit(bytes.slice(1))).status).toBe(422)
  expect((await submit(bytes)).status).toBe(200)
})
