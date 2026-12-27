from pathlib import Path
import csv,datetime,json,hashlib,re,collections,io
root=Path('raw')
def date(t):return datetime.datetime.fromtimestamp(t,datetime.timezone(datetime.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S') if t else ''
def read(p):return json.loads(p.read_text())['data']
proof={}
for f in root.glob('*proof.jsonl'):
 for l in f.read_text().splitlines():
  try:x=json.loads(l)
  except ValueError:continue
  proof[(x['chain'],x['ca'])]=x
out=[];seen=set()
def add(chain,ca,sym,label,stamp,kind,file,raw='',pool='',venue=''):
 if not re.fullmatch('[1-9A-HJ-NP-Za-km-z]{32,44}' if chain=='solana' else '0x[a-f0-9]{40}',ca) or (chain,ca) in seen:return
 seen.add((chain,ca))
 x=proof.get((chain,ca),{});r=x.get('result',{});m=r.get('moment') or {};s=r.get('sale',{}).get('data') or {}
 stage={'active':'发行中','complete':'曲线完成','migrated':'已迁移','direct':'直接建池','scheduled':'待开售','staged':'准备中','unknown':'未识别'}.get(s.get('stage'))
 state='未抽查' if not x else stage or ('合约部署' if m.get('proof')=='receipt' else '仅索引线索' if m else '请求失败' if r.get('reason')=='request_failed' or r.get('sale',{}).get('state')=='error' else '未核验')
 pct=s.get('progressPct')
 ratio='' if pct==None else '<0.01%' if 0<pct<0.01 else '%.2f%%'%pct
 urls={'solana':'https://solscan.io/token/','bsc':'https://bscscan.com/token/','ethereum':'https://etherscan.io/address/'}
 out.append(dict(chain=chain,ca=ca,symbol=str(sym or '—')[:42],hint=label,observed=date(file.stat().st_mtime),kind=kind,stamp=stamp,raw=str(raw) if raw!=None else '',pool=pool,venue=venue,state=state,platform=s.get('platform',''),basis=('已售占比 · 估算' if s.get('estimate') else '已售占比' if s.get('progressBasis')=='sold' else '协议进度') if ratio else '',ratio=ratio,checked=date(x.get('at',0)/1000),deployment=date(m.get('atMs',0)/1000) if m.get('proof')=='receipt' else '',finality=m.get('finality',''),block=m.get('blockNumber',''),tx=m.get('txHash',''),url=urls[chain]+ca))
for chain,id in [('solana','CT_501'),('bsc','56')]:
 f=root/(id+'.json')
 for x in read(f):
  if x['chainId']!=id:continue
  ca=x['contractAddress']
  add(chain,ca if chain=='solana' else ca.lower(),x.get('symbol'),{1001:'Pump.fun',2001:'Four.meme',2002:'Flap'}.get(x['protocol'],'协议 '+str(x['protocol'])),date(x['createTime']/1000),'平台创建',f,x.get('progress'))
for i in range(1,11):
 f=root/('eth%d.json'%i)
 if not f.exists():continue
 for x in read(f):
  if sum(r['chain']=='ethereum' for r in out)>=100:break
  a=x['attributes'];b=x['relationships']
  add('ethereum',b['base_token']['data']['id'][4:].lower(),a['name'].split(' / ')[0],'发行待确认',date(datetime.datetime.fromisoformat(a['pool_created_at'].replace('Z','+00:00')).timestamp()),'新池创建',f,pool=a['address'],venue=b['dex']['data']['id'])
def safe(v):return "'"+v if isinstance(v,str) and v.lstrip().startswith(('=','+','-','@')) else v
with open('../三链样本.csv','w',encoding='utf-8-sig',newline='') as fp:
 w=csv.writer(fp); w.writerow('链 合约 代币 渠道标签 采集时间 时间口径 参考时间 平台进度原值 池地址 DEX 抽查状态 链上平台 指标 读数 核验时间 部署时间 最终性 区块 交易 核查链接'.split())
 for x in out:w.writerow(map(safe,x.values()))
Path('data.json').write_text(json.dumps(out,ensure_ascii=False))
for c in ['solana','bsc','ethereum']:
 a=[r for r in out if r['chain']==c]
 print(c,len(a),collections.Counter(r['hint'] for r in a),collections.Counter(r['state'] for r in a))
