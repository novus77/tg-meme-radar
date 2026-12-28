import {receiverRoutes} from "./receiver-admin.js"
import {pairLookup} from "./pairs.js"
import {fixedCheckout,fixedMode} from "./fixed-wallet.js"
import {orders} from "./orders.js"
import {openDb,seed,sample} from "./db.js"
import {auth,identify} from "./auth.js"
import {admin} from "./admin.js"
import {authorize} from "./ops.js"
import {ingest,renewMembers} from "./ingest.js"
import {intents} from "./bot.js"
import {access} from "./access.js"
import {projection,refreshMarket} from "./projection.js"
import {createAlerts} from "./alerts.js"
import {audit,fail,hash,id,service} from "./lib.js"

function execute(ctx,groupRoute){
  const {db,user,req,path,body,method}=ctx
  const run=()=>groupRoute?.(ctx)??admin(ctx)??orders(ctx)??access(ctx)??projection(ctx)
  if(method==="GET"||/^\/admin\/users\/[^/]+\/preview$/.test(path))return run()
  return db.transaction(()=>{
    const key=req.headers.get("Idempotency-Key")
    if(!key||!(method==="POST"||method==="PUT"&&path.endsWith("/monitor")))return run()
    if(key.length>128)fail(422,"请求标识过长")
    // Orders have a user-scoped unique key and mutable status. Never replay a cached purchase response.
    if(path==="/orders"||path.startsWith("/orders/"))return run()
    const fingerprint=hash(JSON.stringify(body))
    const prior=db.query("SELECT * FROM receipts WHERE user_id=? AND op=? AND key=?").get(user.id,path,key)
    if(prior){
      if(path.startsWith("/admin/"))authorize(ctx)
      if(prior.fingerprint!==fingerprint)fail(409,"重复请求的内容不一致")
      return JSON.parse(prior.result)
    }
    const result=run()
    if(result)db.query("INSERT INTO receipts VALUES(?,?,?,?,?)").run(user.id,path,key,fingerprint,
      JSON.stringify(result.codes||result.bindCode?{id:result.id,alreadyIssued:true}:result))
    return result
  }).immediate()
}
async function route(ctx){
  const {req,method,url,config,db}=ctx
  const path=ctx.path
  if(method==="GET"){
    if(url.pathname==="/site")return new Response(null,{status:308,headers:{Location:"/site/"}})
    if(url.pathname.startsWith("/site/")){
      const name=url.pathname.slice(6)||(config.demo?"index.html":"cat.html")
      const page=/^(blue|scope|cat)\.html$/.test(name)
      const asset=/^(?:(?:site|palette)\.css|(?:site|art)\.js|mark\.svg|(?:coins|cat)\.webp)$/.test(name)
      const review=/^(?:index\.html|review\.css|(?:blue|scope|cat)(?:-phone)?\.jpg)$/.test(name)
      if(!page&&!asset&&!(config.demo&&review))fail(404,"页面不存在")
      const file=Bun.file(import.meta.dir+"/web/site/"+name)
      if(config.demo&&page){
        const html=(await file.text()).replace("<html ", "<html data-review ")
        return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8"}})
      }
      return new Response(file)
    }
    if(["/assets/palette.css","/assets/cat.webp"].includes(url.pathname))return new Response(Bun.file(import.meta.dir+"/web/site/"+url.pathname.slice(8)))
    const file=url.pathname==="/"?"desk.html":url.pathname==="/admin"?"admin.html":
      /^\/assets\/(desk|admin|reception|receivers|skins|token)\.(js|css)$/.test(url.pathname)?url.pathname.slice(8):null
    if(url.pathname==="/sidepanel/web-cards.js")return new Response(Bun.file(import.meta.dir+"/../sidepanel/web-cards.js"))
    if(["/assets/notification.js","/assets/preview.js"].includes(url.pathname))return new Response(Bun.file(import.meta.dir+"/web/"+url.pathname.slice(8)))
    if(file)return new Response(Bun.file(import.meta.dir+"/web/"+file))
    if(path==="/config")return {demo:config.demo,
      ...(config.localProduction?{localProduction:true,release:config.release}:{}),
      ...(fixedMode(ctx)?{fixed:true}:{}),...(config.receivers?{receivers:true}:{}),botUrl:config.botUrl,features:config.features}
  }
  if(!url.pathname.startsWith("/api/v2/"))fail(404,"页面不存在")
  if(method!=="GET"){
    if(path!=="/telegram/webhook"&&req.headers.get("X-Radar")!=="v2")fail(403,"请求来源无效")
    if(req.body){
      if(!req.headers.get("Content-Type")?.startsWith("application/json"))fail(415,"需要 JSON")
      ctx.body=await req.json().catch(()=>null)
      if(!ctx.body||typeof ctx.body!=="object"||Array.isArray(ctx.body))fail(422,"请求格式错误")
    }
  }
  const features=config.features
  if(path==="/telegram/webhook"){
    if(method!=="POST")fail(405,"仅接收 POST")
    if(config.polling)fail(404,"接口不可用")
    if(!features.quota)fail(503,"监控服务维护中")
    return ingest(ctx)
  }
  if(!features.codes&&path==="/auth/code/exchange")fail(503,"设备码登录已暂停")
  if(!features.extension&&(req.headers.has("authorization")||path.startsWith("/auth/extension/")||ctx.body.target==="extension"))
    fail(503,"插件接入已暂停")
  Object.assign(ctx,identify(ctx))
  if(path.startsWith("/auth/")||path==="/devices"||path.startsWith("/devices/"))return auth(ctx)
  if(!ctx.user)fail(401,"请登录")
  if(path.startsWith("/admin/")!==(ctx.user.role==="admin")){
    audit(db,ctx.user.id,"access.denied","role")
    fail(403,"权限不足")
  }
  if(path==="/admin/receivers"||path.startsWith("/admin/receivers/"))return ctx.receivers(ctx)
  if(!features.quota&&ctx.user.role==="user")fail(503,"监控服务维护中")
  if(!features.groups&&ctx.body.enabled!==false&&/^\/(group-intents|sources|invites|bindings|source-requests)(\/|$)/.test(path)&&method!=="GET")
    fail(503,"群聊接入已暂停")
  if(path==="/group-intents"||path.startsWith("/group-intents/")){
    if(!features.menu)fail(503,"机器人菜单已暂停")
    return execute(ctx,intents)
  }
  if(path.startsWith("/alerts/"))return ctx.alerts(ctx)
  if(method==="POST"&&/^\/(bindings|demo|sources|distribution|invites)\//.test(path))return ingest(ctx)
  if(method==="GET"&&path.startsWith("/pairs/")){
    const result=await ctx.lookup(ctx)
    ctx.now=Date.now()
    if(identify(ctx).user?.id!==ctx.user.id)fail(401,"会话已失效")
    return result
  }
  if(method==="GET"&&path.startsWith("/tokens/")){
    await refreshMarket(ctx)
    ctx.now=Date.now()
    const fresh=identify(ctx)
    if(!fresh.user)fail(401,"请登录")
    Object.assign(ctx,fresh)
  }
  return execute(ctx)
}

export function createHandler(db,settings={}){
  const alerts=createAlerts()
  const lookup=pairLookup()
  const receivers=receiverRoutes(settings.receivers)
  const features={menu:true,codes:true,groups:true,quota:true,extension:true,...settings.features}
  const botUrl=settings.botUrl||""
  if(botUrl&&!/^https:\/\/t\.me\/[a-z0-9_]{5,32}$/i.test(botUrl))throw Error("请配置有效的 Telegram 机器人链接")
  return async (req,server)=>{
    const url=new URL(req.url)
    const config={demo:false,extensionOrigin:"",origin:url.origin,...settings,botUrl,features}
    const origin=req.headers.get("origin")
    const ext=origin&&(/^chrome-extension:\/\/[a-p]{32}$/.test(origin)&&
      (config.demo||origin===config.extensionOrigin))
    const requestId=id()
    const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Request-ID":requestId,
      "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"}
    if(url.pathname==="/")headers["Content-Security-Policy"]+="; img-src 'self' https://cdn.dexscreener.com"
    if(ext)Object.assign(headers,{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,PUT",
      "Access-Control-Allow-Headers":"Authorization, Content-Type, X-Radar, Idempotency-Key","Vary":"Origin"})
    try{
      if(origin&&origin!==config.origin&&!ext)fail(403,"请求来源无效")
      if(ext&&(req.headers.has("cookie")||req.headers.has("X-Radar-Admin")))fail(403,"仅允许扩展会话")
      if(req.method==="OPTIONS")return new Response(null,{status:204,headers})
      const result=await route({db,config,req,url,ip:server?.requestIP?.(req)?.address,method:req.method,path:url.pathname.slice(7),now:Date.now(),body:{},alerts,lookup,receivers,requestId})
      if(result==null)fail(404,"接口不可用")
      if(!(result instanceof Response))return Response.json(result,{headers})
      for(const [k,v] of Object.entries(headers))if(!result.headers.has(k))result.headers.set(k,v)
      return result
    }catch(e){
      const known=Number.isInteger(e.status)&&e.status>=400&&e.status<600
      if(!known)console.error(requestId,e.name,e.stack?.split("\n").find(l=>l.includes("at ")))
      const status=known?e.status:500
      const error=known?e.message:"服务暂时不可用"
      const code=known&&/^[A-Z][A-Z_]+$/.test(e.code)?e.code:
        ({401:"SESSION_EXPIRED",403:"FORBIDDEN",404:"SOURCE_UNAVAILABLE",409:"VERSION_CONFLICT",
          422:"INVALID_INPUT",429:"RATE_LIMITED",503:"SERVICE_UNAVAILABLE"})[status]??"REQUEST_FAILED"
      if(status===429)headers["Retry-After"]=String(e.retryAfter||60)
      return Response.json({error,code,requestId,...(code==="QUOTA_FULL"&&e.quota?{quota:e.quota}:{})},{status,headers})
    }
  }
}

