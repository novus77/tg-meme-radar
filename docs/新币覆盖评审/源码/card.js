let phase=0,raised=6250,auto14=false,index14=0
const modes=[
[0,'Pump.fun','发行中','已售代币占比',6250,'500 万 / 800 万枚','剩余 300 万枚','发行时可售 800 万枚，剩余 300 万枚。只计算真实可售量。'],
[6,'Four.meme','发行中','已售代币占比',6000,'600 万 / 1,000 万枚','剩余 400 万枚','两种指标使用不同分母。卖出时，两项数值都可能下降。'],
[1,'Flap','发行中','协议进度',8124,'合约直接返回','按协议精度换算','合约定点数除以比例基数。没有可靠的资金目标，不反推待募集额。'],
[2,'Pump.fun','无外盘','已售代币占比',2106,'168.48 万 / 800 万枚','暂未收录','曲线已核验，无主交易池和外部报价，发行进度仍可单独读取。'],
[8,'Pump.fun','卖出回落','已售代币占比',5450,'436 万 / 800 万枚','较上次 −8.00 pp','卖出使可售余额增加，读数从 62.50% 回落至 54.50%。'],
[6,'Four.meme','等待迁移','迁移目标进度',10000,'20 / 20 BNB','目标已达','已达到募集目标，仍需迁移事件或等价状态确认。'],
[3,'Pump.fun','已迁移','',null,'','','迁移事件已确认，停止刷新内盘。开售时间保持不变。'],
[7,'Flap','直接建池','',null,'','','已核对 Pool Launch 注册记录，内盘不适用。'],
[5,'发行平台待确认','已发现主池','',null,'','','只有交易池记录，无法推断发行方式或迁移状态。'],
[0,'Pump.fun','读数过期','上次已售占比',6420,'上次成功 · 58 秒前','节点限流','已超过 45 秒。保留最后一次成功值，不计入实时覆盖。'],
[1,'Flap','来源分歧','协议进度',8124,'链上 81.24%','平台参考 72.48%','相同口径相差 8.76 个百分点，采用链上值，等待复核。'],
[4,'Doppler','拍卖中','最低募集达成率',12000,'24 / 20 ETH','最低目标已达','模拟拍卖。提前结束上限 40 ETH，达到最低额仍可交易。正式环境未开放。'],
[2,'Raydium LaunchLab','候选预览','迁移目标进度',7500,'18 / 24 SOL','还差 6 SOL','候选协议示例，目标按发行实例读取。暂未接入正式服务。'],
[8,'Meteora DBC','候选预览','迁移目标进度',4800,'24 / 50 SOL','还差 26 SOL','候选协议示例，以实例配置为准。暂未接入正式服务。'],
[6,'Four.meme','缺少分母','',null,'','','已识别发行平台。发行目标待核验，暂不显示比例。']
]
const names14=['Pump.fun','Four 双目标','Flap','暂无外盘','卖出回落','等待迁移','已迁移','直接建池','未知平台','读数过期','来源分歧','拍卖达标','LaunchLab','Meteora DBC','缺少分母']
const isEth=j=>tokens[j]?.chain==='eth'
const phaseFor=j=>modes.findIndex(a=>a[0]===j)
function choosePhase(){modal('切换发行场景','<div class="phases">'+modes.map(([j,p,s,b],i)=>'<button data-phase="'+i+'" class="'+(i===phase?'chosenPhase':'')+'"><strong>'+names14[i]+'</strong><small>'+choices.chain[tokens[j].chain]+' · '+s+'</small></button>').join('')+'</div>','','reviewPop')}
function setPhase(i){
 auto14=false;phase=i;raised=modes[i][4]??0
 if(pop.open)closePop()
 marketVersion='next'
 if(typeof paint==='function'){if(pinned&&selected!==modes[i][0])pinned=false;pick(modes[i][0],'manual')}
 else detail(modes[i][0])
}
function phaseTabs(j){return '<div class="phaseBar"><button data-demo="choose">模拟场景 · '+names14[phase]+icon('down',14)+'</button><button data-demo="samples">实采样本 '+icon('right',13)+'</button></div>'}
const per=n=>(n/100).toFixed(2)+'%'
function coverageCard(j,m){
 const [,p,s,b,r,left,right,note]=modes[phase],warn=[8,9,10,14].includes(phase),tick=phase===0||phase===4
 const tag=tick&&raised===10000?'等待迁移':phase===4?'发行中':s
 const status=auto14?'模拟回放':phase===9?'已过期':phase===10?'待复核':phase===8||phase===14?'待核验':phase>=11?'模拟预览':phase===6||phase===7?'已确认':'实时 · 3 秒前'
 const n=tick?raised:r
 const line=(label,v,l,h,second=false)=>`<div class="fundbar"><button data-demo="calc">${label} ${icon('info',13)}</button><b>${per(v)}</b></div><div class="track"><i style="width:${Math.min(100,v/100)}%"></i></div><div class="how"><span>${l}</span><span>${h}</span></div>`
 const scale=v=>+(v*0.08).toFixed(2)
 const num=r===null?'<p class="why">'+note+'</p>':line(b,n,tick?scale(n)+' 万 / 800 万枚':left,tick?'剩余 '+scale(10000-n)+' 万枚':right)+(phase===1?line('迁移目标进度',4000,'8 / 20 BNB','还差 12 BNB',true):'')
 const when=phase===8?'合约部署':phase===11?'约定开售':'平台创建'
 return `<section class="ethIssue"><div class="between"><h3>发行与持有</h3><button class="textLink" data-demo="source">来源与时间 ${icon('right',14)}</button></div>
 <div class="launchHero c14 ${warn?'amber':''}"><div class="between"><strong>${p}</strong><span class="phaseTag ${warn?'gold':phase===6?'mint':'sky'}">${tag}</span></div>${num}
 <div class="foot14"><span>${status}</span>${tick?'<button data-demo="play">'+(auto14?'暂停回放':'▶ 回放')+'</button>':''}<button data-demo="${tick?'calc':phase===9?'retry':'source'}">${tick?'模拟买卖':phase===9?'重新核验':'查看依据'} ›</button></div></div>
 <div class="ethMeta"><button data-demo="source">${when} ›<strong>${phase===8?'2 天前':'12 分钟前'}</strong><small>${phase===8?'12-14 14:24:20':'14:24:20'} · 示例</small></button><div>持币地址<strong>${m.holders==null?'—':commas(m.holders)}</strong><small>更新 14:36:08</small></div></div></section>`
}
function proof(){
 const [j,p,s,b,r,l,h,note]=modes[phase]
 const sol=tokens[j].chain==='sol'
 const rows=[['公链',choices.chain[tokens[j].chain],tokens[j].short],['证据',p,phase===8?'池创建记录':phase===7?'Pool Launch 注册':phase===6?'迁移事件':phase===11?'动态拍卖 · 假设场景':sol?'曲线账户':'合约状态'],[sol?'Slot':'区块',sol?'389,507,612':isEth(j)?'26,640,588':'77,892,153','模拟高度'],['最后读取',phase===9?'14:35:22':'14:36:17',phase===9?'读数已过期':'上海时间']]
 modal('来源与时间','<div class="proof"><b>'+tokens[j].sym+' · 模拟数据</b><p class="explain">'+([0,4].includes(phase)?'发行时可售 800 万枚，当前已售 '+(raised*.08).toFixed(2)+' 万枚。达到目标后仍要核对迁移事件。':note)+'</p><div class="timeline">'+rows.map(([k,v,t])=>'<div><b>'+k+'</b><time>'+v+'</time><small>'+t+'</small></div>').join('')+'</div><p>实际开售时间待核验。群内首次发现单独统计。</p></div>','','reviewPop')
}
function calc14(){
 const tick=[0,4].includes(phase)
 const [,p,s,b,r,l,h,note]=modes[phase]
 modal(tick?'模拟买入与卖出':b,'<div class="proof"><b>'+p+' · '+b+'</b><p class="explain">'+(tick?'拖动滑块改变已售数量。卖出时，进度可以回落。':note)+'</p>'+(tick?`<div class="dial"><strong id="val14"></strong><input aria-label="已售比例" type="range" min="0" max="10000" step="10" value="${raised}" id="range14"><div class="between"><small>卖出</small><small>买入</small></div><p id="equ14"></p><button class="apply14" data-demo="apply">应用到当前示例</button></div>`:'<p>'+l+' · '+per(r)+'</p>'+(phase===1?'<p>8 ÷ 20 BNB = 40.00% · 迁移目标</p>':''))+'</div>','','reviewPop')
 if(tick){const input=$('#range14');input.oninput=()=>{$('#val14').textContent=per(+input.value);$('#equ14').textContent=+(input.value*.08).toFixed(2)+' 万枚 ÷ 800 万枚'+(+input.value===10000?' · 目标已达，等待迁移':'')};input.oninput()}
}
function samples14(){
 modal('三链实采 · 冻结快照','<div class="proof"><p class="explain">仅查看公开采样，不影响热度榜。ETH 新池不等于新发行。</p><div id="s14"></div><div id="list14"></div></div>','','reviewPop')
 function render(c){
 const subset=real14.filter(x=>x.chain===c)
 $('#s14').innerHTML=['solana','bsc','ethereum'].map((v,i)=>'<button class="'+(v===c?'on':'')+'" data-net="'+v+'">'+['Solana','BSC','ETH'][i]+' · '+real14.filter(x=>x.chain===v).length+'</button>').join('')
 $('#list14').innerHTML=subset.map(x=>`<details><summary><b>${clean(x.symbol)}</b><span>${clean(x.platform||x.hint)} · ${x.ratio||x.state}</span></summary><small>${clean(x.ca)}<br>${x.kind}　${x.stamp}<br>采集　${x.observed}<br>${x.state}　${x.basis} ${x.ratio} ${x.deployment} ${x.finality}<br>${x.checked?'链上抽查　'+x.checked:'尚无链上读数'}</small></details>`).join('')
 $('#s14').onclick=e=>{if(e.target.dataset.net)render(e.target.dataset.net)}
 }
 render(({sol:'solana',bsc:'bsc',eth:'ethereum'})[tokens[selected].chain])
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-demo],[data-phase]')
 if(!b)return
 e.stopImmediatePropagation()
 if(b.hasAttribute('data-phase'))return setPhase(+b.dataset.phase)
 const a=b.dataset.demo
 if(a==='choose')return choosePhase()
 if(a==='source')return proof()
 if(a==='samples')return samples14()
 if(a==='calc')return calc14()
 if(a==='play'){auto14=!auto14;index14=0;return update14()}
 if(a==='retry'){setPhase(0);toast('模拟核验完成');return}
 if(a==='apply'){auto14=false;raised=+$('#range14').value;closePop();if(typeof paint==='function')paint(false);else detail(selected)}
},true)

function update14(){
 const el=document.querySelector('.c14')
 if(el&&[0,4].includes(phase))el.closest('.ethIssue').outerHTML=coverageCard(selected,marketOf(selected))
}
setInterval(()=>{
 if(!auto14||pop.open||![0,4].includes(phase)||!document.querySelector('.c14'))return
 const seq=[6860,7420,5450,8390,9650,10000]
 raised=seq[index14++];if(index14===seq.length)auto14=false
 update14()
},2400)
