import {base58} from "@scure/base"
import {Database} from "bun:sqlite"
import {closeSync,lstatSync,openSync} from "node:fs"
import {randomBytes} from "node:crypto"
import {identify} from "./auth.js"
import {authorize} from "./ops.js"
import {audit,fail,hash,integer} from "./lib.js"
import {bsc} from "./collection-assets.js"
import {watchRpc} from "./watch-rpc.js"
import {receiverAddress,checkReceiver} from "./receiver-check.js"
import {payerVerifier} from "./payer-signature.js"

const root="/admin/receivers"
const networks=["bsc","solana"]
const fields={save:["address"],clear:[],check:["provider"],challenge:[],verify:["nonce","signature"]}
const invalid=()=>fail(422,"请检查网络、地址及提交的字段")
const conflict=()=>fail(409,"收款地址或核验状态已变化，请刷新后重试")
const opaque=()=>randomBytes(32).toString("hex")
const blank=network=>({network,address:null,version:0,status:null,provider:null,checked:null,target:null,verified:null})

// This database has no access to order or membership data. Only a successful check or its
// failure category and a proof timestamp survive restart. Never persist the signed text.
function openSettings(file){
  const info=lstatSync(file,{throwIfNoEntry:false})
  if(info&&(!info.isFile()||(info.mode&0o077)))fail(409,"请检查地址配置库权限")
  if(!info)closeSync(openSync(file,"wx",0o600))
  const db=new Database(file,{readwrite:true,strict:true})
  if(!info)db.transaction(()=>{
    db.exec(`PRAGMA application_id=1297240641; PRAGMA user_version=1002;
      CREATE TABLE receiver_config(
        owner TEXT NOT NULL,network TEXT NOT NULL,address TEXT,version INTEGER NOT NULL,
        status TEXT,provider TEXT,checked INTEGER,target TEXT,verified INTEGER,
        PRIMARY KEY(owner,network)) STRICT`)
  }).immediate()
  if(db.query("PRAGMA application_id").get().application_id!==1297240641||
    db.query("PRAGMA user_version").get().user_version!==1002){
    db.close()
    fail(409,"当前文件不属于收款地址配置")
  }
  return db
}

function permission(ctx){
  if(!ctx.user||!ctx.session)fail(401,"请重新登录")
  if(ctx.session.kind!=="admin"||authorize(ctx)!=="full")fail(403,"仅完整管理员可管理收款地址")
  if(ctx.method==="GET")return
  if(ctx.req.headers.get("origin")!==ctx.config.origin)fail(403,"请在本机管理后台操作")
  if(ctx.now-ctx.session.created_at>300000)fail(403,"操作前请退出并重新登录管理员账号，已保存的地址会保留")
}

