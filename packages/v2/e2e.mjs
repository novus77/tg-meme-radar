import { createHandler } from "./server.js"
import { openDb, seed } from "./db.js"

if (!Bun.env.PLAYWRIGHT_CORE || !Bun.env.TEST_CHROME)
  throw new Error("请设置 PLAYWRIGHT_CORE 模块路径和 TEST_CHROME 可执行文件路径")

const { chromium } = await import(Bun.env.PLAYWRIGHT_CORE)
const db = openDb()
seed(db)
const config = { demo: true, botUrl:"https://t.me/RadarTestBot" }
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: createHandler(db, config) })
const origin = server.url.origin

try {
  const browser = await chromium.launch({ executablePath: Bun.env.TEST_CHROME, headless: true })
  try {
    const errors = []
    // Each newPage gets an independent, temporary browser context.
    async function open(path) {
      const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 1440, height: 960 } })
      page.setDefaultTimeout(10000)
      page.on("pageerror", (error) => errors.push(error))
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      )
      await page.goto(origin + path)
      return page
    }

    const desk = await open("/")
    const account = desk.locator("nav .user")
    await desk.locator('[data-do="login:u1"]').click()
    await account.getByText("陆遥", { exact: true }).waitFor()
    await desk.getByText("热度榜", { exact: true }).waitFor()
    await desk.locator("table .rank.r0").waitFor()

    await desk.locator("nav button").filter({hasText:"信号源管理"}).click()
    await desk.locator('[data-do="invite:s1"]').click()
    const invite = await desk.locator("code").filter({hasText:/^[a-f0-9]{32}$/}).innerText()
    await account.click()
    await desk.locator('[data-do="logout"]').click()
    await desk.locator('[data-do="login:u2"]').click()
    await account.getByText("陈安", { exact: true }).waitFor()
    await account.getByText("免费版",{exact:true}).waitFor()
    await account.click()
    await desk.locator('[data-do="vip"]').click()
    await desk.locator("#redeem input").fill("DEMO-2026")
    await desk.locator("#redeem button").click()
    await account.getByText("专业版",{exact:true}).waitFor()

    const group = "离线冒烟测试群"
    await desk.locator("nav button").filter({ hasText: "信号源管理" }).click()
    await desk.locator("details.legacy summary").click()
    await desk.locator("#join input").fill(invite)
    await desk.locator("#join button").click()
    await desk.getByText("链上研究所",{exact:true}).waitFor()
    await desk.getByRole("button", { name: "旧版接入申请" }).click()
    await desk.locator("#apply input").fill(group)
    await desk.locator("#apply button").click()
    const request = desk.locator(".item").filter({ hasText: group })
    await request.locator("code").filter({ hasText: /^\/bind \S+$/ }).waitFor()
    await request.getByRole("button", { name: "模拟群主授权" }).click()
    await request.getByText("待审核").waitFor()

    const admin = await open("/admin")
    await admin.getByRole("button", { name: "以管理员 ops 登录" }).click()
    await admin.locator("nav button").filter({ hasText: "群聊管理" }).click()
    const row = admin.locator("tr").filter({ hasText: group }).filter({ hasText: "陈安" })
    await row.getByRole("button", { name: "通过", exact: true }).click()
    await admin.locator("dialog").filter({ hasText: group }).getByRole("button", { name: "确认通过" }).click()
    await row.getByText("已通过").waitFor()
    await desk.getByRole("button", { name: "立即同步" }).click()
    await request.getByText("已接入，请验证身份").waitFor()
    await admin.close()
    await desk.close()
    const sent = []
    Object.assign(config,{
      demo:false, botId:"88", botUrl:"https://t.me/RadarTestBot", webhookSecret:crypto.randomUUID(),
      codeSecret:crypto.randomUUID(), telegram:async (method,data)=>{
        if(method==="getMe")return {id:88,can_read_all_group_messages:true}
        if(method==="getChatMember")return {user:{id:data.user_id},status:"member"}
        if(method==="sendMessage")sent.push(data)
        return {message_id:sent.length+1}
      }
    })
    async function dm(update_id,fields){
      const result=await fetch(origin+"/api/v2/telegram/webhook",{
        method:"POST",headers:{"Content-Type":"application/json","X-Telegram-Bot-Api-Secret-Token":config.webhookSecret},
        body:JSON.stringify({update_id,message:{message_id:update_id,chat:{type:"private",id:333},
          from:{id:333,first_name:"小北"},date:Math.floor(Date.now()/1000),...fields}})
      })
      if(!result.ok)throw Error("回放失败")
    }
    await dm(1,{text:"/start"})
    await dm(2,{text:"/web"})
    for(const skin of ["cat","blue","scope"]){
      const landing = await open(skin==="cat" ? "/site/" : "/site/"+skin+".html")
      await landing.locator(".navbtn").waitFor()
      if (await landing.locator('a[href="index.html"],a[href^="/admin"]').count()) throw Error("正式官网出现评审入口")
      await landing.locator(".navbtn").click()
      await landing.locator('html[data-skin="'+skin+'"] #digits').waitFor()
      if (await landing.locator('[data-do^="login:"]').count()) throw Error("非演示工作台出现演示账号")
      await landing.close()
    }
    const bound=await open("/")
    await bound.locator("#digits").fill(sent.at(-1).text.match(/\d{8}/)[0])
    await bound.locator("#confirm").click()
    const button=key=>bound.locator('[data-do="'+key+'"]').first()
    await button("add").click()
    await button("pick:reuse").click()
    await button("cancel").waitFor()
    const url=await bound.locator('a[href*="?start="]').first().getAttribute("href")
    await dm(3,{text:"/start "+new URL(url).searchParams.get("start")})
    const picker=sent.at(-1).reply_markup.keyboard[0][0].request_chat
    await dm(4,{chat_shared:{chat_id:-1000001,request_id:picker.request_id}})
    await button("retry").click()
    await button("monitor:s1:0").click()
    await button("monitor:s1:1").waitFor()
    console.log("已通过 V2.1 非演示页面、合成私聊、真实 HTTP 绑定、复用选群及暂停")
    if (errors.length) throw new AggregateError(errors, "页面脚本异常")
    console.log("通过：登录、热度榜、切换账号、会员兑换、群主发码、成员接入、申请、模拟绑定、管理员审批、用户端同步")
  } finally {
    await browser.close()
  }
} finally {
  await server.stop(true)
  db.close()
}
