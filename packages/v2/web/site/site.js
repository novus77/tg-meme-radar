const node = selector => document.querySelector(selector)
const variant = document.documentElement.className
const blue = variant === "blue"
const dark = variant === "scope"
const cat = variant === "cat"
const offline = location.protocol === "file:"
const review = offline || document.documentElement.hasAttribute("data-review")
const icons = {
  radar:"M21.5 12a9.5 9.5 0 1 1-9.5-9.5 M17.3 12a5.3 5.3 0 1 1-5.3-5.3 M12 12l9-9 M12 11v2",
  arrow:"M4 12h16m-6-6 6 6-6 6",
  next:"m9 6 6 6-6 6",
  out:"M5 19 19 5M6 5h13v13",
  plane:"m2 11 20-8-4 18-7-5-4 3v-5l10-7-9 6Z",
  play:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M10 8l6 4-6 4z",
  fire:"M12 22a8 8 0 0 0 8-8c0-3-2-6-4-7 0 3-1 4-2 4 0-4-1-7-5-9 1 6-5 7-5 13a8 8 0 0 0 8 7Z M10 21q-2-3 2-7 4 4 2 7",
  up:"m2 17 7-7 5 5 8-10m-7 0h7v7",
  sparks:"m9 4 2 6 6 2-6 2-2 6-2-6-5-2 5-2 2-6M19 2v6m-3-3h6M19 17v4m-2-2h4",
  waves:"M2 12h3l3-7 4 14 3-10 3 6 2-3h2",
  people:"M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M2 21v-2a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v2M18 5q5 4 0 7m2 3q3 1 2 6",
  check:"m4 12 5 5L20 6",
  add:"M5 12h14M12 5v14",
  menu:"M3 7h18M3 17h18",
  lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  close:"M5 5l14 14M19 5 5 19",
  pause:"M8 5v14m8-14v14",
  star:"m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z",
  chat:"M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-6 4v-4a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2ZM7 9h10M7 13h6",
  bars:"M4 18v-6m5 6V6m5 12V9m5 9V4",
  bell:"M3 18h18c-5-4 1-13-9-14C2 5 8 14 3 18ZM10 21h4M12 2v2",
}
function icon(key,size=18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
}
const networks = [
  '<path fill="#65ebcc" d="M5 3h18l-4 4H1z"/><path fill="#6b9aff" d="M1 10h18l4 4H5z"/><path fill="#bd6efa" d="M5 17h18l-4 4H1z"/>',
  '<path fill="#f3b90d" d="M12 0 5 7l3 3 4-4 4 4 3-3ZM4 8l-4 4 4 4 3-4Zm8 1-3 3 3 3 3-3Zm8-1-3 4 3 4 4-4ZM5 17l7 7 7-7-3-3-4 4-4-4Z"/>',
  '<path fill="#8c9cfc" d="M12 0 5 12l7 4 7-4Z"/><path fill="#5668dc" d="m12 0 7 12-7 4zM5 14l7 4 7-4-7 10z"/>',
  '<path stroke="currentColor" stroke-width="3.4" d="M3 3l18 18M3 21 21 3"/>'
]
// Static discussion samples. Each window holds people, sources, prior mentions,
// heat computed with the project ranking function, and counts by time bucket.
const tokens = [
  {name:"SUNCAT",chain:"Solana",ca:"SoL8…e7mQ",sources:{5:[12,9,7,5],15:[20,15,11,8,5],60:[32,28,20,18,14,8]},
    5:[18,4,15,85,[6,4,8,6,9]],15:[31,5,23,82,[2,3,1,3,2,3,1,3,5,3,6,4,8,6,9]],60:[54,6,78,77,[6,8,3,8,4,9,7,6,10,11,15,33]]},
  {name:"TIDE",chain:"BSC",ca:"0x8b…a2c1",sources:{5:[12,7,5],15:[21,13,10,7],60:[45,38,27,26,18]},
    5:[13,3,18,58,[3,7,5,4,5]],15:[25,4,35,60,[1,2,1,1,4,5,3,2,3,5,3,7,5,4,5]],60:[46,5,122,67,[12,9,15,11,13,8,11,9,15,9,18,24]]},
  {name:"PICO",chain:"Ethereum",ca:"0xba…58e2",sources:{5:[6,5],15:[16,13,10],60:[42,35,30,23,17,12]},
    5:[7,2,17,32,[2,3,1,2,3]],15:[18,3,41,42,[1,3,2,3,2,5,3,3,2,4,2,3,1,2,3]],60:[48,6,101,76,[10,15,12,10,14,18,13,11,17,11,17,11]]},
  {name:"BUBU",chain:"X Layer",ca:"0xcc…1c8b",sources:{5:[9,6],15:[13,8],60:[13,8]},
    5:[11,2,6,53,[1,3,2,4,5]],15:[14,2,0,44,[0,0,0,0,0,1,0,2,1,2,1,3,2,4,5]],60:[14,2,0,27,[0,0,0,0,0,0,0,0,0,0,6,15]]}
]
function info(id,period=15) {
  const coin = tokens[id]
  const [people,groups,previous,heat,bins] = coin[period]
  const count = bins.reduce((a,b)=>a+b)
  const rate = previous ? (count - previous) / previous : null
  const change = rate === null ? "上期无提及" : (rate>0?"+":"")+Math.round(rate*100)+"%"
  return {id,coin,people,groups,heat,count,bins,change,rate,previous}
}
function avatar(id) {
  return `<span class="avatar coin${id}" aria-hidden="true"></span>`
}
const brand = `<a href="#top" class="brand"><span>${icon("radar",28)}</span>Meme 雷达</a>`
const links = `<a href="#demo">${cat?"整理示例":dark?"信号预览":"产品预览"}</a><a href="#start">接入指南</a><a href="#plans">会员方案</a><a href="#faq">常见问题</a>`
function entry(label="进入工作台", style="primary") {
  return `<a class="btn ${style}" href="/?skin=${variant}" data-entry>${label}${icon(style==="navbtn"?"out":"arrow")}</a>`
}
const admin = review ? `<a data-entry href="/admin?skin=${variant}">${icon("lock",14)} 管理后台</a>` : ""
const skins = {cat:"雷达猫", blue:"科技蓝", scope:"暗色雷达"}
const picker = `<details class="skin-picker">
  <summary aria-label="选择皮肤，当前${skins[variant]}" title="选择皮肤">
    <i class="swatch swatch-${variant}"></i><b>${skins[variant]}</b>
    <svg width="12" height="12" aria-hidden="true" viewBox="0 0 12 12"><path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
  </summary>
  <div class="skin-list">${Object.entries(skins).map(([skin,name])=>
    `<a href="${skin}.html" ${skin===variant?'aria-current="page"':""}><i class="swatch swatch-${skin}"></i>${name}</a>`).join("")}</div>
</details>`
node("header").innerHTML = `<div class="wrap topbar">${brand}<nav id="links" aria-label="主导航">${links}</nav>
  <div class="right">${picker}${entry("进入工作台","navbtn")}<button class="menu" aria-label="打开菜单" aria-expanded="false" aria-controls="links">${icon("menu",22)}</button></div></div>`
