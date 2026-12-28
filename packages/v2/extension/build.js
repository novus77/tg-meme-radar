import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"

const base = join(import.meta.dir, "../../sidepanel")
export async function build(out, origin, demo = false) {
  const url = new URL(origin)
  if (url.origin !== origin || !(url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1"))
    throw Error("需要 HTTPS 服务源或隔离测试回环地址")
  const manifest = await Bun.file(join(base, "manifest.json")).json()
  if (manifest.version !== "1.6.4") throw Error("请先核对侧栏版本")
  const okx="https://web3.okx.com/"
  const matches=["token/x-layer","dex-swap","zh-hans/token/x-layer","zh-hans/dex-swap"]
    .flatMap(path=>["","/","?*","/?*"].map(suffix=>okx+path+suffix))
  manifest.content_scripts.push({matches,js:["web-host.js"],all_frames:false})
  manifest.web_accessible_resources[0].matches.push(okx+"*")
  manifest.content_scripts.push({matches:[url.protocol+"//"+url.hostname+"/*"],
    include_globs:[origin+"/",origin+"/?*",origin+"/#*"],js:["guest.js"],all_frames:false})
  await mkdir(out, { recursive:true })
  await Bun.write(join(out,"manifest.json"), JSON.stringify({
    ...manifest, version:"2.1.2", name:demo ? "Meme 雷达 V2.1.2 · 隔离演示" : "Meme 雷达 V2.1.2",
    description:"个人群聊热度榜、实时信号和交易页提醒",
    permissions:[...manifest.permissions,"alarms",...(demo ? ["identity"] : [])],
    host_permissions:[...manifest.content_scripts[0].matches,okx+"*", url.protocol+"//"+url.hostname+"/*"],
    minimum_chrome_version:"116",
    content_security_policy:{ extension_pages:"script-src 'self'; object-src 'none'; img-src 'self' https://cdn.dexscreener.com; connect-src "+origin },
  },null,2))
  for (const file of ["web-cards.js","web-frame.js","web-frame.html","web-host.js","target.js"])
    await Bun.write(join(out,file),Bun.file(join(base,file)))
  await Bun.write(join(out,"radar.png"),Bun.file(join(import.meta.dir,"radar.png")))
  await Bun.write(join(out,"reception.css"), Bun.file(import.meta.dir+"/../web/reception.css"))
  await Bun.write(join(out,"cat.webp"), Bun.file(import.meta.dir+"/../web/site/cat.webp"))
  await Bun.write(join(out,"palette.css"), Bun.file(import.meta.dir+"/../web/site/palette.css"))
  await Bun.write(join(out,"skins.css"), Bun.file(import.meta.dir+"/../web/skins.css"))
  await Bun.write(join(out,"side.css"),Bun.file(join(import.meta.dir,"side.css")))
  const html = await Bun.file(join(import.meta.dir,"side.html")).text()
  await Bun.write(join(out,"side.html"),html.replace("<!-- extra -->",demo ?
    '<p>隔离演示</p><select id="user"><option value="u1">陆遥</option><option value="u2">陈安</option><option value="u3">许夏</option></select> <button id="enter">登录侧栏</button> <button id="platform">通过工作台授权</button>' : ""))
  const result = await Bun.build({
    entrypoints:["background.js","side.js","guest.js"].map(file=>join(import.meta.dir,file)),
    outdir:out, target:"browser", define:{ RADAR_DEMO:String(demo), RADAR_ORIGIN:JSON.stringify(origin) },
    plugins:[{name:"target",setup(builder){
      builder.onResolve({filter:/^\.\/target\.js$/},()=>({path:join(base,"target.js")}))
    }}],
  })
  if (!result.success) throw new AggregateError(result.logs)
}

if (import.meta.main) {
  const candidate = Bun.argv.includes("--candidate")
  const check = Bun.argv.includes("--check")
  const origin = candidate ? Bun.argv[Bun.argv.indexOf("--candidate")+1] : "http://127.0.0.1:4260"
  if (candidate && !origin?.startsWith("https://")) throw Error("--candidate 需要 HTTPS 服务源")
  const out = check ? await mkdtemp("/tmp/radar-check-") : join(import.meta.dir,"dist",candidate?"candidate-21":"demo-21")
  const zip = candidate ? "radar-v2.1-candidate.zip" : "radar-v2.1-demo.zip"
  if (!check) await rm(out,{recursive:true,force:true})
  await build(out,origin,!candidate)
  if (check) {
    await rm(out,{recursive:true})
    console.log("V2.1 MV3 build OK")
  } else {
    await rm(join(out,"..",zip),{force:true})
    const packed = Bun.spawnSync(["zip","-q","-X","../"+zip,"-r","."],{cwd:out})
    if (packed.exitCode) throw Error(packed.stderr.toString())
    console.log(zip,new Bun.CryptoHasher("sha256").update(await Bun.file(join(out,"..",zip)).arrayBuffer()).digest("hex"))
  }
}