if(import.meta.main){
  const demo=Bun.argv.includes("--demo")
  const release=Bun.env.RADAR_V2_LOCAL_RELEASE
  if(release && (demo || !/^[a-f0-9]{40}$/.test(release) || !/^chrome-extension:\/\/[a-p]{32}$/.test(Bun.env.RADAR_V2_EXTENSION||"")))
    throw Error("本机 V2 发布配置无效")
  if(!demo&&!Bun.env.RADAR_V2_DB)throw Error("请指定独立 RADAR_V2_DB，或使用 --demo")
  const db=openDb(demo?":memory:":Bun.env.RADAR_V2_DB)
  if(demo){
    seed(db)
    let index=140
    setInterval(()=>{
      const n=index++
      if(service(db,"bot")&&db.query("SELECT 1 FROM sources s JOIN chats c ON c.id=s.chat_id WHERE c.id=? AND s.enabled AND c.bot_ok AND c.revoked_at IS NULL AND s.revoked_at IS NULL").get("c"+(n%5+1)))sample(db,n,Date.now())
    },15000)
  }
  const port=Number(Bun.env.RADAR_V2_PORT||4260)
  const local="http://127.0.0.1:"+port
  const origin=demo?local:Bun.env.RADAR_V2_ORIGIN||local
  const features=Object.fromEntries(["menu","codes","groups","quota","extension"].map(key=>
    [key,Bun.env["RADAR_V21_"+key.toUpperCase()]!=="0"]))
  const config={demo,origin,features,botUrl:demo?"":Bun.env.RADAR_V2_BOT_URL,
    codeSecret:demo?crypto.randomUUID():Bun.env.RADAR_V2_CODE_SECRET,extensionOrigin:demo?"":Bun.env.RADAR_V2_EXTENSION,marketLive:!demo&&Bun.env.RADAR_V2_MARKET==="1"}
  if(release)Object.assign(config,{localProduction:true,release,telegramEnabled:false})
  if(demo&&Bun.argv.includes("--fixed")){
    config.checkout=fixedCheckout()
    if(Bun.argv.includes("--public-check")){
      const {probeNetworks}=await import("./watch-rpc.js")
      config.publicProbe=await probeNetworks()
    }
    const {prepareFixedDemo}=await import("./fixed-demo.js")
    await prepareFixedDemo({db,config},Bun.argv.includes("--example"))
  }
  if(Bun.argv.includes("--receivers")){
    if(!demo||config.checkout||Bun.argv.includes("--example"))throw Error("请使用独立模式 --demo --receivers")
    const {mkdirSync}=await import("node:fs")
    const folder=import.meta.dir+"/../../.radar"
    mkdirSync(folder,{recursive:true,mode:0o700})
    config.receivers={file:folder+"/receiver-admin.sqlite"}
  }
  if(release && !config.botUrl) Object.assign(features,{menu:false,codes:false,groups:false})
  config.polling=!demo&&Bun.env.RADAR_V21_POLL==="1"
  if(config.polling){
    if(!features.quota||!Bun.env.TELEGRAM_BOT_TOKEN||Bun.env.TELEGRAM_WEBHOOK_SECRET||!config.codeSecret)
      throw Error("请核对轮询配置。需独立测试机器人、设备码密钥且未启用 Webhook")
    const {receiver,listen,telegram}=await import("./polling.js")
    const poll=await receiver(db,config,telegram(Bun.env.TELEGRAM_BOT_TOKEN))
    listen(poll).catch(()=>console.error("轮询已停止，请检查机器人身份和接收器冲突"))
  }
  const handler=createHandler(db,config)
  if(!demo&&Bun.env.TELEGRAM_BOT_TOKEN){
    async function renew(){
      await renewMembers(db,config).catch(()=>console.error("成员续验失败"))
      setTimeout(renew,15000)
    }
    renew()
  }
  Bun.serve({hostname:"127.0.0.1",port,maxRequestBodySize:524288,fetch(req,server){
    if(![new URL(local).host,new URL(origin).host].includes(req.headers.get("host")))return new Response(null,{status:403})
    return handler(req,server)
  }})
  console.log(release?"本机正式版 "+release.slice(0,12):demo?"隔离演示":"独立试点",origin)
}