node(".actions").innerHTML = entry() + `<a class="btn secondary" href="#demo">${icon("play",19)}${cat?"看看怎么整理":dark?"探索示例信号":"体验热度榜"}</a>`
document.querySelectorAll("[data-icon]").forEach(el => el.innerHTML = icon(el.dataset.icon,16))
if (!blue) node(".bands").innerHTML = tokens.map((t,i) => `<span><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">${networks[i]}</svg>${t.chain}</span>`).join(cat?'<b>✳</b>':"")
const options = (key,values,labels) => values.map((v,i)=>`<button data-${key}="${v}" aria-pressed="false">${labels[i]}</button>`).join("")
const times = `<div class="times" role="group" aria-label="观察时间">${options("period",[5,15,60],["5 分钟","15 分钟","1 小时"])}</div>`
const signal = '<span class="example"><i></i>模拟数据</span>'
const dashboard = `<div class="board">
  <div class="board-head"><div><div class="section-name">${icon("fire",21)} 热度榜</div>${signal}</div>${times}</div>
  <div class="board-body"><div class="ranks"></div><div class="chart-pane" aria-live="polite"></div></div>
  <div class="board-foot"><span>${icon("waves",15)} 点击代币查看提及走势</span><button data-help>热度如何计算？${icon("next",14)}</button></div>
</div>`
const steps = [
  ["plane","绑定工作台","在 Telegram 机器人私聊中发送 /start，选择「绑定工作台」。把 8 位一次性绑定码填入登录页，5 分钟内有效。"],
  ["people","选择已授权的群","在工作台中添加监控群。已有机器人就复用，首次接入请有权限的成员邀请机器人，再按提示验证本人在群。"],
  ["bell","开启监控和提醒","确认群聊开关已开启。从此刻起查看新提及，在「重点追踪」关注代币或群成员，也可以在浏览器侧栏接收提醒。"]
]
const plans = [
  ["免费版","免费",3,"先从常看的几个群开始"],
  ["进阶版","9.9",10,"适合同时跟进多个社群"],
  ["专业版","19.9",20,"适合管理更多群聊来源"]
]
const faqs = [
  ["我加入的 Telegram 群都会被监控吗？","不会。只有已获采集许可、机器人可接收消息、你通过成员验证且主动开启监控的私人群才会显示新提及。你可以在「我的群聊」里单独暂停。"],
  ["热度榜是怎么排的？","同一条链上的同一合约地址归在一起。参与账号、来源群数、提及次数、相对上一时间窗的增长分别最多占 40、30、15、15 分。历史覆盖不足时不计增长分。热度反映讨论活跃度，不能判断价格或项目安全性。"],
  ["怎样区分刷屏与多人讨论？","先比较提及次数、参与人数和来源群数，再打开实时信号，核对发送者与时间。一个账号反复发言也会产生多次提及，但不会变成多个参与账号。仅凭数字无法判断推广意图。"],
  ["可以看到过去的消息或公共源成员吗？","监控开始前和暂停期间的消息不会补发。获授权的公共信号源需要主动订阅，成员匿名显示，参与账号在每个公共源内分别计数。会员资格无法替代私群成员验证。"],
  ["工作台和浏览器侧栏怎么配合？","工作台用于看榜、查来源和管理关注。Chrome 侧栏需要单独绑定设备，可在浏览网页时查看信号。设备可以在「系统设置 → 设备管理」里撤销。"],
  ["现在可以购买会员吗？","暂未开放付费，请勿向任何地址转账。进阶版和专业版按自然月计价，计划支持通过 BSC 或 Solana 网络转账 USDT。"]
]
const guide = `<section class="wrap block" id="start">
  <div class="overline">GET STARTED</div><h2>${cat?"让雷达猫开始值班":"三步接入你的群聊"}</h2>
  <div class="steps">${steps.map((s,i)=>`<article><div class="step-label">${icon(s[0],24)}<b>0${i+1}</b></div><h3>${s[1]}</h3><p>${s[2]}</p></article>`).join("")}</div></section>`
