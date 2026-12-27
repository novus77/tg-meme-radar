import {mountCards,cardLayout} from "../../sidepanel/web-cards.js"
import {cardPreferences, kinds, layoutOptions, platforms} from "./notification.js"

const switches={safe:"固定位置避让右侧交易区",merge:"30 秒内合并同链同币",sound:"提示音"}
const chains={bsc:"BSC",solana:"Solana",ethereum:"Ethereum",xlayer:"X Layer"}
const examples=[
  ["阿屿","金豆","bsc","joint"],["林舟","TIDE","solana","person"],["小北","PICO","ethereum","normal"],
  ["鲸落","MOON","ethereum","person"],["鹿鸣","SOL","solana","normal"],
]

function options(key,title,value,items=layoutOptions[key]) {
  return `<div class="option"><b>${title}</b><div class="pick" role="group" aria-label="${title}">${Object.entries(items).map(([id,text])=>
    `<button type="button" data-field="${key}" data-value="${id}" aria-pressed="${id===String(value)}">${text}</button>`).join("")}</div></div>`
}

function check(key,title,checked) {
  return `<label><input type="checkbox" name="${key}" ${checked?"checked":""}>${title}</label>`
}

class RadarAlerts extends HTMLElement {
  site="gmgn"
  panel="bsc"
  anchor=true

  disconnectedCallback() {
    this.observer?.disconnect()
    this.cards?.destroy()
  }

  load(value,version,change) {
    if(this.version===version)return
    this.version=version
    this.p=structuredClone(value)
    this.change=change
    this.onclick=event=>{
      const button=event.target.closest("button[data-field]")
      if(!button)return
      const key=button.dataset.field
      const val=button.dataset.value
      if(key==="replay")return this.paint(true)
      if(key==="site"||key==="panel")this[key]=val
      else {
        const profile=this.p.docking[this.site]
        const dest=profile && Object.hasOwn(profile,key) ? profile : this.p
        dest[key]=["gap","max"].includes(key)?Number(val):val
        this.change(this.p)
      }
      this.draw()
      this.querySelector(`[data-field="${key}"][data-value="${val}"]`)?.focus({preventScroll:true})
    }
    this.oninput=event=>{
      const input=event.target
      const key=input.name
      if(!key)return
      if(key==="anchor")this.anchor=input.checked
      else {
        if(Object.hasOwn(kinds,key)){
          const types=Object.keys(kinds).filter(k=>this.querySelector("input[name="+k+"]").checked)
          if(!types.length){
            input.checked=true
            this.querySelector(".sampleState").textContent="请至少保留一种提醒"
            return
          }
          this.p.types=types
        }else if(Object.hasOwn(platforms,key))this.p.alerts[key]=input.checked
        else if(key==="seconds"){
          if(!input.validity.valid)return
          this.p.seconds=Number(input.value)
        }else this.p[key]=input.checked
        this.change(this.p)
      }
      this.paint()
    }
    this.draw()
  }

