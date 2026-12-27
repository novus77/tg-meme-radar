import {issueCode} from "./device.js"
import {receiver} from "./polling.js"
import assert from "node:assert/strict"

export async function replay({db,config,page,run,origin}) {
  const addresses = [Bun.env.TEST_BSC,Bun.env.TEST_SOL]
  assert(addresses.every(Boolean))
  db.run("DELETE FROM mentions")
  db.run("DELETE FROM quotes")
  db.run("DELETE FROM outbox")
  await page.goto(origin)
  await page.fill("#digits",issueCode({db,user:{id:"u1"},config,now:Date.now()},"web"))
  await page.click("#confirm")
  await page.locator("nav button").filter({hasText:"实时信号"}).click({timeout:6000})
  await run('document.querySelectorAll("nav button")[1].click()')
  const poll = await receiver(db,{...config,origin,features:{quota:true}},async method=>{
    if(method==="getMe") return {id:77,username:"test_bot",can_read_all_group_messages:true,is_bot:true}
    if(method==="getWebhookInfo") return {url:""}
    assert.equal(method,"getUpdates")
    return addresses.map((text,i)=>({update_id:300+i,message:{text,message_id:300+i,
      date:Math.floor(Date.now()/1000),from:{id:101,first_name:"测试"},chat:{id:-1000001,type:"supergroup"}}}))
  })
  await poll()
  const compact = new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:2})
  for(let i=0;i<100;i++){
    const rows = db.query("SELECT chain,ca,symbol,cap,dispute FROM quotes").all()
    if(rows.length===2 && rows.every(row=>row.cap>0)){
      const desk = await page.innerText("body")
      const panel = await run("rows.innerText")
      if(rows.every(row=>desk.includes(row.symbol) && panel.includes(row.symbol) &&
        desk.includes("$"+row.cap.toLocaleString("en-US")) && panel.includes("$"+compact.format(row.cap)))){
        assert.equal(db.query("SELECT count(*) n FROM mentions").get().n,2)
        for(const [index,ca] of addresses.entries()){
          const row=rows.find(item=>item.ca===ca)
          assert.equal(row.chain,index?"solana":"bsc")
          const chain=index?"SOL":"BSC"
          assert(panel.includes(row.symbol+" · "+chain))
          const button = page.getByRole("button").filter({hasText:row.symbol}).first()
          const selector = 'Array.from(rows.querySelectorAll("button")).find(b=>b.innerText.includes('+JSON.stringify(row.symbol)+'))'
          assert.equal(await run(selector+'.innerText.includes("数据存在分歧")'),!!row.dispute)
          assert.equal(await page.locator(".dispute").count(),rows.filter(r=>r.dispute).length)
          await button.click({timeout:4000})
          await page.getByText(ca,{exact:true}).first().waitFor({timeout:4000})
          await run('Array.from(rows.querySelectorAll("button")).find(b=>b.innerText.includes('+JSON.stringify(row.symbol)+')).click()')
          for(let n=0;n<40 && await run('rows.querySelector("code")?.textContent')!==ca;n++) await Bun.sleep(100)
          assert.equal(await run('rows.querySelector("code")?.textContent'),ca)
          const detail = await run("rows.innerText")
          assert(detail.includes("$"+compact.format(row.cap)))
          const deskDetail = await page.innerText("body")
          assert(deskDetail.includes("$"+row.cap.toLocaleString("en-US")))
          assert.equal(detail.includes("差异超过 20%"),!!row.dispute)
          assert.equal(deskDetail.includes("差异超过 20%"),!!row.dispute)
          console.log("desk + panel OK",row.chain,row.symbol,row.cap,ca.slice(-6),row.dispute)
          await page.getByText("返回列表",{exact:true}).click({timeout:4000})
          await run('rows.querySelector("button").click()')
          await Bun.sleep(400)
        }
        return
      }
    }
    await Bun.sleep(300)
  }
  throw Error("双端行情未同步")
}
