const modes=[
 ['拍卖中','最低募集达成率','约定开售','12 分钟前','14:24:20','已核验拍卖合约的起始时间。实际第一笔交易可能更晚。'],
 ['最低目标已达','拍卖仍在继续','约定开售','12 分钟前','14:24:20','达到最低额后，募集量仍可回落。没有迁移记录。'],
 ['待开售','尚未开始募集','计划开售','今天 20:00','20:00:00','这是合约约定时间，尚未开售。'],
 ['已到期','结算待确认','约定开售','2 小时前','12:36:20','拍卖已到期，尚未收到结算或迁移证明。'],
 ['退款中','募集未达标','约定开售','2 小时前','12:36:20','到期未达到最低募集额，合约已确认进入退款阶段。'],
 ['已迁移','迁移已核验','开售时间','2 小时前','12:36:20','开售和迁移各有独立事件。主池切换不改变开售时间。'],
 ['直接建池','内盘不适用','合约部署','2 天前','12-14 09:18','已核验直接建池方式。部署时间无法证明首次开放交易的时间。'],
 ['仅发现主池','发行方式待确认','合约部署','2 天前','12-14 09:18','仅找到交易池和部署回执，没有证据判断是否经历内盘。'],
 ['时间分歧','开售记录不一致','开售时间','12 分钟前','14:24:20','同一开售事件相差 4 分钟。优先展示链上事件，保留平台记录供核对。'],
 ['平台参考','发行方式待确认','平台参考','约 6 小时前','08:36:20','平台仅返回参考时间。实际开售时间仍待核验。'],
 ['核验受限','等待节点恢复','开售时间','—','暂缺','节点限流，暂时无法核验。基础行情和群聊统计仍可查看。'],
 ['曲线发行中','迁移目标进度','开售时间','12 分钟前','14:24:20','演示按储备量计算的迁移目标。未指定真实发行平台。']
]
let phase=0,raised=15
const isEth=j=>tokens[j]?.chain==='eth'
const sceneName=()=>modes[phase][0]
function phaseTabs(j){
 return '<div class="phaseBar"><span><i></i>ETH · 情景预览</span><button data-demo="choose">'+sceneName()+icon('down',14)+'</button></div>'
}
function choosePhase(){
 modal('切换发行场景','<div class="phases">'+modes.map(([name,n],i)=>'<button data-phase="'+i+'" class="'+(phase===i?'chosenPhase':'')+'"><strong>'+name+'</strong><small>'+n+'</small></button>').join('')+'</div><p>同一示例代币的不同假设，所有金额、时间和链上记录均为模拟数据。</p>','scenes','reviewPop')
}
function setPhase(i){
 phase=i;raised=i===1?24:15
 if(pop.open)closePop()
 marketVersion='next'
 if(typeof paint==='function'){if(!isEth(selected))pick(4,'manual');else paint()}
 else detail(isEth(selected)?selected:4)
}
function ethIssue(j,m){
 const [name,basis,when,age,stamp,desc]=modes[phase]
 const auction=phase<=5,curve=phase===11,active=phase<2||curve
 const ratio=curve?62.5:raised*5
 const tag=phase<2?'拍卖中':phase===8?'时间分歧':phase===9?'待核验':name
 const headline=auction?'Doppler':curve?'曲线发行':phase===6?'直接建池':phase===8?'开售事件':'发行平台待确认'
 const tone=[3,4,8,9,10].includes(phase)?'gold':phase===5?'mint':'sky'
 const line=active?'<div class="fundbar"><button data-demo="calc">'+(curve?'迁移目标进度':'最低募集达成率')+icon('info',13)+'</button><b>'+ratio.toFixed(2)+'%</b></div><div class="track"><i style="width:'+Math.min(100,ratio)+'%"></i></div><div class="how"><span>'+(curve?'25 / 40 ETH':raised+' / 20 ETH')+'</span><span>'+(curve?'实际储备 / 迁移目标':raised>=20?'最低目标已达 · 尚未迁移':'距最低额还差 '+(20-raised)+' ETH')+'</span></div>':'<p class="why">'+desc+'</p>'
 return '<section class="ethIssue"><div class="between"><h3>发行与持有</h3><button class="textLink" data-demo="source">来源与时间 '+icon('right',14)+'</button></div><div class="launchHero"><div class="between"><strong>'+headline+'</strong><span class="phaseTag '+tone+'">'+tag+'</span></div>'+line+'</div><div class="ethMeta"><button data-demo="source">'+when+' '+icon('right',12)+'<strong>'+age+'</strong><small>'+stamp+(phase===10?'':phase===9?' · 参考':phase===2?' · 计划':' · 链上')+'</small></button><div>持币地址<strong>'+commas(m.holders)+'</strong><small>更新 14:36:08</small></div></div></section>'
}
function proof(){
 const [name,basis,when,age,stamp,desc]=modes[phase]
 const rows=[]
 if(![9,10].includes(phase))rows.push(['合约部署','12-14 09:18:04','创建交易回执'])
 if(phase<=5)rows.push(['平台创建','12-16 11:32:12','Airlock · 创建事件'])
 if(![6,7,9,10].includes(phase))rows.push([when,'12-16 '+stamp,[0,1,2,3,4].includes(phase)?'拍卖合约 · 起始时间':'开放交易事件'])
 if(phase===8)rows.push(['平台开售记录','12-16 14:28:20','相差 4 分钟 · 未采纳'])
 if(phase===9)rows.push(['平台参考','12-16 08:36:20','Binance Web3 · 未核验'])
 if(phase===5)rows.push(['迁移完成','12-16 13:45:32','迁移事件'])
 if(phase===4)rows.push(['退款已开启','12-16 13:37:08','未达标事件'])
 if([5,6,7,8,9,10].includes(phase))rows.push(['当前池创建',phase===5?'12-16 13:45:32':phase===8?'12-16 14:24:20':'12-16 10:05:41','Uniswap · 池记录'])
 modal('来源与时间','<div class="proof"><div class="between"><b>'+tokens[selected].sym+' · Ethereum</b><small>上海时间 · 2026 年</small></div><p class="explain">'+desc+'</p><div class="timeline">'+rows.map(([k,t,s])=>'<div class="'+(k===when?'picked':'')+'"><b>'+k+'</b><time>'+t+'</time><small>'+s+'</small></div>').join('')+'</div><details><summary>核验依据与统计范围</summary><p>主网 · Chain ID 1<br>模拟快照 · 12-16 14:36:20<br>持币地址与成交统计 · Binance Web3<br>交易范围 · 代币聚合，近 '+tradePeriods[quoteWindow]+'<br>群聊首提单独统计，不参与发行时间判断。</p></details><p>交互示例，不提供真实交易链接。</p></div>','proof','reviewPop')
}
function mathDemo(){
 const curve=phase===11
 modal(curve?'迁移目标进度':'最低募集达成率','<div class="proof"><p>'+(curve?'实际储备 25 ETH，目标 40 ETH。达到目标后仍需核对迁移事件。':'最低募集额 20 ETH，提前结束上限 40 ETH。卖出可能使募集量下降。')+'</p><div class="math">'+(curve?'25 ÷ 40 = 62.50%':'<output id="fraction"></output>')+'</div>'+(curve?'':'<label class="tune">模拟募集金额<input type="range" min="0" max="39" step="1" value="'+raised+'" id="moneyDemo"><span>0 ETH<span>39 ETH</span></span></label><p id="summaryDemo"></p><button class="apply" data-demo="apply">应用到预览</button>')+'</div>','calc','reviewPop')
 if(curve)return
 const input=$('#moneyDemo')
 input.oninput=()=>{$('#fraction').textContent=input.value+' ÷ 20 = '+(input.value*5).toFixed(2)+'%';$('#summaryDemo').textContent=input.value>=20?'已达到最低募集额，拍卖仍在继续。':'距离最低募集额还差 '+(20-input.value)+' ETH。'}
 input.oninput()
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-demo],[data-phase]')
 if(!b)return
 e.stopImmediatePropagation()
 if(b.hasAttribute('data-phase'))return setPhase(+b.dataset.phase)
 if(b.dataset.demo==='choose')return choosePhase()
 if(b.dataset.demo==='source')return proof()
 if(b.dataset.demo==='calc')return mathDemo()
 if(b.dataset.demo==='apply'){
   raised=+$('#moneyDemo').value;phase=raised>=20?1:0;closePop()
   if(typeof paint==='function')paint(false);else detail(selected)
 }
},true)
