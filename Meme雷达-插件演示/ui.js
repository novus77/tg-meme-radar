const $=id=>document.getElementById(id)
const icons={
 pulse:'<path d="M2 12h5L10 3l4 18 3-9h5"/>',
 spark:'<path d="M10 3l2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2L10 3zM20 2v5m-2.5-2.5h5"/>',
 star:'<path d="m12 2 3.1 6.5 7.1 1-5.1 5 1.2 7.1L12 18.2l-6.3 3.4L7 14.5l-5.2-5 7.1-1L12 2Z"/>',
 search:'<circle cx="10.5" cy="10.5" r="7.3"/><path d="m16 16 5 5"/>',
 groups:'<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1c0-3 2.5-5 5.5-5h3c3 0 5.5 2 5.5 5v1m0-15.5c4 .7 4 6.2 0 7m2.5 3c2 .7 3.5 2.6 3.5 5"/>',
 chevron:'<path d="m6 9 6 6 6-6"/>', sort:'<path d="M12 3v17m-6-6 6 6 6-6"/>',arise:'<path d="M5 18 18 5M6 5h12v12"/>',fall:'<path d="M5 5 18 18M6 18h12V6"/>',
 chat:'<path d="M21.4 11.5a9.2 9.2 0 0 1-9.5 9.1A10 10 0 0 1 7 19.3L2.6 21l1.2-4.8a9.1 9.1 0 0 1-1.3-4.7 9.5 9.2 0 0 1 18.9 0Z"/><path d="M8 10h8M8 14h5"/>',
 coin:'<path d="m12 2 9.5 5.5v9L12 22l-9.5-5.5v-9L12 2ZM3 7.8l9 5 9-5M12 13v9"/>',
 fire:'<path d="M12 2c1 5-4 6-3.1 10C7 11.8 6 10.1 6 8.6c-2 2.4-3 4.6-2.2 7.7 1.8 7.1 14.3 8 16.1-.7C21 10 16 5 12 2Z"/><path d="M12 22c-4-1-3.5-5 .5-8.5 0 2.5 5.5 5 .5 8.5"/>',
 info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-9v.2"/>',
 close:'<path d="M6 6l12 12M18 6 6 18"/>',check:'<path d="m4 12 5 5L20 6"/>',right:'<path d="m9 5 7 7-7 7"/>',
 shield:'<path d="M12 2C9 4 6 5 3.5 5v6c0 5.2 3.8 8.9 8.5 11 4.7-2.1 8.5-5.8 8.5-11V5C18 5 15 4 12 2zM8 12l3 3 5-6"/>',
 local:'<rect x="2" y="3.5" width="20" height="14" rx="2"/><path d="M8 21h8m-4-3v3"/>',
 book:'<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
}
function ic(id,n=17){return `<svg class="i" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[id]}</svg>`}
function network(chain,n=15){
 const path=chain==='BSC'?'<g fill="#f6c343"><path d="m12 1 6.3 6.3-2.4 2.4L12 5.8 8.1 9.7 5.7 7.3zM12 23l-6.3-6.3 2.4-2.4 3.9 3.9 3.9-3.9 2.4 2.4zM.9 12l2.5-2.5L6 12l-2.6 2.5zm8.5 0 2.6-2.6 2.6 2.6-2.6 2.6zm8.6 0 2.6-2.5 2.5 2.5-2.5 2.5z"/></g>':'<path fill="#52f8ba" d="M5 3h18l-4 4H1Z"/><path fill="#60c9df" d="M1 10h18l4 4H5Z"/><path fill="#a47bff" d="M5 17h18l-4 4H1Z"/>'
 return `<svg width="${n}" height="${n}" viewBox="0 0 24 24">${path}</svg>`
}
const groups=['SOL 研究社','链上观察室','Meme 早班车','新币雷达站','深夜看盘群','BSC 研习社','猫猫俱乐部','链上茶水间','周末研究所','海边闲聊群','午后咖啡馆','小熊情报站']
const colors=['#55d8b5','#78aaff','#b69aff','#ffbe76','#f489a7','#e9c44d','#7bcbea','#98ca89']
const data=[
 ['SUNCAT','Solana','7xQj…pump','0.001284','1.28M','186.4K','427.6K','1.28M','2时 14分',386,214,16.8,38,[0,1,2,3,4], [2,3,1,4,3,5,8,5,7,6,10,13,9,14,16], [0,1,2,1,1,2,4,2,3,1,2,5,3,4,4], '已放弃','已放弃','墨镜橘猫'],
 ['FROGGY','BSC','0xa1c8…4b3d','0.000863','863.0K','92.7K','307.2K','863.0K','42分钟',241,103,24.3,33,[5,1,3,4,7], [1,1,3,5,2,4,5,3,6,9,4,6,8,10,12], [1,2,1,1,2,1,2,2,2,2,3,2,2,3,4], '2% / 3%','未检出','大笑青蛙'],
 ['WOOF','Solana','H8sP…9GkL','0.003620','3.62M','375.8K','623.9K','3.62M','1天 6时',176,221,-5.7,28,[0,6,1,4], [3,2,5,2,3,4,2,6,8,5,5,4,6,5,4], [2,2,1,3,4,3,3,5,1,5,4,3,2,4,3], '已放弃','仍保留','蓝帽小狗'],
 ['AXO','Solana','4rTh…pump','0.000248','248.0K','41.2K','96.2K','248.0K','12分钟',97,61,38.2,22,[0,2,6], [0,0,0,0,1,3,2,1,4,6,4,6,8,6,9], [],'已放弃','已放弃','粉色六角龙'],
 ['BOO','BSC','0x9f2e…6b4c','0.002110','2.11M','243.7K','178.0K','2.11M','7时 35分',68,173,-12.4,19,[5,2,1,7], [3,5,4,6,4,3,1,4,2,3,2,2,3,1,1], [4,6,3,5,5,3,2,3,5,3,2,4,5,5,4], '0% / 5%','待查','星空幽灵'],
 ['PANDU','BSC','0xe8c4…9a20','0.000516','516.0K','68.1K','105.2K','516.0K','23分钟',100,48,9.5,16,[5,3,1], [1,3,1,3,2,4,1,2,3,1,3,4,3,5,4], [0,0,0,0,0,0,0,1,1,2,2,1,3,1,2], '1% / 1%','未检出','红头巾熊猫'],
 ['CAPY','Solana','Cb3n…2Vme','0.000382','382.0K','51.7K','78.4K','382.0K','3时 8分',68,57,6.1,14,[4,6,0], [2,1,1,3,0,1,2,3,2,1,3,2,1,3,4], [0,3,2,1,1,2,1,3,2,1,1,3,1,2,0], '已放弃','已放弃','柑橘水豚'],
 ['QUACK','BSC','0x3be4…11da','0.000098','98.0K','16.9K','23.7K','98.0K','8分钟',53,26,11.2,10,[5,7], [0,0,0,0,0,0,0,1,2,4,1,4,3,2,5], [], '未知','待查','小黄鸭'],
 ['SEALO','Solana','7BqA…pump',null,null,null,null,null,null,null,null,null,6,[6,1], [0,0,0,0,0,0,0,0,0,0,0,1,3,2,4], [],'仍保留','待查','小海豹']
].map(([symbol,chain,ca,price,cap,liq,vol,fdv,age,buy,sell,change,users,group,current,prior,flag,risk,label],i)=>({id:i,symbol,chain,ca,price,cap,liq,vol,fdv,age,buy,sell,change,users,group,current,prior,flag,risk,label}))
// 固定的两小时演示样本。每条记录代表一次去重后的提及，方便联动预览不同时间和群聊范围。
const range=n=>Array.from({length:n},(_,i)=>i)
const sum=list=>list.reduce((a,b)=>a+b,0)
const unique=list=>new Set(list).size
const events=data.flatMap(t=>{
 const older=range(90).map(i=>t.prior.length&&![1,5].includes(t.id)?Math.floor((1+Math.sin(i*.31+t.id)+((i*7+t.id)%11)/5)*1.35):0)
 const counts=[...older,...(t.prior.length?t.prior:range(15).map(()=>0)),...t.current]
 const sequence=t.group.flatMap((g,i)=>Array([10,7,5,3,1][i]).fill(g))
 const sequenceMix=sequence.map((_,i)=>sequence[(i*7)%sequence.length])
 return counts.flatMap((count,m)=>{
   const offset=sum(counts.slice(0,m))
   const extra=count>1&&m%3===0?1:0
   return range(count+extra).map(k=>{
     const n=offset+k
     const g=k>=count?8+(m+t.id)%4:sequenceMix[n%sequence.length]
     const u=(n*41+t.id*17)%t.users+13*t.id
     return {m,g,u,id:t.id,dup:(n+t.id)%5===1?1:0}
   })
 })
})
const state={tab:0,mins:15,chain:'全部链',groups:range(8),id:0,stars:[2],sort:'heat',sign:-1}
const tabs=['实时热榜','首次发现','我的关注']
const networks=['全部链','Solana','BSC']
const fmt=n=>n>0?'+'+n:n
const time=i=>[Math.floor((870+i)/60),(870+i)%60].map(n=>String(n).padStart(2,'0')).join(':')
const money=v=>v?'$'+v:'—'
const tone=v=>v===null?'muted':v>=0?'up':'down'
const pct=v=>v===null?'—':fmt(v)+'%'
const choose=(v,x)=>v===x?'on':''
const arr=(a,b)=>a.filter(e=>e.m>=120-(b+1)*state.mins&&e.m<120-b*state.mins)
function avatar(t,badge=true){
 return `<div class="coin" style="--x:${(t.id%3)*50}%;--y:${Math.floor(t.id/3)*50}%">${badge?`<div class="chainBadge">${network(t.chain,12)}</div>`:''}</div>`
}
function spark(a,hue,key,w=100,h=30){
 const lo=Math.min(0,...a),hi=Math.max(...a,1)
 const path=a.map((v,i)=>[2+i*(w-4)/(a.length-1),h-3-(v-lo)/(hi-lo)*(h-6)])
 const d=path.map(([x,y],i)=>i?'L'+x.toFixed(1)+' '+y.toFixed(1):'M'+x+' '+y).join(' ')
 return `<svg class="spark" style="flex-shrink:1" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="${w}" height="${h}"><defs><linearGradient id="s${key}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hue}" stop-opacity=".24"/><stop offset="1" stop-color="${hue}" stop-opacity="0"/></linearGradient></defs><path fill="url(#s${key})" d="${d}L${w-2} ${h}H2Z"/><path stroke="${hue}" d="${d}" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`
}
function chartBuckets(rows,offset=0,count=15){
 const per=state.mins/Math.min(count,state.mins)
 return range(Math.min(count,state.mins)).map(i=>rows.filter(e=>Math.floor((e.m-120+(offset+1)*state.mins)/per)===i))
}
function metrics(t,filtered){
 const all=filtered.filter(e=>e.id===t.id)
 const now=arr(all,0), prev=arr(all,1)
 const mentions=now.length, people=unique(now.map(e=>e.u)), rooms=unique(now.map(e=>e.g))
 const base=state.mins===15?[40,5,100,10]:state.mins===5?[20,4,50,5]:[60,6,250,25]
 const score=[40*Math.min(1,people/base[0]),30*Math.min(1,rooms/base[1]),15*Math.min(1,mentions/base[2]),15*Math.min(1,Math.max(0,mentions-prev.length)/Math.max(base[3],prev.length)/2)]
 const heat=Math.round(sum(score))
 const first=all[0]?.m
 const trend=chartBuckets(now).map(a=>a.length)
 const before=chartBuckets(prev,1).map(a=>a.length)
 return {...t,now,prev,mentions,people,rooms,heat,score,first,trend,before,isNew:first>=120-state.mins}
}
function gicon(g){
 const hue=colors[g%colors.length]
 return `<span class="gicon" style="--ink:${hue};--tint:${hue}20">${groups[g][0]}</span>`
}
function buttons(){
 $('nav').innerHTML=tabs.map((t,i)=>`<button class="${choose(state.tab,i)}" data-act="tab" data-v="${i}">${ic(['pulse','spark','star'][i],17)}${t}</button>`).join('')
 $('filters').innerHTML=`<button class="picker" data-act="groups">${ic('groups',18)}监控群聊<span class="count">${state.groups.length}</span><span class="muted">${ic('chevron',15)}</span></button><i class="cut" style="margin:0 19px"></i>
 <div class="flex chains">${networks.map((n,i)=>`<button class="${choose(state.chain,n)}" data-act="chain" data-v="${i}">${i?network(n,16):''}${n}</button>`).join('')}</div>
 <span class="grow"></span><div class="flex time">${[5,15,60].map(i=>`<button class="${choose(state.mins,i)}" data-act="mins" data-v="${i}">${i===60?'1 小时':i+' 分钟'}</button>`).join('')}</div>`
}
function summary(filtered){
 const counts=[a=>a.length,a=>unique(a.map(e=>e.u)),a=>unique(a.map(e=>e.id)),a=>unique(a.filter(e=>first.get(e.id)===e.m).map(e=>e.id))]
 const first=new Map([...filtered].reverse().map(e=>[e.id,e.m]))
 const present=arr(filtered,0),last=arr(filtered,1)
 const hues=['#48e2b6','#75adff','#b29bff','#ffbb69']
 $('stats').innerHTML=counts.map((fn,i)=>{
   const count=fn(present),previous=fn(last)
   const diff=previous?Number(((count/previous-1)*100).toFixed(1)):null
   const delta=diff===null?(count?'新增':'—'):diff===0?'持平':Math.abs(diff)+'%'
   const series=chartBuckets(present).map(fn)
   const visual=i===3?series.map((_,i)=>sum(series.slice(0,i+1))):series
   return `<div class="stat" title="${i===3?'本窗口内累计首次发现的 CA':'各时段统计'} · 上一窗口 ${previous}"><div><div class="flex"><span style="color:${hues[i]}">${ic(['chat','groups','coin','spark'][i],17)}</span>${['有效提及','参与账号','活跃 CA','首次发现'][i]}</div><div class="flex g12"><b>${count}</b><span class="delta flex ${diff===0||diff===null?'muted':tone(diff)}">${diff?ic(diff>0?'arise':'fall',14):''}${delta}</span></div></div>${spark(visual,hues[i],'k'+i,135,44)}</div>`
 }).join('')
}

