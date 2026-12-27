import {expect,test} from "bun:test"
import {openDb,seed} from "./db.js"
import {configureWallet,fixedCheckout} from "./fixed-wallet.js"
import {orders} from "./orders.js"
import {memberCenter,readOrder,validLookup} from "./web/desk.js"

const quota={used:1,limit:3,remaining:2}
const order={
  id:"order-A",plan:"plus",channel:"transfer",fixed:true,network:"bsc",display:"9.9 USDT",
  beneficiary:"A <demo>",assetLabel:"USDT · 模拟",address:"DEMO-BSC-A",
  created:1000,now:2000,deadline:901000,status:"pending",submitted:false,located:false,
}
const data={
  fixed:true,active:{plan:"free"},networks:["bsc"],orders:[order],history:[],
  plans:[{plan:"plus",name:"进阶版",limit:10,monthly:"9.9",currency:"USDT",offers:[{network:"bsc"}]}],
}
const view = changes => memberCenter(data,quota,true,{...order,...changes})

test("单链直达，仅固定订单可回看，停用后保留旧建单界面",()=>{
  const html=memberCenter({...data,orders:[order,{...order,id:"old",fixed:false}]},quota,true)
  expect(html).toContain('data-do="order:plus:bsc"')
  expect(html).not.toContain("Solana")
  expect(html).toContain('data-do="cashier:order-A"')
  expect(html).not.toContain("cashier:old")
  expect(html).not.toContain('id="cashier"')
  const closed=memberCenter({...data,networks:[]},quota,true)
  expect(closed).not.toContain("模拟建单")
  expect(closed).toContain("暂无可用网络")
  for(const legacy of [memberCenter({...data,fixed:false},quota,true,order),memberCenter(data,quota,false,order)]){
    expect(legacy).toContain("暂未开放收款")
    expect(legacy).toContain("BSC 模拟建单")
    expect(legacy).not.toContain("cashier:")
    expect(legacy).not.toContain("DEMO-")
  }
})

// Reference matrices from python-qrcode, alphanumeric, version 1-Q, mask 0, no border.
const matrices={
  "DEMO-BSC-A":"696dc3dfe3962a0fe94006c8c484d0f280970f5c72d5f06a93e06ef4e896ad96",
  "DEMO-BSC-B":"508b1fa65cf6354110f7f4687a2a681126f09ea7326b33b30c83ccb2834514be",
  "DEMO-SOLANA-A":"377e0700a0cc7ec1786ac6f939f8eacace6dd4a85df0d9a566f85a532a214f81",
  "DEMO-SOLANA-B":"de0487fadd9a37089549abef86b65797180f450d11aae1ca653f0524c84aa6d1",
}

// Read the first four column pairs of a Version 1 alphanumeric symbol, mask 0.
// This covers the entire payload of every supported label, before the parity bytes.
function decodeLabel(cells) {
  const bits=[]
  for(const x of [20,18,16,14]){
    for(let i=0;i<12;i++){
      const y=x%4===0 ? 20-i : 9+i
      for(const col of [x,x-1])bits.push(cells[y*21+col]^Number((col+y)%2===0))
    }
  }
  const take=n=>parseInt(bits.splice(0,n).join(""),2)
  expect(take(4)).toBe(2)
  const size=take(9)
  const alphabet="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
  const letters=[]
  while(letters.length+1<size){
    const pair=take(11)
    letters.push(alphabet[Math.floor(pair/45)],alphabet[pair%45])
  }
  if(size%2)letters.push(alphabet[take(6)])
  return letters.join("")
}

test("四个模拟代号的显示、复制和离线二维码逐格吻合，旧单不随当前网络切换",()=>{
  for(const [address,digest] of Object.entries(matrices)){
    const html=view({address,network:address.split("-")[1].toLowerCase()})
    expect(html).toContain("不可支付")
    expect(html).toContain("A &lt;demo&gt;")
    expect(html).toContain(order.assetLabel)
    expect(html).toContain(">"+address+"</code>")
    expect(html).toContain('data-do="copyAddress:'+address+'"')
    expect(html).toContain('id="cashierClock"')
    const qr=html.match(/<svg class="cashierQR"[^>]*>.*?<\/svg>/s)[0]
    expect(qr).toContain('viewBox="-4 -4 29 29"')
    expect(qr).not.toContain("href")
    const cells=Array(21*21).fill(0)
    for(const [,x,y] of qr.matchAll(/M(\d+) (\d+)h1v1h-1z/g))cells[Number(x)+21*Number(y)]=1
    expect(decodeLabel(cells)).toBe(address)
    expect(new Bun.CryptoHasher("sha256").update(cells.join("")).digest("hex")).toBe(digest)
  }
})

