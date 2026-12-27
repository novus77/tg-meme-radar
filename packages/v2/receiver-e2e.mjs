import assert from "node:assert/strict"
import {mkdtempSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {base58} from "@scure/base"
import {testPayer} from "./payer-fixture.js"
import {createHandler} from "./server.js"
import {openDb,seed} from "./db.js"
import {solana} from "./collection-assets.js"
import {word} from "./collection-fixtures.js"

const {chromium}=await import(Bun.env.PLAYWRIGHT_CORE)
const folder=mkdtempSync(tmpdir()+"/radar-verify-")
const origin="http://127.0.0.1:4319"
const db=openDb()
seed(db)
const bsc=testPayer("bsc")
const sol=testPayer("solana")
const methods=[]
const calls=[]
const writes=[]
const errors=[]
const config={origin,demo:true,receivers:{file:folder+"/settings.sqlite",read:network=>async(method,params)=>{
  calls.push(method)
  if(network==="bsc"){
    if(method==="eth_getCode")return "0x"
    if(method==="eth_chainId")return "0x38"
    if(method==="eth_call")return word(18)
  }
  if(method==="getGenesisHash")return solana.genesis
  if(method==="getAccountInfo"){
    const mint=params[0]===solana.mint
    return {value:{owner:solana.program,executable:false,data:{program:"spl-token",parsed:{
      type:mint?"mint":"account",info:mint?{isInitialized:true,decimals:6}:
        {owner:sol.address,mint:solana.mint,state:"initialized",isNative:false,tokenAmount:{decimals:6}}}}}}
  }
  throw Error("unknown method")
}}}
const handler=createHandler(db,config)
const browser=await chromium.launch({executablePath:Bun.env.TEST_CHROME,args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]})
try{
  const page=await browser.newPage({viewport:{width:1450,height:930},locale:"zh-CN",serviceWorkers:"block"})
  page.setDefaultTimeout(5000)
  page.on("pageerror",err=>errors.push(err.message))
  await page.route("**/*",async route=>{
    const request=route.request()
    const url=new URL(request.url())
    if(url.origin!==origin){errors.push("remote request");return route.abort()}
    if(request.method()!=="GET"){
      if(!/^\/api\/v2\/(auth\/demo|admin\/receivers\/(save|check|clear|challenge|verify))$/.test(url.pathname)){
        errors.push("unexpected write");return route.abort()
      }
      writes.push(url.pathname.split("/").at(-1))
    }
    const headers=await request.allHeaders()
    const response=await handler(new Request(url,{headers,method:request.method(),body:request.postData()??undefined}))
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  })
  let wrongAccount=true
  await page.exposeFunction("fixtureSign",(network,method,data)=>{
    methods.push(method)
    if(network==="bsc"&&method==="personal_sign"){
      assert.equal(data[1],bsc.address)
      return bsc.sign(Buffer.from(data[0].slice(2),"hex").toString("utf8"))
    }
    if(network==="solana"&&method==="signMessage")return [...base58.decode(sol.sign(data))]
    if(method==="eth_requestAccounts")return [wrongAccount?sol.address:bsc.address]
    if(method==="eth_chainId")return "0x38"
    errors.push("unexpected wallet method")
    throw Error("unapproved")
  })
  await page.addInitScript(({address})=>{
    window.ethereum={request:({method,params})=>window.fixtureSign("bsc",method,params)}
    window.phantom={solana:{
      connect:async()=>({publicKey:{toString:()=>address}}),
      signMessage:async bytes=>({signature:Uint8Array.from(await window.fixtureSign("solana","signMessage",new TextDecoder().decode(bytes)))})
    }}
  },{address:sol.address})
  const button=(scope,name)=>scope.getByRole("button",{name,exact:true})
  const shot=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
    if(Bun.env.OUT)await page.screenshot({path:Bun.env.OUT+"/"+name+".png",fullPage:true})
    console.log(name)
  }
  await page.goto(origin+"/admin#receivers")
  await button(page,"以管理员 ops 登录").click()
  await page.getByRole("heading",{name:"收款地址",exact:true}).waitFor()
  const chain=network=>page.locator('[data-receiver="'+network+'"]')
  const a=chain("bsc")
  const z=chain("solana")
  await a.getByRole("textbox").waitFor()
  await shot("01-配置入口")
  await a.getByRole("textbox").fill("0x"+"a".repeat(64))
  assert.equal(await button(a,"保存地址").isEnabled(),false)
  for(const [box,wallet] of [[a,bsc],[z,sol]]){
    await box.getByRole("textbox").fill(wallet.address)
    await button(box,"保存地址").click()
    await button(box,"更换地址").waitFor()
    assert.equal(calls.length,0)
  }
  await page.reload()
  await button(a,"更换地址").waitFor()
  assert.ok((await a.innerText()).includes(bsc.address))
  assert.ok((await z.innerText()).includes(sol.address))
  assert.deepEqual(methods,[])
  for(const box of [a,z]){
    await button(box,"只读核验").click()
    await box.getByText("只读通过",{exact:true}).waitFor()
  }
  assert.equal(calls.length,6)
  const dialog=page.getByRole("dialog")
  await button(a,"验证控制权").click()
  const text=dialog.locator("pre")
  await text.waitFor()
  assert.deepEqual(methods,[])
  await shot("02-签名核对")
  await button(dialog,"连接钱包并签名").click()
  await dialog.getByText(/钱包账号与保存的公开地址不同/).waitFor()
  assert.deepEqual(methods,["eth_requestAccounts"])
  assert.equal(writes.includes("verify"),false)
  wrongAccount=false
  await button(dialog,"连接钱包并签名").click()
  await a.getByText("控制权已验证",{exact:true}).waitFor()
  await button(z,"验证控制权").click()
  await button(dialog,"连接钱包并签名").click()
  await z.getByText("控制权已验证",{exact:true}).waitFor()
  assert.ok(methods.includes("signMessage")&&methods.includes("personal_sign"))
  await shot("03-双链通过-测试密钥")
  await button(page,"深色").click()
  await page.setViewportSize({width:390,height:844})
  await shot("04-手机深色")
  await page.evaluate(()=>{delete window.ethereum})
  await button(a,"重新验签").click()
  await dialog.getByText(/未检测到兼容的钱包/).waitFor()
  assert.equal(await button(dialog,"连接钱包并签名").count(),0)
  await dialog.locator("textarea").fill(bsc.sign(await text.textContent()))
  await button(dialog,"提交签名").click()
  await dialog.waitFor({state:"hidden"})
  await button(z,"更换地址").click()
  await z.getByRole("textbox").fill(testPayer("solana").address)
  assert.equal(await button(z,"重新验签").isEnabled(),false)
  await button(z,"保存地址").click()
  await button(dialog,"取消").click()
  await button(z,"取消").click()
  await button(a,"移除").click()
  await button(dialog,"确认移除").click()
  await a.getByRole("textbox").waitFor()
  assert.equal(await z.getByText("控制权已验证",{exact:true}).count(),1)
  assert.equal(db.query("SELECT count(*) n FROM orders").get().n,0)
  assert.equal(writes.filter(x=>x==="verify").length,3)
  assert.deepEqual(errors,[])
  console.log("PASS isolated browser",JSON.stringify({methods,calls,writes,errors}))
}finally{
  await browser.close()
  db.close()
  rmSync(folder,{recursive:true,force:true})
}
