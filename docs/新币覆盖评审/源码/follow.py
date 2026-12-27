# Read local files only. Do not alter the signed review snapshot.
from pathlib import Path
import json,csv,io,time,re,datetime
root=Path('raw')
def stamp(t):return datetime.datetime.fromtimestamp(t,datetime.timezone(datetime.timedelta(hours=8))).isoformat(timespec='seconds')
def save(name,rows):
 f=Path('..')/name
 with f.with_suffix('.tmp').open('w',encoding='utf-8-sig',newline='') as o:
  w=csv.writer(o); w.writerows(rows)
 f.with_suffix('.tmp').replace(f)
def export():
 proof={}
 for f in root.glob('*proof.jsonl'):
  for l in f.read_text().splitlines():
   try:d=json.loads(l)
   except ValueError:continue
   proof[(d['chain'],d['ca'])]=d
 data=[['采样轮次','采集时间','链','合约','发现渠道','平台编号或DEX','渠道时间原值','最近一次抽查','协议识别','状态','读数百分比','估算','部署区块','最终性','备注']]
 for row in json.load(open('data.json')):
  key=row['chain'],row['ca'];x=proof.get(key,{});r=x.get('result',{});s=r.get('sale',{});v=s.get('data') or {};m=r.get('moment') or {}
  data.append([0,row['observed'],*key,row['kind'],row['venue'] or row['hint'],row['stamp'],stamp(x['at']/1000) if x else '',v.get('platform'),v.get('stage') or s.get('state') or m.get('proof'),v.get('progressPct'),v.get('estimate'),m.get('blockNumber'),m.get('finality'),r.get('reason') or s.get('reason')])
 for p in sorted(root.glob('hours/*/*.json')):
  for x in json.load(p.open()).get('data') or []:
   if p.stem=='eth1':
    ca=x['relationships']['base_token']['data']['id'][4:].lower()
    chain,kind,code,t='ethereum','池创建',x['relationships']['dex']['data']['id'],x['attributes']['pool_created_at']
   else:
    if str(x.get('chainId'))!=p.stem:continue
    chain={'CT_501':'solana','56':'bsc','1':'ethereum'}[p.stem]
    ca=x['contractAddress'] if chain=='solana' else x['contractAddress'].lower()
    kind,code,t='平台创建',x.get('protocol'),x.get('createTime')
   if not re.fullmatch('[1-9A-HJ-NP-Za-km-z]{32,44}' if chain=='solana' else '0x[a-f0-9]{40}',ca):continue
   data.append([int(p.parent.name),stamp(p.stat().st_mtime),chain,ca,kind,str(code) if re.fullmatch('[a-zA-Z0-9_-]+',str(code)) else '',t,'','','','','','','','仅渠道观察'])
 save('滚动采样.csv',data)
end=(root/'CT_501.json').stat().st_mtime+72*3600+600
while time.time()<end:
 export();time.sleep(60 if len(list(root.glob('hours/*')))<2 else 600)
export()