test("不显示未知、跨链、过期或已提交查询的代号，过期后可复查",()=>{
  for(const change of [{address:"UNKNOWN-IDENTIFIER"},{address:"DEMO-SOLANA-A"},{address:null},
    {now:order.deadline},{status:"expired"},{submitted:true},{status:"review"},{status:"paid"},{status:"active"}]){
    const html=view(change)
    expect(html).not.toContain("cashierQR")
    expect(html).not.toContain("copyAddress:")
    expect(html).not.toContain("DEMO-")
    expect(html).not.toContain("UNKNOWN-IDENTIFIER")
  }
  const closed=view({now:order.deadline})
  expect(closed).toContain("已过期")
  expect(closed).not.toContain("cashierClock")
  expect(closed).toContain('id="cashierLookup"')
})

test("首次请求耗时超过剩余窗口时，首帧隐藏收款目标，刷新不能延长窗口",()=>{
  const start=Date.now()-60000
  const response={...order,now:order.deadline-30000}
  const first=readOrder({id:order.id},response,start)
  expect(first.expiresAt).toBe(start+30000)
  const refreshed=readOrder(first,response,Date.now())
  expect(refreshed.expiresAt).toBe(first.expiresAt)
  for(const snapshot of [first,refreshed]){
    const html=memberCenter(data,quota,true,snapshot)
    expect(html).toContain("已过期")
    expect(html).toContain("重新查询")
    for(const text of ["cashierQR","copyAddress:","DEMO-","cashierClock","我已付款"])expect(html).not.toContain(text)
  }
  const fresh=readOrder({id:order.id},response,Date.now())
  expect(memberCenter(data,quota,true,fresh)).toContain("cashierQR")
})

test("提交和定位均不代表确认到账，最终付款、发放状态优先",()=>{
  const found="已发现转账，归属待核对，请勿重复支付"
  expect(view({located:true})).not.toContain(found)
  const submitted=view({submitted:true})
  expect(submitted).toContain("尚未定位")
  expect(submitted).not.toContain("待付款")
  expect(submitted).not.toContain(found)
  const waiting=view({submitted:true,located:true})
  expect(waiting).toContain(found)
  expect(waiting).not.toContain("待付款")
  expect(waiting).toContain('id="cashierLookup"')
  expect(waiting).toContain('data-do="refreshOrder"')
  for(const [status,label] of [["paid","已付待开通"],["active","已发放"]]){
    const html=view({submitted:true,located:true,pendingReview:true,status})
    expect(html).toContain(label)
    expect(html).not.toContain(found)
    expect(html).not.toContain("待核对")
    expect(html).not.toContain('id="cashierLookup"')
  }
})

test("无需哈希的待核证据和已定位订单均只允许复查状态，不再引导付款",()=>{
  for(const change of [
    {pendingReview:true,located:false},
    {pendingReview:true,located:false,submitted:true,address:null},
    {located:true},
    {located:true,submitted:true},
    {pendingReview:true,status:"expired"},
  ]){
    const html=view(change)
    expect(html).toContain("归属待核对，请勿重复支付")
    expect(html).toContain('data-do="refreshOrder"')
    expect(html).toContain('id="cashierLookup"')
    expect(html).toContain("重新查询")
    for(const text of ["待付款","我已付款","尚未定位","cashierQR","copyAddress:","DEMO-","cashierClock","cashierTx"])
      expect(html).not.toContain(text)
    if(!change.located)expect(html).not.toContain("已发现转账")
  }
})

test("可空查状态，非空只允许对应网络的模拟标识",()=>{
  const hash="0x"+"af".repeat(32)
  for(const chain of ["bsc","solana"])expect(validLookup(chain,"")).toBe(true)
  expect(validLookup("bsc",hash)).toBe(true)
  expect(validLookup("bsc",hash.slice(1))).toBe(false)
  expect(validLookup("solana",hash)).toBe(false)
  for(const n of [63,64,88,89])expect(validLookup("solana","A".repeat(n))).toBe(n===64||n===88)
  expect(validLookup("solana","I".repeat(88))).toBe(false)
})

