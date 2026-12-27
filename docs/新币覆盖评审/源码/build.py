import json,re
from pathlib import Path
base=Path('../../以太坊发行评审/Chrome侧栏.html').read_text()
prefix,raw=base.split('const payload=',1)
line,tail=raw.split('\n',1)
d=json.loads(line)
c=d['common'].split('const modes=[')[0]
c=c.replace('radar.eth.demo13.prefs','radar.coverage14.prefs').replace("current:'1.2', next:'1.3'","current:'1.3', next:'1.4'").replace('const initial = 4','const initial = null').replace('const j = initial ?? (Object.hasOwn(sample,raw)?sample[raw]:1)','raised=modes[phase][4]??0;const j=modes[phase][0]')
c=c.replace("if(isEth(j)&&marketVersion==='next'&&phase===2)return {...examplesByCoin[4],warning:'尚未开售',baseline:null,holders:1,m5:[null,null,null,null],h1:[null,null,null,null]}","")
c=c.replace('function detailBody(j) {','''function detailBody(j) {
 if(modes[phase]?.[0]!==j){phase=phaseFor(j);raised=modes[phase]?.[4]??0}
''').replace('if(isEth(j))return phaseTabs','if(phase>=0)return phaseTabs').replace('ethIssue(j,m)','coverageCard(j,m)').replace("if(isEth(j)&&marketVersion==='next')return proof()","if(phase>=0&&marketVersion==='next')return proof()")
c=c.replace("isEth(t.j)&&marketVersion==='next'&&phase<=4?'拍卖池':","phase===11?'拍卖池':")
c=c.replace('if(hot)return tokenRow(t,',"""if(hot)return tokenRow(t,""").replace('${coin(t.j)}${heatBar(t.heat)}',"""${coin(t.j).replace('</strong>','</strong>'+(['Pump.fun','Flap','无外盘','已迁移','Doppler · 模拟','待核验','Four.meme','直接建池','Pump.fun'][t.j]?'<span class="badge14">'+['Pump.fun','Flap','无外盘','已迁移','Doppler · 模拟','待核验','Four.meme','直接建池','Pump.fun'][t.j]+'</span>':''))}${heatBar(t.heat)}""")
c=c.replace('  selected=j\n  sheet.dataset.market',"""  selected=j
  document.querySelectorAll('.row[data-a="token"]').forEach(el=>el.classList.toggle("selected",+el.dataset.id===j))
  sheet.dataset.market""")
d['common']=c+Path('card.js').read_text()+'\nconst real14='+Path('data.json').read_text().replace('<',r'\u003c')+';\n'
d['base']+='\n'+Path('style.css').read_text()
d['frame']=d['frame'].replace('Ethereum 发行详情 · 工作台 1.3','三链新币 · 工作台 1.4')
d['script']=d['script'].replace('webCoin=4','webCoin=0').replace('selected=4','selected=0').replace('phase===1?24:15','modes[phase][4]??0').replace("['Debot','GMGN']","['Debot','GMGN','DEX Screener']").replace('phase=e.data.scenario;',"""currentPage='coin';phase=e.data.scenario;""")
d['script']=d['script'].replace("if(pinned||!synced){toast('请先解锁并开启联动');return}","if(pinned||!synced){toast('请先解锁并开启联动');return}")
prefix=prefix.replace('V1.3.0','V1.4.0').replace('Chrome 1.3','Chrome 1.4').replace('Ethereum 发行详情','三链新币与内盘进度').replace('切换 ETH 发行场景','发行场景 · 模拟').replace('点右侧的「最低募集达成率」可模拟卖出和追加募集。所有链上数据均为示例。','点「模拟买卖」观察进度回落。点「实采样本」查看三链冻结快照。其余为模拟数据。')
tail=tail[:tail.index('const list=')]+"""const list=[[0,'SUNCAT','Solana · Pump.fun','#996fea'],[6,'QUACK','BSC · Four.meme','#e9ac13'],[1,'FROGGY','BSC · Flap','#18bb9b'],[4,'PANDU','ETH · Doppler','#5278ef']]
const ids=[0,6,1,2,8,6,3,7,5,0,1,4,2,8,6]
let scenario=0
const stages="""+re.search(r'const names14=(.*)',d['common'])[1]+'\n'+tail[tail.index('let page='):]
tail=tail.replace("let page=4","let page=0").replace("i===scenario&&page===4","i===scenario&&page===ids[i]").replace('site,j:4,scenario:i','site,j:ids[i],scenario:i').replace("['Debot','GMGN']","['Debot','GMGN','DEX Screener']")
tail=tail.replace('site:domain,j}',"site:domain,j,scenario:page===j?scenario:ids.indexOf(j)}")
def compose(html,css,js):return html.replace('/*STYLE*/',css).replace('/*SCRIPT*/',d['common']+'\n'+js)
Path('../工作台.html').write_text(compose(d['frame'],d['base'],d['events']))
Path('../Chrome侧栏.html').write_text(prefix+'const payload='+json.dumps(d,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')+'\n'+tail)
Path('../样本浏览器.html').write_text(Path('explorer.html').read_text().replace('DATA14',Path('data.json').read_text().replace('<',r'\u003c')))