function recent(rows){
 if(!rows.length||rows.length>6)return ''
 const latest=rows.flatMap(t=>t.now.map((e,i)=>({...e,second:e.m*60+(i*23+t.id*31+e.g*7)%60}))).sort((a,b)=>b.second-a.second)
 const seen=new Set()
 const stream=latest.filter(e=>{
   const key=e.id+'-'+e.g
   if(seen.has(key))return false
   seen.add(key)
   return true
 }).slice(0,Math.max(2,Math.floor((540-rows.length*70)/47)))
 return `<div class="recent"><div class="flex between"><h3 class="flex g8"><span class="up">${ic('pulse',18)}</span>最近提及</h3><small class="muted">每个群仅展示同一 CA 的最新一条</small></div>
 ${stream.map(e=>{
   const t=data[e.id]
   return `<button data-act="select" data-v="${t.id}"><span class="mono">${time(e.m)}:${String(e.second%60).padStart(2,'0')}</span><span class="flex g10">${gicon(e.g)}${groups[e.g]}</span><span class="flex g8 name">${avatar(t,false)}${t.symbol}</span><span class="mono">${t.ca}</span><span class="flex g6 next">查看详情${ic('right',14)}</span></button>`
 }).join('')}</div>`
}
function table(rows){
 $('board').classList.toggle('compact',rows.length>0&&rows.length<=6)
 const heads=[['#'],['代币 / CA'],['热度','heat'],['提及','mentions'],['账号','people'],['群聊','rooms'],['提及趋势'],['市值','market'],['5分涨跌','change']]
 const top=`<div class="heading flex between"><div class="flex g10"><span class="${state.tab===2?'orange':'up'}">${ic(['fire','spark','star'][state.tab],21)}</span><h2>${['CA 讨论热榜','首次发现的 CA','我的关注'][state.tab]}</h2><span class="count">${rows.length}</span></div>
 <button class="smallBtn" data-act="explain">${ic('info',15)}热度怎么算</button></div>
 <div class="tr head">${heads.map(([label,key])=>key?`<button data-act="sort" data-v="${key}" class="${state.sort===key?'active':''}">${label}${state.sort===key?`<span style="transform:rotate(${state.sign===1?180:0}deg)">${ic('sort',14)}</span>`:''}</button>`:`<span>${label}</span>`).join('')}</div>`
 const body=rows.map((t,i)=>{
   const c=t.heat>=70?'#52e1b7':t.heat>=50?'#6fc6ee':'#9dacc0'
   const hue=sum(t.trend.slice(-3))>=sum(t.trend.slice(-6,-3))?'#47d9b2':'#ff788e'
   return `<div class="tr item ${t.id===state.id?'sel':''}" role="button" tabindex="0" data-act="select" data-v="${t.id}" aria-label="查看 ${t.symbol} 的讨论和行情">
   <span class="rank">${String(i+1).padStart(2,'0')}</span>
   <span class="flex g12">${avatar(t)}<span><span class="name flex g6">${t.symbol}${t.isNew?'<em class="new" style="font-style:normal">新</em>':''}${state.stars.includes(t.id)?'<span class="starred">'+ic('star',12)+'</span>':''}</span><span class="subca mono">${t.ca}</span></span></span>
   <span class="score flex" style="color:${c}"><b>${t.heat}</b><span class="scale">${range(8).map(j=>`<i class="${j<Math.round(t.heat*.08)?'filled':''}"></i>`).join('')}</span></span>
   <span>${t.mentions}</span><span>${t.people}</span><span>${t.rooms}</span>
   <span>${spark(t.trend,hue,'r'+t.id,106,32)}</span><span>${money(t.cap)}</span><span class="${tone(t.change)}">${pct(t.change)}</span>
   </div>`
 }).join('')
 const dup=sum(rows.flatMap(t=>t.now.map(e=>e.dup)))
 $('board').innerHTML=top+(body||'<div class="empty">当前筛选范围没有匹配的 CA<button data-act="reset">恢复默认视图</button></div>')+recent(rows)+`<div class="tablefoot"><span>共 <b>${rows.length}</b> 个 CA &nbsp; · &nbsp; 已过滤 <b>${dup}</b> 次重复提及</span><span class="weak">市值与价格单位为美元</span></div>`
}
function graph(t){
 const max=Math.ceil(Math.max(...t.trend,...t.before,1)/4)*4
 const xy=(v,i)=>[30+i*405/(t.trend.length-1),103-v/max*98]
 const line=a=>a.map((v,i)=>{
  const [x,y]=xy(v,i)
  if(!i)return `M${x},${y}`
  const [px,py]=xy(a[i-1],i-1)
  return `C${px+(x-px)*.4},${py} ${x-(x-px)*.4},${y} ${x},${y}`
 }).join(' ')
 const axis=range(5).map(i=>`<path d="M30 ${5+i*24.5}H435" stroke="#2a3441" stroke-dasharray="3 4"/><text x="0" y="${9+i*24.5}" fill="#8395ac" font-size="11">${max-i*max/4}</text>`).join('')
 const y=xy(t.trend.at(-1),t.trend.length-1)[1]
 const slices=state.mins===60?4:5
 return `<div class="graph"><svg viewBox="0 0 442 110" preserveAspectRatio="none" role="img" aria-label="有效提及次数，实线为当前时段，虚线为上一时段">
 <defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#3cd7af" stop-opacity=".24"/><stop offset="1" stop-color="#3cd7af" stop-opacity=".01"/></linearGradient></defs>
 ${axis}<path d="${line(t.trend)}L435,103H30Z" fill="url(#fill)"/>
 <path d="${line(t.before)}" stroke="#9b8cd8" stroke-width="1.8" stroke-dasharray="5 5" fill="none"/>
 <path d="${line(t.trend)}" stroke="#48e2b6" stroke-width="2.5" fill="none"/>
 <circle cx="435" cy="${y}" r="7" fill="#48e2b6" opacity=".17"/><circle cx="435" cy="${y}" r="3.6" stroke="#11222a" stroke-width="1.3" fill="#48e2b6"/>
 ${t.trend.map((v,i)=>`<rect x="${30+i*405/t.trend.length}" y="0" width="${405/t.trend.length}" height="110" fill="transparent"><title>${time(120-state.mins+i*state.mins/t.trend.length)} 起 · 本期 ${v} 次 · 上期 ${t.before[i]} 次</title></rect>`).join('')}</svg>
 <div class="xaxis flex between">${range(slices+1).map(i=>`<span>${time(120-state.mins+state.mins*i/slices)}</span>`).join('')}</div></div>`
}
function sources(t,full=false){
 const shares=groups.map((name,g)=>({g,name,n:t.now.filter(e=>e.g===g).length})).filter(a=>a.n).sort((a,b)=>b.n-a.n)
 return `<div class="sourceList">${shares.slice(0,full?12:5).map(s=>`<div class="source flex">${gicon(s.g)}<span class="sourceTitle">${s.name}</span><div class="bar" title="相对提及最多的群"><div style="color:${colors[s.g%8]};width:${100*s.n/shares[0].n}%"></div></div><span class="contrib">${s.n}</span><span class="percent">${(100*s.n/t.mentions).toFixed(1)}%</span></div>`).join('')}</div>`
}
function detail(t){
 if(!t){$('detail').innerHTML='<div class="empty">选择一个代币查看详情</div>';return}
 const saved=state.stars.includes(t.id)
 const fields=[['市值',money(t.cap)],['流动性',money(t.liq)],['1 小时成交额',money(t.vol)],['完全稀释估值',money(t.fdv)],['主池池龄',t.age||'—'],['5 分钟买 / 卖',t.buy?`<span class="up" style="color:var(--green);font-size:inherit;display:inline">${t.buy}</span> <em class="weak" style="font-style:normal">/</em> <em class="down" style="font-style:normal">${t.sell}</em>`:'—']]
 const sol=t.chain==='Solana'
 const rate=t.prev.length?fmt(Math.round((t.mentions/t.prev.length-1)*100))+'%':t.isNew?'首次发现':'上期无提及'
 $('detail').innerHTML=`<div class="coinInfo">
 <div class="flex g12">${avatar(t,false)}<div class="grow"><div class="flex g10"><h2>${t.symbol}</h2><span class="chip flex">${network(t.chain,13)}${t.chain}</span></div>
 <div class="flex g8 muted" style="margin-top:4px"><small class="mono">${t.ca}</small><span class="weak">·</span><small>${t.label}</small></div></div>
 <button data-act="star" class="fav ${saved?'saved':''}" aria-label="${saved?'取消关注':'加入关注'}" title="${saved?'取消关注':'加入关注'}">${ic('star',18)}</button></div>
 <div class="price flex"><b>${t.price?money(t.price):'行情待补'}</b><span class="tag ${tone(t.change)}">${t.price?pct(t.change)+' &nbsp; 5分':'暂未查到交易池'}</span></div>
 <div class="metrics">${fields.map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
 <div class="safety flex">${ic('shield',16)}${sol?'增发权限':'买 / 卖税'}<b class="${t.flag==='已放弃'?'up':sol?'orange':''}">${t.flag}</b><span class="cut"></span>${sol?'冻结权限':'蜜罐风险'}<b class="${['已放弃','未检出'].includes(t.risk)?'up':'orange'}">${t.risk}</b></div>
 </div>
 <div class="trend"><div class="flex between"><h3>讨论趋势</h3><span class="flex g6"><small class="muted">环比</small><b class="${tone(t.mentions-t.prev.length)}">${rate}</b></span></div><div class="note flex"><span class="flex g6"><i class="legend"></i>当前 ${t.mentions} 次</span><span class="flex g6"><i class="legend before"></i>上期 ${t.prev.length} 次</span><span class="grow"></span>每 ${state.mins===60?4:1} 分钟提及</div>${graph(t)}</div>
 <div class="sources"><div class="flex between"><h3 class="flex g8">来源群聊<span class="count">${t.rooms}</span></h3><button class="smallBtn" data-act="source">查看明细 ${ic('right',14)}</button></div>${sources(t)}</div>`
}
const query=$('search').querySelector('input')
$('search').insertAdjacentHTML('afterbegin',ic('search',17))
$('footer').innerHTML=ic('local',15)+' 本地设计预览 &nbsp; · &nbsp; 环比对照上一等长时段'
function selectedEvents(){
 return events.filter(e=>state.groups.includes(e.g)&&(state.chain==='全部链'||state.chain===data[e.id].chain))
}
function render(){
 buttons()
 const filtered=selectedEvents()
 summary(filtered)
 const word=query.value.trim().toLowerCase()
 const rows=data.map(t=>metrics(t,filtered)).filter(t=>t.mentions&&(!state.tab||(state.tab===1?t.isNew:state.stars.includes(t.id)))&&[t.symbol,t.ca,t.label].some(s=>s.toLowerCase().includes(word)))
 const value=t=>state.sort==='market'?t.cap?parseFloat(t.cap)*(t.cap.endsWith('M')?1000:1):null:t[state.sort]
 rows.sort((a,b)=>value(a)===null?1:value(b)===null?-1:state.sign*(value(a)-value(b))||b.mentions-a.mentions)
 const focus=rows.find(t=>t.id===state.id)||rows[0]
 state.id=focus?.id??0
 table(rows)
 detail(focus)
 if(side())paintRail(rows,focus)
 paintFollow()
}
const closeModal=()=>{$('dialog').innerHTML=''}
function modal(title,subtitle,content,foot=''){
 $('dialog').innerHTML=`<div class="layer"><section class="modal" role="dialog" aria-modal="true" aria-label="${title}"><div class="top"><div class="flex between"><h2>${title}</h2><button class="handle" data-act="close" aria-label="关闭">${ic('close',20)}</button></div><p>${subtitle}</p></div><div class="modalBody">${content}</div>${foot}</section></div>`
}
function groupPicker(){
 modal('选择监控群聊','仅统计勾选的群聊。以下为已加入群组的模拟列表。',`
 <div class="flex between ct"><span>已选择 <b class="up">${draft.length}</b> / ${groups.length} 个群聊</span><button class="smallBtn up" data-act="all">${draft.length===groups.length?'清空选择':'全部选择'}</button></div>
 <div class="options">${groups.map((g,i)=>`<button class="option ${draft.includes(i)?'picked':''}" data-act="toggle" data-v="${i}">${gicon(i)}${g}<span class="box">${draft.includes(i)?ic('check',14):''}</span></button>`).join('')}</div>`,
 `<div class="buttons flex"><small class="muted grow">仅在当前预览中生效</small><button class="pill" data-act="close">取消</button><button class="primary" data-act="apply" ${draft.length?'':'disabled'}>应用选择</button></div>`)
}
const draft=[]
function act(action,v){
 const n=Number(v)
 if(action==='mode')return switchMode()
 if(action.startsWith('link-'))return followAction(action.slice(5),v)
 if(action==='back'){view.detail=false;render();return}
 if(action==='search'){view.search=!view.search;render();if(view.search)query.focus();return}
 if(action==='close')return closeModal()
 if(action==='groups'||action==='toggle'||action==='all'){
   if(action==='groups')draft.splice(0,draft.length,...state.groups)
   if(action==='toggle')draft.includes(n)?draft.splice(draft.indexOf(n),1):draft.push(n)
   if(action==='all')draft.splice(0,draft.length,...(draft.length===groups.length?[]:range(groups.length)))
   return groupPicker()
 }
 if(action==='source'){
   const t=metrics(data[state.id],selectedEvents())
   const origin=t.now[0]
   return modal(t.symbol+' · 群聊来源',`本时段在 ${t.rooms} 个群聊中出现，${t.people} 个账号共提及 ${t.mentions} 次。`,`
   <div class="tile">本时段最早提及 &nbsp; <b>${time(origin.m)} · ${groups[origin.g]}</b></div>${sources(t,true)}
   <div class="modalRow" style="margin-top:22px"><h3>最近提及</h3><p>以下仅为模拟记录，未读取群聊原文。</p></div>
   ${[...t.now].reverse().slice(0,4).map(e=>`<div class="flex g10" style="padding:6px 0">${gicon(e.g)}${groups[e.g]} <small class="muted grow mono">${t.ca}</small><small class="muted">${time(e.m)}</small></div>`).join('')}`)
 }
 if(action==='explain'){
   const t=metrics(data[state.id],selectedEvents())
   const base=state.mins===15?[40,5,100,10]:state.mins===5?[20,4,50,5]:[60,6,250,25]
   return modal('热度怎么算','热度只衡量所选群的讨论活跃度，满分 100。价格、成交额和市值不参与评分。',`
   ${t.mentions?`<div class="tile flex between"><b>${t.symbol} · 近 ${state.mins} 分钟</b><strong class="up">${t.heat} 分</strong></div>`:''}
   ${[['参与账号',40,'每个账号跨群只算一次，达到 '+base[0]+' 个计满分。'],['来源群聊',30,'按不同群聊数计分，达到 '+base[1]+' 个计满分。'],['有效提及',15,'过滤重复后，达到 '+base[2]+' 次计满分。'],['讨论增速',15,'仅计正增长。新增提及达到上期的两倍计满分，上期基数下限为 '+base[3]+'。']].map(([label,max,desc],i)=>`<div class="modalRow"><h3 class="flex between">${label}<span class="up">${t.mentions?t.score[i].toFixed(1)+' / ':''}${max} 分</span></h3><p>${desc}</p></div>`).join('')}
   <p>分项按比例计分，合计后取整。参数为初版假设，热度无法说明代币是否安全。</p>`)
 }
 if(action==='apply'){state.groups=[...draft];closeModal()}
 if(action==='chain'){state.chain=networks[n];state.id=-1}
 if(action==='mins'){state.mins=n;state.id=-1}
 if(action==='tab'){state.tab=n;state.sort=n===1?'first':'heat';state.sign=-1;state.id=-1;query.value=''}
 if(action==='sort'){state.sign=state.sort===v?-state.sign:-1;state.sort=v}
 if(action==='select'){state.id=n;view.detail=true}
 if(['tab','chain','apply','mins','reset'].includes(action))view.detail=false
 if(action==='star')state.stars=state.stars.includes(state.id)?state.stars.filter(i=>i!==state.id):[...state.stars,state.id]
 if(action==='reset'){Object.assign(state,{tab:0,chain:'全部链',mins:15,groups:range(8),id:0,sort:'heat',sign:-1});query.value=''}
 render()
 sync()
 if(action==='select'&&!side()&&innerWidth<=1040)$('detail').scrollIntoView({behavior:'smooth'})
}
document.addEventListener('click',e=>{
 if(e.target.classList.contains('layer'))return closeModal()
 const button=e.target.closest('[data-act]')
 if(button)act(button.dataset.act,button.dataset.v)
})
query.addEventListener('input',()=>{render();sync()})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')closeModal()
 if(e.key==='/'&&!document.body.classList.contains('linked')&&document.activeElement!==query&&!$('dialog').innerHTML){e.preventDefault();if(side()&&!view.search)act('search');query.focus()}
 if(e.key==='Enter'&&e.target.classList.contains('item'))e.target.click()
})