const pricing = `<section id="plans"><div class="wrap block">
  <div class="overline">MEMBERSHIP</div><h2>按你关注的群聊数，选择方案</h2>
  <p>每档都包含多链热度榜、实时信号与提醒。私人群均需单独验证身份。</p>
  <div class="plans">${plans.map((p,i)=>`<article><div><h3>${p[0]}</h3><p>${p[3]}</p></div>
    <strong>${p[1]}${i?"<small> USDT / 月</small>":""}</strong>
    <div class="benefits"><div>${icon("check")} 同时监控 ${p[2]} 个私人群</div><div>${icon("check")} ${i?"可订阅已授权公共信号源":"可随时暂停，释放群名额"}</div></div>
    ${i?`<button class="btn secondary" data-plan="${i}">查看权益 ${icon("next",16)}</button>`:entry("进入工作台")}
  </article>`).join("")}</div>
  <div class="fine">${icon("lock",14)} 按自然月计价，真实收款尚未开放。</div>
  </div></section>`
const faq = `<section class="wrap block" id="faq"><div><div class="overline">FAQ</div><h2>常见问题</h2></div>
  <div class="questions">${faqs.map(q=>`<details><summary>${q[0]}${icon("add",20)}</summary><p>${q[1]}</p></details>`).join("")}</div></section>`
