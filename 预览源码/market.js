function drawMarket(id=0){
 const t=data[id]
 const scale=Number(t.price)*1e6/1284
 Object.assign(icons,{
  arrowR:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
  refresh:'<path d="M20 6v6h-6m5-1a8 8 0 1 0-1 6"/>',
  settings:'<path d="M3 6h10m4 0h4M3 18h4m4 0h10"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="18" r="2"/>',
  puzzle:'<path d="M3 4h6a3 3 0 1 1 6 0h5v5a3 3 0 1 1 0 6v5h-6a3 3 0 1 0-6 0H3v-5a3 3 0 1 0 0-6z"/>',
  candle:'<path d="M6 2v4m0 11v5M17 2v8m0 9v3"/><rect x="3" y="6" width="6" height="11" rx="1"/><rect x="14" y="10" width="6" height="9" rx="1"/>'
 })
 $('browserMock').innerHTML=ic('left',19)+ic('arrowR',19)+ic('refresh',19)+`<div class="address flex">${ic('settings',15)}<b>${id?"dexscreener.com":"gmgn.ai"}</b><span class="weak">${id?"/bsc/示例交易池":"/sol/token/"+t.ca}</span><span class="grow"></span>${ic('star',16)}</div><div class="browserIcon">${brand}</div>${ic('puzzle',19)}<span class="cut"></span><div class="browserUser">M</div>`
 const close=[732,741,769,756,761,792,811,794,805,789,782,805,828,822,860,870,892,877,865,841,824,837,845,834,815,814,835,858,879,854,865,893,933,960,987,946,977,1001,1039,1058,1040,1029,1004,980,965,985,964,953,942,933,948,970,955,971,989,1004,1029,1052,1031,1049,1028,1019,1024,1061,1095,1071,1087,1143,1152,1181,1160,1153,1135,1113,1124,1098,1111,1092,1099,1154,1201,1178,1247,1284]
 if(id)close.splice(0,close.length,...close.map((v,i)=>i<43?735:Math.round(782+(v-950)*1.5)))
 if(id){close[close.length-1]=1284;close[close.length-6]=1033}
 const hue=i=>close[i]>=(close[i-1]||745)?'#36c69f':'#f16a7d'
 const x=i=>14+i*10.2
 const y=p=>14+(1400-p)*.49
 const grid=range(8).map(i=>`<line x1="0" y1="${y(1400-i*100)}" x2="899" y2="${y(1400-i*100)}"/><text x="912" y="${y(1400-i*100)+4}" stroke="none" fill="#8394aa" font-size="11">${i===1?'':((1400-i*100)*scale/1e6).toFixed(6)}</text>`).join('')+range(9).map(i=>`<line x1="${x(3+i*10)}" y1="0" x2="${x(3+i*10)}" y2="436"/><text x="${x(3+i*10)}" y="458" text-anchor="middle" stroke="none" fill="#8394aa" font-size="11">${time(40+i*10)}</text>`).join('')
 const bars=close.map((v,i)=>{
  if(id&&i<42)return ""
  const pre=close[i-1]||745
  const high=Math.min(y(v),y(pre)),low=Math.max(y(v),y(pre))
  const size=6+Math.abs(v-pre)*.72+(i*13)%18
  return `<g fill="${hue(i)}"><path d="M${x(i)} ${high-2-i*17%12}V${low+3+i*47%14}" stroke="${hue(i)}" stroke-width="1.35"/><rect x="${x(i)-3.55}" y="${high}" width="7.1" height="${Math.max(2,low-high)}" rx=".6"/><rect x="${x(i)-3.7}" y="${436-size}" width="7.4" height="${size}" opacity=".56"/></g>`
 }).join('')
 const moving=n=>close.map((v,i)=>sum(close.slice(Math.max(0,i+1-n),i+1))/Math.min(i+1,n))
 const series=[['#ffc474',7],['#a597ec',20]]
 const ma=series.map(([color,n])=>`<polyline points="${moving(n).map((v,i)=>x(i)+','+y(v)).slice(id?42:0).join(' ')}" stroke="${color}" fill="none" stroke-linejoin="round" stroke-width="1.45" opacity=".9"/>`).join('')
 const quote=(v)=>'$'+(v*scale/1e6).toFixed(6)
 
 const trades=[['16:29:57',1,1284,1842.20,'B6f1…n1cd'],['16:29:53',0,1281,286.46,'G1j4…7bxv'],['16:29:49',1,1283,502.39,'2tPF…RGty'],['16:29:41',1,1277,1160.53,'CevF…VVAr']]
 $('scene').innerHTML=`<div class="mast flex">${avatar(t,false)}<div><div class="flex g8"><b>${t.symbol}</b><span class="muted">/ ${id?"BNB":"SOL"}</span></div><div class="muted flex g6">${network(t.chain,13)} ${t.chain} &nbsp; <span class="mono">${t.ca}</span></div></div><div class="sep"></div>
 <div><div class="ticker"><b class="ticker">${money(t.price)}</b></div><div class="priceDelta up">+${t.change}% <small class="weak"> · 5 分钟</small></div></div>
 <div class="marketNums">${[['市值',money(t.cap)],['流动性',money(t.liq)],['1 小时成交额',money(t.vol)],['主池池龄',t.age]].map(([l,n])=>`<div><span class="muted">${l}</span><b>${n}</b></div>`).join('')}</div></div>
 <div class="marketTools flex">${ic('candle',17)}<span class="cut"></span><span class="active">1 分钟</span><span>5 分钟</span><span>15 分钟</span><span>1 小时</span><span class="squish">4 小时</span><span class="cut squish"></span><span class="flex g6 squish">${ic('pulse',16)} 技术指标</span><span class="grow"></span><span class="sim flex g6">模拟看盘页 · 仅作背景</span></div>
 <div class="chartbox"><div class="series flex"><b>${t.symbol} / USD</b>${series.map(([c,n])=>`<span style="color:${c}">MA${n} &nbsp; ${quote(moving(n).at(-1))}</span>`).join('')}<span class="grow"></span><small class="squish">价格 · 美元</small></div>
 <div class="candles"><svg viewBox="0 0 972 470" preserveAspectRatio="none"><g stroke="#1d2834" stroke-width=".9">${grid}</g>${bars}${ma}<text y="385" fill="#7990a8" font-size="11">成交量</text>
 <path d="M0 ${y(1284)}H901" stroke="#3ac9a1" stroke-dasharray="3 4" opacity=".8"/><rect x="901" y="${y(1284)-11}" width="71" height="22" fill="#3accac" rx="3"/><text x="937" y="${y(1284)+4}" fill="#071d1a" font-size="11.5" font-weight="600" text-anchor="middle">${t.price}</text>
 </svg></div></div>
 <div class="marketFoot"><div class="mTabs flex"><b>最近成交</b><span>持币分布</span><span>交易池</span><span class="grow"></span><small class="weak">UTC+8</small></div>
 <div class="mRow labels"><span>时间</span><span>方向</span><span>价格</span><span>数量</span><span>成交额</span><span>钱包</span></div>
 ${trades.map(([stamp,buy,price,total,wallet])=>`<div class="mRow"><span class="muted">${stamp}</span><span class="${buy?'up':'down'}">${buy?'买入':'卖出'}</span><span class="${buy?'up':'down'}">${quote(price)}</span><span>${Math.round(total*1e6/price/scale).toLocaleString('en-US')}</span><span>$${total.toLocaleString('en-US',{minimumFractionDigits:2})}</span><span class="mono muted">${wallet}</span></div>`).join('')}</div>`
}