const isChrome=location.protocol==='chrome-extension:'
const side=()=>document.body.dataset.mode!=='wide'
const view={detail:false,search:false,windowId:0}
const brand='<div class="brand flex g10"><svg width="37" height="37" viewBox="0 0 40 40" fill="none" stroke="#48e2b6" stroke-width="3.2" stroke-linecap="round"><path d="M37 20A17 17 0 1 1 24.4 3.6" /><path d="M30.1 20a10.1 10.1 0 1 1-8-9.9" opacity=".78"/><path d="M20 20 34 6"/><circle cx="20" cy="20" r="4.1" fill="#48e2b6" stroke="none"/><circle cx="7" cy="10" r="3.3" fill="#48e2b6" stroke="none"/></svg>Meme 雷达</div>'
const searchHome=$('search').parentElement
const detailsHome=$('detail').parentElement
Object.assign(icons,{
 wide:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/>',
 side:'<rect x="2" y="3.5" width="20" height="17" rx="3"/><path d="M15 4v16"/>',
 expand:'<path d="M14 3h7v7M3 14v7h7M21 3l-7 7M3 21l7-7"/>',
 left:'<path d="M20 12H4m7-7-7 7 7 7"/>'
})
$('toSide').innerHTML=ic('side',16)+'浏览器侧栏'
function paintRail(rows,t){
 const rail=$('rail')
 const savedFocus=document.activeElement===query
 const scroll=$('rscroll')?.scrollTop||0
 const before=rail.dataset.view
 rail.dataset.view=view.detail&&t?'detail':'list'
 const prev=rail.dataset.view===before
 const detailView=rail.dataset.view==='detail'
 if(!detailView)view.detail=false
 searchHome.prepend($('search'))
 detailsHome.append($('detail'))
 const open=`<div class="rt flex">${brand}<span class="sim">模拟数据</span><div class="grow"></div>
 <button class="railicon ${view.search?'popped':''}" data-act="search" title="搜索代币" aria-label="搜索代币">${ic('search',17)}</button>
 <button class="railicon" data-act="mode" title="展开完整面板" aria-label="展开完整面板">${ic('expand',16)}</button></div>
 <div id="railSearch" ${view.search||query.value?'':'hidden'}></div>`
 const bottom=`<div class="rfoot"><button data-act="mode">${ic('wide',16)}打开完整面板${ic('arise',15)}</button></div>`
 const picker=`<div class="rfilter"><div class="flex between"><button class="picker" data-act="groups">${ic('groups',15)}${state.groups.length} 个群${ic('chevron',13)}</button>
 <div class="time flex">${[5,15,60].map(m=>`<button class="${choose(state.mins,m)}" data-act="mins" data-v="${m}">${m===60?'1 小时':m+' 分钟'}</button>`).join('')}</div></div></div>
 <div class="rnav flex">${tabs.map((label,i)=>`<button class="${choose(state.tab,i)}" data-act="tab" data-v="${i}">${label}${i===state.tab?`<span class="count">${rows.length}</span>`:''}</button>`).join('')}</div>
 <div class="rchains flex">${networks.map((n,i)=>`<button class="${choose(state.chain,n)}" data-act="chain" data-v="${i}">${i?network(n,14):''}${n}</button>`).join('')}<span class="grow"></span><button class="railicon" data-act="explain" title="查看热度算法" aria-label="查看热度算法">${ic('info',15)}</button></div>`
 const head=`<div class="rhead"><span>代币 / 讨论范围</span><span class="mid">提及趋势</span>${['mentions','heat'].map((k,i)=>`<button data-act="sort" data-v="${k}" class="${state.sort===k?'up':''}">${['提及','热度'][i]}${state.sort===k?`<span style="transform:rotate(${state.sign===1?180:0}deg)">${ic('sort',11)}</span>`:''}</button>`).join('')}</div>`
 const list=rows.map(x=>{
  const hue=sum(x.trend.slice(-3))>=sum(x.trend.slice(-6,-3))?'#48d9b5':'#ff7b91'
  return `<button class="rtable ${state.id===x.id?'mark':''}" data-act="select" data-v="${x.id}" title="${x.symbol} · ${x.ca} · ${x.chain}"><div class="ritem flex">${avatar(x)}<div><span class="name flex g6">${x.symbol}${x.isNew?'<em class="new">新</em>':''}${state.stars.includes(x.id)?'<span class="starred">'+ic('star',11)+'</span>':''}</span>
  <small>${x.people} 账号 · ${x.rooms} 群</small></div></div><span class="mid">${spark(x.trend,hue,'side'+x.id,72,27)}</span><span class="mcount">${x.mentions}</span><b class="heatnum" style="color:${x.heat>=70?'#48e2b6':x.heat>=50?'#76caff':'#9cabc0'}">${x.heat}</b></button>`
 }).join('')
 const body=detailView?`<div class="railback flex between"><button class="smallBtn" data-act="back">${ic('left',15)}返回列表</button>${state.groups.length} 个群 · 近 ${state.mins} 分钟</div>
 <div class="rscroll" id="rscroll"><aside id="railDetail"></aside></div>`:
 picker+head+`<div class="rscroll" id="rscroll">${list||'<div class="empty">当前范围内暂无匹配的代币<button data-act="reset">恢复默认视图</button></div>'}</div>`
 rail.innerHTML=open+body+bottom
 if(detailView){
  $('railDetail').replaceWith($('detail'))
  $('detail').querySelector('.coinInfo').insertAdjacentHTML('afterend',`<div class="railsummary flex">${[['热度',t.heat],['提及',t.mentions],['账号',t.people],['来源群',t.rooms]].map(([label,value])=>`<div><b>${value}</b>${label}</div>`).join('')}</div>`)
 }
 $('railSearch').append($('search'))
 if(savedFocus)query.focus()
 if(prev)$('rscroll').scrollTop=scroll
 if(!prev&&!detailView)rail.querySelector('.mark')?.scrollIntoView({block:'nearest'})
}
function sync(){
 if(isChrome)chrome.storage.session.set({selection:{...state,word:query.value}})
}
function applyPending(value){
 if(!value)return
 const {word,...selection}=value
 if(JSON.stringify({...state,word:query.value})===JSON.stringify(value))return
 Object.assign(state,selection)
 query.value=word
 render()
}
async function switchMode(){
 if(isChrome){
  if(side()){
   const tab=await chrome.tabs.create({url:chrome.runtime.getURL('wide.html'),active:false,windowId:view.windowId})
   follow.dashboard=tab.id
   return chrome.tabs.update(tab.id,{active:true})
  }
  return chrome.sidePanel.open({windowId:view.windowId})
 }
 const wide=side()
 searchHome.prepend($('search'))
 detailsHome.append($('detail'))
 document.body.dataset.mode=wide?'wide':'demo'
 $('rail').innerHTML=''
 window.scrollTo(0,0)
 render()
}
async function start(){
 if(isChrome){
  view.windowId=(await chrome.windows.getCurrent()).id
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session'&&changes.selection)applyPending(changes.selection.newValue)
  })
  const stored=await chrome.storage.session.get('selection')
  applyPending(stored.selection)
 }
 await startFollow()
 render()
}

start()