const end = `<section class="end"><div class="wrap"><h2>${cat?"下次刷屏，让雷达帮你看。":dark?"下一次升温，从这里看起。":"把你关心的群，放在同一屏。"}</h2>${entry()}</div></section>`
node("footer").innerHTML = `<div class="wrap"><div class="base">${brand}<div>${links}</div>${admin}</div><div class="bottom"><span>© Meme 雷达 · 仅展示讨论热度，不构成投资建议。</span>${review ? `<a href="index.html">设计总览 ${icon("arrow",14)}</a>` : '<a href="#top">返回顶部 ↑</a>'}</div></div>`
const scenes = [
  ["bars","跨群讨论","同一份合约，传到了哪里？","同名代币也可能有不同的合约地址。雷达按链和地址归集，帮你找到讨论集中的群。"],
  ["waves","短时升温","刚刚有多少新提及？","在 5 分钟、15 分钟和 1 小时之间切换，比较前后两个时间窗，找到讨论开始加速的时段。"],
  ["people","重复提及","有多少人真正参与了？","对照提及、人数和来源数，再回到时间线看具体是谁发的。同一账号重复提及，人数不会跟着增加。"],
  ["star","重点追踪","记住你关心的人和币。","从私人群信号里关注可识别的发言人，或直接关注代币。网页和已绑定的浏览器侧栏都可以跟进。"]
]
const groups = ["链上研究所","早鸟交流群","夜航研究社","深海俱乐部","月光研究社","北极星社区"]
const stories = `<section class="wrap block stories">
  <div><div class="overline">${dark?"SIGNAL ANALYSIS":"INSIDE THE RADAR"}</div><h2>${dark?"沿着信号，回到源头":"从热度榜，看到发言人"}</h2>
  <div class="choices">${scenes.map((s,i)=>`<button data-scene="${i}">${icon(s[0])}${s[1]}${icon("next",16)}</button>`).join("")}</div></div>
  <div class="scene" aria-live="polite"></div></section>`
function showScene(i) {
  document.querySelectorAll("[data-scene]").forEach(el => el.setAttribute("aria-pressed",el.dataset.scene==i))
  const bars = (items,nums) => items.map((name,k)=>`<div class="share"><span>${name}</span><progress max="${Math.max(...nums)}" value="${nums[k]}" aria-label="${name}提及"></progress><b>${nums[k]} 次</b></div>`).join("")
  const samples = [
    bars(groups.slice(0,5),tokens[0].sources[15]),
    bars(["上个 15 分钟","本次 15 分钟"],[23,59]),
    bars(["账号 A","账号 B","其他 29 人"],[12,6,41]),
    ["阿屿 · 链上研究所","林舟 · 早鸟交流群"].map((person,k)=>`<div class="follow">${icon("star",16)} ${person}<b>14:${k?"26":"28"} 提及</b></div>`).join("")
  ]
  node(".scene").innerHTML = `<div class="scene-top">${avatar(0)}SUNCAT <small>15 分钟 · 59 次提及</small>${signal}</div>
    <div class="graphic">${samples[i]}</div><h3>${scenes[i][2]}</h3><p>${scenes[i][3]}</p>`
}

function chart(t,period) {
  const peak = Math.max(...t.bins)
  const points = t.bins.map((v,k)=>[4+324*k/(t.bins.length-1),119-101*v/peak])
  const path = points.map(([x,y],k)=>{
    if(k===0) return "M"+x+" "+y
    const prev=points[k-1]
    const mid=(prev[0]+x)/2
    return `C${mid} ${prev[1]},${mid} ${y},${x} ${y}`
  }).join(" ")
  const gradient = "fill"+t.id+period
  return `<div class="graph"><svg viewBox="0 0 332 132" preserveAspectRatio="none" role="img" aria-label="每${period===60?"5":""}分钟提及次数，${t.bins.join("、")}">
    <defs><linearGradient id="${gradient}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path d="M4 18H328M4 52H328M4 86H328M4 120H328" stroke="currentColor" stroke-opacity=".18" stroke-dasharray="3 3"/>
    <path d="${path}V122H4Z" fill="url(#${gradient})"/><path d="${path}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.4" vector-effect="non-scaling-stroke"/>
    <circle cx="328" cy="${points.at(-1)[1]}" r="4" fill="currentColor"/><circle cx="328" cy="${points.at(-1)[1]}" r="8" fill="currentColor" opacity=".16"/>
    </svg><div class="axis"><span>${period} 分钟前</span><span>每${period===60?" 5 ":""}分钟提及</span><span>现在</span></div></div>`
}