function changeDemo(id){
  follow.demo=id
  drawMarket(id)
  const t=data[id]
  if(!follow.enabled)return paintFollow()
  closeModal()
  const hit=metrics(t,events.filter(e=>state.groups.includes(e.g)))
  state.tab=0
  state.id=t.id
  if(state.chain!=='全部链')state.chain=t.chain
  view.detail=hit.mentions>0
  view.search=false
  query.value=''
  render()
  if($('rscroll'))$('rscroll').scrollTop=0
}
function demoSummary(){
  const t=data[follow.demo]
  const rows=events.filter(e=>e.id===t.id&&state.groups.includes(e.g))
  const first=rows[0]
  const info=metrics(t,rows)
  const change=info.mentions-info.prev.length
  const tabs=[0,1].map(i=>`<button data-act="link-sample" data-v="${i}" class="${i===t.id?'selected':''}">${avatar(data[i],false)}${data[i].symbol}</button>`).join('')
  const capture=first?`首见 <b>${time(first.m)} · ${groups[first.g]}</b>　市值 <b>${t.id?'$316K':'$682K'}</b>`:'所选群聊没有该 CA 的提及记录'
  return `<div class="sampleTabs"><span class="weak">模拟切页</span>${tabs}</div>${follow.enabled?`<div class="sampleFirst"><span>${capture}</span><span class="${change>=0?'up':'down'}">${info.mentions?'近 15 分钟 '+info.mentions+' 次 · '+(change>0?'升温':change<0?'降温':'持平'):'当前时段未提及'}</span>${info.mentions&&(!view.detail||state.id!==t.id)?'<button class="smallBtn up" data-act="link-locate">定位当前币 →</button>':''}</div>`.replace('近 15 分钟','近 '+state.mins+' 分钟'):''}`
}