  draw() {
    this.disconnectedCallback()
    const p=this.p
    const profile=p.docking[this.site]
    const follow=profile?.mode==="follow"
    this.innerHTML=`
      <div class="prefsGrid">
        <div class="checks">${check("alertsEnabled","开启网页提醒",p.alertsEnabled)}
          ${Object.entries(platforms).map(([k,title])=>check(k,title,p.alerts[k])).join("")}</div>
        <div class="checks"><b>提醒类型</b>${Object.entries(kinds).map(([k,title])=>check(k,title,p.types.includes(k))).join("")}</div>
        ${options("site","配置平台",this.site,platforms)}
        ${profile ? options("mode","显示方式",profile.mode) : '<div class="option"><b>固定位置</b><small>'+platforms[this.site]+' 未接入原生通知吸附。'+(this.site==="okx"?"仅限已支持的 X Layer 市场和 DEX 兑换入口，X Layer 行情需独立数据源。":"")+'</small></div>'}
        ${follow ? options("side","吸附方向",profile.side)+options("width","吸附大小",profile.width)+
          options("gap","吸附间距",profile.gap)+options("background","背景配色",profile.background) : ""}
        ${options("position",follow?"备用位置":"固定位置",p.position)}
        ${follow?options("panel","模拟面板链",this.panel,chains):options("size","固定大小",p.size)}
        ${options("newest","消息顺序",p.newest)}
        ${options("max","最多显示",p.max,{1:"1 张",2:"2 张",3:"3 张",4:"4 张",5:"5 张"})}
        <div class="checks"><label>展示秒数<input type="number" name="seconds" required min="0" max="60" value="${p.seconds}"></label><small>0 为手动关闭，最长定时 60 秒</small></div>
        <div class="checks">${Object.entries(switches).map(([k,label])=>check(k,label,p[k])).join("")}</div>
      </div>
      <div class="sampleBar"><b>实际样式预览</b><span class="sampleState" role="status"></span>
        ${follow?check("anchor","模拟平台通知",this.anchor):""}
        <button type="button" class="link" data-field="replay">按停留时间播放</button></div>
      <div class="sampleBox"><div class="stage">
        <div class="nativeExample"><strong>${platforms[this.site]}</strong><span>平台原生通知示意</span></div>
        <div class="avoidExample">预留操作区</div><div data-preview></div>
      </div></div>
      <p class="sampleNote"><span class="swipe">左右滑动查看平台通知与相对位置。</span>预览使用本地示例，不发消息、不播放提示音。选择平台不会开启该站。保存后同步至插件。固定大小、六个位置与显示规则跨站共用。交易区域空间不足时会换侧或折叠。</p>`
    const box=this.querySelector(".sampleBox")
    const stage=this.querySelector(".stage")
    const resize=()=>{
      const narrow=box.clientWidth<540
      const scale=Math.min(1,box.clientWidth/(narrow ? this.previewSlot.width+20 : 1200))
      stage.style.transform="scale("+scale+")"
      box.style.height=Math.ceil(stage.offsetHeight*scale)+"px"
      box.scrollLeft=narrow?Math.max(0,(this.previewSlot.x+this.previewSlot.width/2)*scale-box.clientWidth/2):0
    }
    this.resize=resize
    this.observer=new ResizeObserver(resize)
    this.observer.observe(box)
    this.observer.observe(stage)
    this.paint()
  }

  paint(play=false) {
    this.cards?.destroy()
    const prefs=cardPreferences(this.p)
    const profile=prefs.docking[this.site]
    const follow=profile?.mode==="follow"
    const show=follow&&this.anchor
    const enabled=prefs.enabled&&prefs.sites.includes(this.site)
    const state=enabled?"":"该站未启用 · 仅预览 · "
    const mode=show?layoutOptions.side[profile.side]+"吸附 · "+profile.gap+" px":layoutOptions.position[prefs.position]+(follow?"备用位":"固定")
    this.querySelector(".sampleState").textContent=state+platforms[this.site]+" · "+mode+" · "+(prefs.seconds?prefs.seconds+" 秒":"手动关闭")
    this.querySelector(".nativeExample").hidden=!show
    this.querySelector(".avoidExample").hidden=follow||!prefs.safe
    this.querySelector(".stage").style.height=(follow?Math.max(360,124+prefs.max*76):Math.max(360,120+prefs.max*154))+"px"
    const context={
      site:this.site,chain:this.panel,scheme:"dark",bottom:false,avoid:[],
      anchor:show?{x:435,y:24,width:329,height:70}:null,
    }
    this.previewSlot=cardLayout(1200,this.querySelector(".stage").offsetHeight,prefs,context)
    this.resize()
    const now=Date.now()
    const items=this.site==="okx"?[["阿屿","NOVA","xlayer","joint"],...examples.slice(1)]:examples
    const events=items.slice(0,prefs.max).map(([actor,symbol,chain,kind],i)=>({
      eventId:"sample-"+i,revision:1,operation:"upsert",sentAtMs:now-i,receivedAtMs:now-i,actor,chain,group:"示例讨论群",
      ca:chain==="solana"?"1".repeat(31)+(i===1?"2":"3"):"0x"+String(i+1).repeat(40),
      eligible:[prefs.types.includes(kind)?kind:prefs.types[i%prefs.types.length]],
      counts:{people:[3,1,2,1,2][i],groups:1,mentions:4},quote:{symbol,cap:18100+i*3500,observedAtMs:now}
    })).reverse()
    this.cards=mountCards(this.querySelector("[data-preview]"),()=>{})
    this.cards.update({session:"local-preview",context,events,prefs:{...prefs,enabled:true,seconds:play?prefs.seconds:0}})
  }
}
customElements.define("radar-alerts",RadarAlerts)