const state = {id:0,period:15}
function drawBoard() {
  const values = tokens.map((_,i)=>info(i,state.period)).sort((a,b)=>b.heat-a.heat)
  const current = values.find(t=>t.id===state.id)
  document.querySelectorAll("[data-period]").forEach(el=>el.setAttribute("aria-pressed",el.dataset.period==state.period))
  node(".ranks").innerHTML = `<div class="rank labels"><span>#</span><span>代币 / 网络</span><span>热度 ↓</span><span>提及</span><span>人数</span><span>来源</span></div>` +
    values.map((t,i)=>`<button class="rank" data-token="${t.id}" aria-pressed="${t===current}" aria-label="${t.coin.name} 热度 ${t.heat}，${t.count} 次提及，${t.people} 人，${t.groups} 个群">
      <span>${i+1}</span><span class="token">${avatar(t.id)}<span><b>${t.coin.name}</b><small>${t.coin.chain}</small></span></span><b>${t.heat}</b><span>${t.count}</span><span>${t.people}</span><span>${t.groups}</span></button>`).join("")
  node(".chart-pane").innerHTML = `<div class="chart-title"><b>${current.coin.name} <span>提及走势</span></b><button data-detail="${state.id}">查看详情 ${icon("out",13)}</button></div>
    <div class="total"><b>${current.count}</b> 次 <span class="${current.rate>0?"positive":""}">${current.change}</span></div>${chart(current,state.period)}`
}
function instrument() {
  node("#targets").innerHTML = [0,1,2].map(i=>`<button class="target target${i}" data-detail="${i}"><i></i><span>${avatar(i)}<span><b>${tokens[i].name}</b><small>${info(i).groups} 个群 · ${info(i).count} 次提及</small></span></span></button>`).join("")
  node("#tape").innerHTML = `<div class="wrap"><div class="freq">${icon("waves",22)}<span>信号样本<small>近 15 分钟</small></span></div>`+tokens.map((t,i)=>{
    const sample=info(i)
    return `<button data-detail="${i}">${avatar(i)}<span>${t.name}<small>${t.chain}</small></span><b>${sample.count} 次</b><svg width="70" height="30" viewBox="0 0 72 30" aria-hidden="true">
    <polyline fill="none" stroke="currentColor" stroke-width="1.6" points="${sample.bins.map((n,k)=>5*k+","+(27-n*2.6)).join(" ")}"/></svg></button>`
  }).join("")+"</div>"
  const pause = node("#pause")
  const motion = paused=>{
    node(".instrument").classList.toggle("paused",paused)
    pause.setAttribute("aria-label",paused?"继续扫描":"暂停扫描")
    pause.innerHTML=icon(paused?"play":"pause",16)
  }
  motion(matchMedia("(prefers-reduced-motion: reduce)").matches)
  pause.onclick=()=>motion(!node(".paused"))
}
const cartoon = `<section class="wrap block cartoon" id="demo"><div class="overline">IN THE GROUP CHAT</div>
  <h2>同样是 3 条消息，差别在哪？</h2>
  <div class="switch">${options("case",[0,1],["多群都在聊","一个人反复发"])}</div>
  <div class="case" aria-live="polite"></div></section>`
function example(repeat) {
  document.querySelectorAll("[data-case]").forEach(el=>el.setAttribute("aria-pressed",Number(el.dataset.case)===repeat))
  const n = repeat?1:3
  node(".case").innerHTML=`<div class="inbox"><h3>${icon("plane")} Telegram 群聊 ${signal}</h3>`+
    ["阿屿","林舟","小北"].map((name,i)=>`<div class="msg">${avatar(repeat?4:4+i)}<div><strong>${repeat?"阿屿":name}</strong> · ${groups[repeat?0:i]}<br>SUNCAT &nbsp; SoL8…e7mQ</div><small>14:2${i+1}</small></div>`).join("")+
    `</div><div class="convert">${icon("arrow",36)}</div><div class="result"><h3>${avatar(0)} SUNCAT <small>Solana</small></h3><div class="numbers"><div><b>3</b>次提及</div><div><b>${n}</b>人参与</div><div><b>${n}</b>个群</div></div><p>${repeat?"3 条都来自同一个群、同一位成员。提及次数增加了，讨论范围还没有扩大。":"3 位成员在不同的群里提到了同一个合约。打开实时信号，还能看谁最先提到它。"}</p></div>`
}

