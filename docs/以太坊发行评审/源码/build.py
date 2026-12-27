from pathlib import Path
import json
base=Path('../../代币数据评审/Chrome侧栏-升级原型.html').read_text()
prefix,raw=base.split('const payload=',1)
line,tail=raw.split('\n',1)
d=json.loads(line)
d['base']+='\n'+Path('launch.css').read_text()
c=d['common']
c=c.replace("radar.token.demo.prefs","radar.eth.demo13.prefs").replace("current:'现版', next:'升级版'","current:'1.2', next:'1.3'").replace("const initial = presets.find(p=>p.key===raw)?.j","const initial = 4").replace("const next = marketVersion==='next'","const next = true")
c=c.replace('return sampleTabs(j)+(next?identity:current)+chatBlock(j)+quoteBlock(t,m)+launch+',"""if(isEth(j))return phaseTabs(j)+identity+(marketVersion==='next'?ethIssue(j,m):issuance(j,m))+chatBlock(j)+quoteBlock(t,m)+'<div id="tradeBlock">'+trading(j,m)+'</div><div id="mentions">'+mentions(j)+'</div>'+links
  return sampleTabs(j)+(next?identity:current)+chatBlock(j)+quoteBlock(t,m)+launch+""")
c=c.replace('function marketOf(j) {',"""function marketOf(j) {
 if(isEth(j)&&marketVersion==='next'&&phase===2)return {...examplesByCoin[4],warning:'尚未开售',baseline:null,holders:1,m5:[null,null,null,null],h1:[null,null,null,null]}
 """).replace("function showEvidence(j) {","function showEvidence(j) {if(isEth(j)&&marketVersion==='next')return proof()").replace("function saleInfo(j) {","function saleInfo(j) {if(isEth(j)&&marketVersion==='next')return proof()")
c=c.replace("const origin=m.pool?venue(t.j)+' 主池':'聚合报价'","const origin=isEth(t.j)&&marketVersion==='next'&&phase<=4?'拍卖池':m.pool?venue(t.j)+' 主池':'聚合报价'")
c=c.replace("4,'以太坊外盘','Ethereum · 已发现主池'","4,'以太坊发行','Ethereum · 多种阶段'")
c=c.replace("const j = initial ??","phase=Math.max(0,modes.findIndex((m,i)=>String(i)===raw));const j = initial ??")
d['common']=c+'\n'+Path('launch.js').read_text()+'\n'
d['frame']=d['frame'].replace('代币详情升级预览','Ethereum 发行详情 · 工作台 1.3')
d['script']=d['script'].replace('webCoin=1','webCoin=4').replace('selected=1','selected=4').replace('info:true,selected','info:true,phase,selected').replace('openDesk:selected','openDesk:selected,phase,raised').replace(' followPage(e.data.j,e.data.site)',""" if(Number.isInteger(e.data.scenario)&&modes[e.data.scenario]){
 if(pinned||!synced){toast('请先解锁并开启联动');return}
 phase=e.data.scenario;raised=phase===1?24:15
 }
 followPage(e.data.j,e.data.site)""")
d['script']=d['script'].replace("act('examples',icon('layers',16)+'切换示例','','muted')","'<button data-demo=\"choose\">发行场景</button>'")
def compose(html,css,js):return html.replace('/*STYLE*/',css).replace('/*SCRIPT*/',d['common']+'\n'+js)
Path('../工作台.html').write_text(compose(d['frame'],d['base'],d['events']))
prefix=prefix.replace('Chrome 侧栏升级预览','Ethereum 发行详情 · Chrome 1.3').replace('MEME 雷达　/　设计预览','MEME 雷达　 /　 V1.3.0').replace('Chrome 侧栏</h1>','Ethereum 发行详情</h1>').replace('选择代币模拟切换网页。锁定后，侧栏会保留当前代币。所有数据均为示例。','点右侧的「最低募集达成率」可模拟卖出和追加募集。所有链上数据均为示例。').replace('<h2>模拟网页联动','<h2>模拟网页联动').replace('<p id="state">','<h2>切换 ETH 发行场景</h2><div id="stages"></div><p id="state">').replace('</style>','''#stages{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:12px}#stages button{font-size:12px;background:var(--panel);border-radius:9px;padding:10px 0;border:1px solid var(--line)}#stages button.on,#stages button:hover{color:var(--blue);background:var(--sel);border-color:var(--blue)}article{width:336px}#coins button{min-height:45px}h2{margin-top:17px}#state{margin-bottom:0}#state+p{margin-top:4px}</style>''')
tail=tail[:tail.index('const list=')]+"""const list=[[4,'PANDU','Ethereum','#5278ef'],[1,'FROGGY','BSC · Flap','#eeb124'],[0,'SUNCAT','Solana · Pump.fun','#996fea']]
let scenario=0
const stages=['拍卖中','最低目标已达','待开售','已到期','退款中','已迁移','直接建池','仅发现主池','时间分歧','平台参考','核验受限','曲线发行中']
"""+tail[tail.index('let page='):]
tail=tail.replace("let page=1","let page=4").replace('function render(){',"""function render(){
 const picker=document.querySelector('#stages')
 picker.innerHTML=stages.map((label,i)=>'<button class="'+(i===scenario&&page===4?'on':'')+'">'+label+'</button>').join('')
 Array.from(picker.children).forEach((b,i)=>b.onclick=()=>panel.contentWindow.postMessage({site,j:4,scenario:i},'*'))
 """).replace('page=d.webCoin','scenario=d.phase;page=d.webCoin').replace(';detail(${d.openDesk})',';phase=${Number(d.phase)};raised=${Number(d.raised)};detail(${d.openDesk})')
Path('../Chrome侧栏.html').write_text(prefix+'const payload='+json.dumps(d,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')+'\n'+tail)