test("内存建单后切换代号，旧单按原快照展示，空查保留二维码，提交和复查不误报到账",()=>{
  const db=openDb()
  seed(db)
  const config={demo:true,checkout:fixedCheckout()}
  const now=Date.now()
  const setup=(network,address)=>configureWallet({db,config,now,user:{id:"ops",role:"admin"}},{network,address,enabled:true})
  setup("solana","DEMO-SOLANA-A")
  const ctx={db,config,now,user:db.query("SELECT * FROM users WHERE id='u2'").get()}
  const membership=()=>orders({...ctx,path:"/membership",method:"GET"})
  expect(memberCenter(membership(),quota,true)).not.toContain("BSC")
  const purchase=orders({...ctx,path:"/orders",method:"POST",body:{plan:"vip",channel:"transfer",network:"solana"},
    req:new Request("http://localhost",{headers:{"Idempotency-Key":"demo-cashier"}})})
  setup("solana","DEMO-SOLANA-B")
  setup("bsc","DEMO-BSC-A")
  const path="/orders/"+purchase.id
  const refresh=()=>memberCenter(membership(),quota,true,orders({...ctx,path:path+"/instructions",method:"GET"}))
  const lookup=tx=>memberCenter(membership(),quota,true,orders({...ctx,path:path+"/lookup",method:"POST",body:{tx}}))
  const html=refresh()
  expect(html).toContain("order:plus:bsc")
  expect(html).toContain("order:plus:solana")
  expect(html).toContain("DEMO-SOLANA-A")
  expect(html).not.toContain("DEMO-SOLANA-B")
  expect(html).toContain('class="cashierAmount">19.9 USDT')
  expect(html).toContain(ctx.user.name)
  expect(lookup("")).toContain("cashierQR")
  expect(lookup("a".repeat(88))).toContain("尚未定位")
  const checked=refresh()
  expect(checked).toContain("尚未定位")
  expect(checked).not.toContain("cashierQR")
  expect(checked).not.toContain("已发现转账")
  db.close()
})

test("内存订单已有可信证据但用户从未提交哈希，读取与空查均保持待核",()=>{
  const db=openDb()
  seed(db)
  const config={demo:true,checkout:fixedCheckout()}
  const now=Date.now()
  configureWallet({db,config,now,user:{id:"ops",role:"admin"}},{network:"bsc",address:"DEMO-BSC-A",enabled:true})
  const ctx={db,config,now,user:db.query("SELECT * FROM users WHERE id='u2'").get()}
  const row=orders({...ctx,path:"/orders",method:"POST",body:{plan:"plus",channel:"transfer",network:"bsc"},
    req:new Request("http://localhost",{headers:{"Idempotency-Key":"demo-review"}})})
  db.query(`INSERT INTO fixed_deposits SELECT 'deposit','bsc',json_extract(quote,'$.walletId'),?,1,?,?,NULL,?
    FROM orders WHERE id=?`).run("0x"+"c".repeat(64),row.amount,now,now+2000,row.id)
  db.query("INSERT INTO fixed_evidence VALUES('receipt','deposit',?,'withdrawal',?)").run(row.id,now+2000)
  ctx.now=now+3000
  const membership=orders({...ctx,path:"/membership",method:"GET"})
  for(const [method,endpoint] of [["GET","instructions"],["POST","lookup"]]){
    const info=orders({...ctx,path:"/orders/"+row.id+"/"+endpoint,method,body:{tx:""}})
    expect(info).toMatchObject({submitted:false,located:false,pendingReview:true})
    const html=memberCenter(membership,quota,true,info)
    expect(html).toContain("归属待核对，请勿重复支付")
    expect(html).not.toContain("我已付款")
    expect(html).not.toContain("cashierQR")
    expect(html).not.toContain("copyAddress:")
  }
  db.close()
})

test("哈希定位到异常时明确差异，不再引导付款",()=>{
  const html=view({submitted:true,located:true,discrepancy:"少付",address:null})
  expect(html).toContain("少付")
  expect(html).toContain("请勿重复支付")
  expect(html).not.toContain("cashierQR")
})

test("网络暂停时旧单不显示付款目标，仍可查进度",()=>{
  const html=view({networkBlocked:true,address:null})
  expect(html).toContain("暂停收款")
  expect(html).not.toContain("我已付款")
  expect(html).not.toContain("cashierQR")
  expect(html).not.toContain("待付款")
})