if (blue) node("#demo").innerHTML = dashboard
if (dark) instrument()
node("#content").innerHTML = (cat? cartoon : dark?`<section class="wrap block" id="demo"><div class="overline">SIGNAL FEED &nbsp; / &nbsp; DEMO</div><h2>看见每一次讨论变化</h2>${dashboard}</section>`:"") +
  (cat?"":stories) + guide + pricing + faq + end
if (cat) example(0)
if (!cat) {
  drawBoard()
  showScene(0)
}

const modal = node("dialog")
function openModal(title,body) {
  modal.innerHTML = `<div class="modal-head"><h2 id="dialog-title">${title}</h2><button aria-label="关闭" data-close>${icon("close",20)}</button></div>`+body
  modal.showModal()
}
function detail(id) {
  const t = info(id,state.period)
  const rows = groups.slice(0,t.groups)
  const total = t.coin.sources[state.period]
  openModal(avatar(id)+t.coin.name,`<div class="meta">${t.coin.chain} · ${t.coin.ca} · ${state.period} 分钟 ${signal}</div>
  <div class="numbers"><div><b>${t.count}</b>次提及</div><div><b>${t.people}</b>人参与</div><div><b>${t.groups}</b>个来源群</div></div>
  <p>上一时间窗共 ${t.previous} 次提及${t.previous?"，本期变化 "+t.change:"，暂无可比增速"}。</p><h3>提及来自哪里</h3>
  ${rows.map((name,i)=>`<div class="share"><span>${name}</span><progress max="${Math.max(...total)}" value="${total[i]}" aria-label="${name}提及"></progress><b>${total[i]} 次</b></div>`).join("")}
  <div class="modal-actions">${entry()}<button data-close class="btn secondary">继续体验</button></div>`)
}
function menu(open) {
  node("#links").classList.toggle("opened",open)
  node(".menu").innerHTML=icon(open?"close":"menu",22)
  node(".menu").setAttribute("aria-expanded",open)
  node(".menu").setAttribute("aria-label",open?"关闭菜单":"打开菜单")
}
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && node(".skin-picker").open) {
    node(".skin-picker").open=false
    node(".skin-picker summary").focus()
  }
  if(e.key==="Escape" && node(".opened")) {
    menu(false)
    node(".menu").focus()
  }
})
document.addEventListener("click",event=>{
  if(!event.target.closest(".skin-picker")) node(".skin-picker").open=false
  const target = event.target.closest("button,a")
  if (target?.classList.contains("menu")) return menu(!node(".opened"))
  if (node(".opened")) menu(false)
  if (!target) return
  const action = target.dataset
  if ("close" in action) return modal.close()
  if ("entry" in action && offline) {
    event.preventDefault()
    const link = target.getAttribute("href")
    return openModal(link.startsWith("/?")?"进入用户工作台":"进入管理后台",`<p>当前打开的是离线设计稿。登录和权限检查由本机 V2 服务完成。已启动预览时可直接连接。</p><p>如果服务未启动，请双击项目根目录的「启动官网预览.command」，再从官网进入。</p><a class="btn primary" href="http://127.0.0.1:4386${link}">连接本机演示 ${icon("arrow")}</a>`)
  }
  if ("period" in action) {
    state.period=Number(action.period)
    return drawBoard()
  }
  if ("token" in action) {
    state.id=Number(action.token)
    drawBoard()
    return node('[data-token="'+state.id+'"]').focus({preventScroll:true})
  }
  if ("scene" in action) return showScene(Number(action.scene))
  if ("case" in action) return example(Number(action.case))
  if ("help" in action) return openModal(faqs[1][0],`<p>${faqs[1][1]}</p><p>示例的变化百分比比较两个相邻时间窗的提及次数，和价格无关。</p><button data-close class="btn primary">知道了</button>`)
  if ("detail" in action) {
    if (target.closest("#tape,#targets")) {
      state.period=15
      state.id=Number(action.detail)
      drawBoard()
    }
    return detail(Number(action.detail))
  }
  if ("plan" in action) {
    const plan = plans[action.plan]
    openModal(plan[0]+" · "+plan[1]+" USDT / 月",`<p>同时监控最多 ${plan[2]} 个已授权私人群，可主动订阅获授权的公共信号源。包含多链看板、实时信号、重点追踪和提醒。</p><p>私群仍需验证本人身份。按自然月计费，可在工作台的「系统设置 → 会员中心」查看权益。暂未开放收款，请勿转账。</p>${entry()}`)
  }
})