export function receiverRoutes(options){
  const pending=new Map()
  const checking=new Set()
  return async function receivers(ctx){
    const {config,req,method,path,body}=ctx
    if(!options||!config.demo||config.checkout||!/^http:\/\/127\.0\.0\.1:\d+$/.test(config.origin)||
      ctx.url.origin!==config.origin)fail(404,"未启用本机地址核验")
    permission(ctx)
    const device=req.headers.get("cookie")?.match(/(?:^|;\s*)radar_receiver=([a-f0-9]{64})(?:;|$)/)?.[1]
    const handle=device??opaque()
    const owner=hash(JSON.stringify([config.origin,ctx.user.id,handle]))
    using db=openSettings(options.file)
    const current=network=>db.query(`SELECT network,address,version,status,provider,checked,target,verified
      FROM receiver_config WHERE owner=? AND network=?`).get(owner,network)??blank(network)
    if(method==="GET"&&path===root){
      const headers=device?{}:{"Set-Cookie":"radar_receiver="+handle+"; HttpOnly; SameSite=Strict; Path=/api/v2/admin/receivers; Max-Age=31536000"}
      return Response.json({items:networks.map(current),live:false},{headers})
    }
    if(!device)fail(409,"请刷新页面后重新设置")
    const action=path.slice(root.length+1)
    if(method!=="POST"||!Object.hasOwn(fields,action))fail(404,"地址操作不存在")
    const keys=["network","version",...fields[action]]
    if(Object.keys(body).length!==keys.length||keys.some(key=>!Object.hasOwn(body,key))||!networks.includes(body.network))
      invalid()
    const network=body.network
    const version=integer(body.version,0,Number.MAX_SAFE_INTEGER)
    const key=owner+":"+network
    const row=current(network)
    if(row.version!==version)conflict()
    const stamp=()=>options.now?.()??Date.now()
    const save=db.transaction(next=>{
      if(current(network).version!==version)conflict()
      db.query("INSERT OR REPLACE INTO receiver_config VALUES(?,?,?,?,?,?,?,?,?)").run(owner,network,
        next.address,next.version,next.status,next.provider,next.checked,next.target,next.verified)
      return next
    })
    function update(next){
      const saved=save.immediate(next)
      audit(ctx.db,ctx.user.id,"receiver."+action,network+" v"+saved.version)
      return saved
    }
    if(action==="save"||action==="clear"){
      const address=action==="clear"?null:receiverAddress(network,body.address)
      if(row.address===address)return row
      pending.delete(key)
      return update({...blank(network),version:version+1,address})
    }
    if(!row.address)fail(409,"请先保存公开地址")
    if(action==="check"){
      if(checking.has(key))fail(409,"该网络正在核验，请稍后刷新")
      const provider=body.provider
      const rpc=watchRpc(network,provider)
      checking.add(key)
      try{
        const result=await inspect(row,options.read?.(network,provider)??rpc)
        ctx.now=Date.now()
        const session=identify(ctx)
        if(session.session?.id!==ctx.session.id)fail(401,"会话已失效")
        permission({...ctx,...session})
        return update({...current(network),...result,checked:ctx.now,provider})
      }finally{checking.delete(key)}
    }
    const now=stamp()
    if(action==="challenge"){
      const nonce=opaque()
      const expires=now+120000
      const message=["Meme Radar | 收款钱包控制权验证","仅证明本人控制此地址，不授权付款、转账或代币额度。",
        "Origin: "+config.origin,"Network: "+network+(network==="bsc"?" (BSC mainnet 56)":" (Solana mainnet)"),
        "Address: "+row.address,"Version: "+version,"Nonce: "+nonce,
        "Issued: "+new Date(now).toISOString(),"Expires: "+new Date(expires).toISOString()].join("\n")
      for(const [id,proof] of pending)if(proof.expires<=now)pending.delete(id)
      pending.set(key,{session:ctx.session.id,address:row.address,version,nonce,message,expires})
      return {nonce,message,expires}
    }
    const proof=pending.get(key)
    if(!proof||proof.nonce!==body.nonce||proof.session!==ctx.session.id||proof.expires<=now||
      proof.version!==version||proof.address!==row.address)fail(409,"签名请求已失效，请重新生成")
    const signature=network==="solana"&&typeof body.signature==="string"&&/^base64:[A-Za-z0-9+/]{86}==$/.test(body.signature)
      ?base58.encode(Buffer.from(body.signature.slice(7),"base64")):body.signature
    if(!payerVerifier(signature).verify(proof.message,row.address,network))
      fail(422,"签名与该钱包或原文不匹配，请检查所选账号和签名格式")
    pending.delete(key)
    return update({...row,verified:now})
  }
}

async function inspect(row,rpc){
  try{
    const result=await checkReceiver(row.network,row.address,rpc)
    if(row.network==="bsc"){
      const value=await rpc("eth_call",[{to:bsc.contract,data:"0x313ce567"},"finalized"])
      if(typeof value!=="string"||!/^0x[\da-f]{64}$/i.test(value)||BigInt(value)!==BigInt(bsc.decimals))
        return {status:"invalid",target:null}
    }
    return {status:"ok",target:result.target}
  }catch(error){
    return {status:error?.status===422?"invalid":"offline",target:null}
  }
}
