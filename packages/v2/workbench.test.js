import {expect, test} from "bun:test"
import {openDb} from "./db.js"
import {access} from "./access.js"
import {projection} from "./projection.js"
import {createAlerts} from "./alerts.js"
import {frameBatch,hostSite} from "./extension/web-worker.js"
import {cardLayout} from "../sidepanel/web-cards.js"

function setup() {
  const db = openDb()
  db.exec("INSERT INTO users(id,name,telegram_id,role) VALUES('me','示例','100','user')")
  const user = db.query("SELECT * FROM users").get()
  const ctx = {db,user,now:Date.now(),session:{id:"preview"},config:{},path:"/preferences",method:"GET"}
  const patch = (prefs,version=1) => access({...ctx,method:"PATCH",body:{prefs,version}})
  const batch = () => createAlerts()({...ctx,path:"/alerts/pull",method:"POST",body:{}}).prefs
  return {ctx,patch,batch}
}

test("真实卡片收到两站独立偏好，旧配置升级不丢失，DEX 保持固定位置",()=>{
  const f=setup()
  f.ctx.db.run("INSERT INTO prefs VALUES('me',1,?)",[JSON.stringify({side:"right",background:"token",alerts:{dex:true}})])
  const p=access(f.ctx).prefs
  expect(p.docking.gmgn).toMatchObject({side:"right",background:"token",gap:8})
  f.patch({docking:{gmgn:{...p.docking.gmgn,width:"match",gap:12,side:"left"}},size:"large",position:"bl",newest:"bottom",types:["person"],seconds:0,safe:false})
  f.patch({max:4},2)
  const prefs=f.batch()
  expect(prefs).toMatchObject({newest:"bottom",types:["person"],seconds:0,max:4,safe:false})
  const region={anchor:{x:560,y:30,width:329,height:70},avoid:[]}
  for(const [site,x,width] of [["gmgn",219,329],["debot",897,268],["dex",12,420]]){
    const {context}=frameBatch({prefs},site,region)
    expect(cardLayout(1440,850,prefs,context)).toMatchObject({x,width,bottom:site==="dex"})
  }
  expect(()=>f.patch({max:3},1)).toThrow("偏好已更新")
  f.ctx.db.close()
})

test("设置边界拒绝非法尺寸、吸附和额外站点，保留原偏好",()=>{
  const f=setup()
  for(const invalid of [{size:"xl"},{position:"rr"},{max:6},{types:[]},{types:["other"]},{safe:1},{docking:{dex:{}}},{docking:null},{docking:{gmgn:{gap:48}}},{alerts:{dexscan:true}}]){
    expect(()=>f.patch(invalid)).toThrow()
  }
  expect(access(f.ctx).version).toBe(1)
  f.ctx.db.close()
})

test("报价按链和 CA 区分，头像和名称不影响缺失及过期市值",()=>{
  const f=setup()
  const ca="0x"+"3".repeat(40)
  const icon="https://cdn.dexscreener.com/example.png"
  const get=chain=>projection({...f.ctx,path:"/tokens/"+chain+"/"+ca,url:new URL("http://localhost")}).market
  f.ctx.db.query("INSERT INTO quotes(chain,ca,symbol,cap,updated,name,icon) VALUES(?,?,?,?,?,?,?)").run("bsc",ca,"ABC",null,f.ctx.now,"Alpha Beta",icon)
  expect(get("bsc")).toMatchObject({cap:null,symbol:"ABC",name:"Alpha Beta",icon})
  expect(get("ethereum")).toMatchObject({cap:null,status:"unavailable"})
  f.ctx.db.run("UPDATE quotes SET cap=42000,updated=updated-61000")
  expect(get("bsc")).toMatchObject({cap:42000,status:"stale"})
  f.ctx.db.close()
})

test("原有三个站点可用，OKX 根路径不允许通知",()=>{
  const site=origin=>hostSite({id:"demo",frameId:0,documentId:"a",documentLifecycle:"active",tab:{id:2},origin,url:origin+"/"},"demo")
  expect(["gmgn.ai","debot.ai","dexscreener.com","web3.okx.com"].map(host=>site("https://"+host))).toEqual(["gmgn","debot","dex",undefined])
})

test("新账号跟随官网，五种皮肤可跨端保存，不改交易弹窗或覆盖旧偏好", () => {
  const f = setup()
  expect(access(f.ctx).prefs.theme).toBe("auto")
  const alerts = f.batch()
  const themes = ["scope", "blue", "cat", "dark", "light", "auto"]
  for (const [index, theme] of themes.entries()) {
    f.patch({theme}, index + 1)
    expect(access(f.ctx).prefs.theme).toBe(theme)
    expect(f.batch()).toEqual(alerts)
  }
  for (const theme of ["unknown", "constructor", ["cat"], ""]) {
    expect(() => f.patch({theme}, 7)).toThrow("选项无效")
  }
  expect(access(f.ctx).version).toBe(7)
  f.ctx.db.close()
})
