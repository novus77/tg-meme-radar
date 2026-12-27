from pathlib import Path
import json,base64,struct,hashlib,zipfile
d=json.load(open('data.json'))
proof=[x for f in Path('raw').glob('*proof.jsonl') for x in map(json.loads,open(f)) if x['ca'] in {a['ca'] for a in d if a['checked']}]
assert len(proof)==68 and len({(x['chain'],x['ca']) for x in d})==300
s="""# Meme 雷达 V1.4 · 首轮公开样本与双端评审

2026-12-16 上海时间。首轮渠道快照 12:50 起，核验截点 12:58:24。使用公开 CA，未读取聊天、钱包或浏览历史。交互原型的热度、价格和买卖回放均为模拟数据，实采样本独立展示。

|来源|按链和地址去重|已抽查|现有 V1.3 读取结果|
|---|---:|---:|---|
|Solana 新发榜|100|25|23 个 Pump.fun 发行中，18 个可按当前 Global 估算，5 个缺可靠分母，另外两个为未识别协议标签|
|BSC 新发榜|100|24|15 个 Flap、9 个 Four.meme 发行中，24 个有读数。未逐块独立复算|
|Ethereum 新池基础币|100|19|14 份部署回执，13 份已最终确认、1 份待确认。另 3 份未核验、2 份请求失败|

## 样本如何产生

- [Binance Web3](https://web3.binance.com/en/meme) Pulse 新发榜，rankType 10、limit 100。Solana 平台创建字段介于 12:46:42 至 12:50:35，Pump.fun 标签 94、协议 1009 标签 5、1014 标签 1。BSC 同字段介于 12:39:16 至 12:50:25，Flap 标签 78、Four.meme 标签 22。只把这些归类视为来源提示。两个未知协议编号需另核程序关系。
- 同一新发榜 Ethereum 接口返回空数组。改用 [GeckoTerminal 新池](https://api.geckoterminal.com/api/v2/networks/eth/new_pools) 取前 100 个独立基础币。前 6 页已足够；后续第 8、9 页请求失败，不影响冻结分母。新池涵盖旧合约。14 份部署回执中，只有 4 份的部署距对应池样本采集不超过 60 分钟，其中 1 份待最终确认。其余 10 份早于一小时。不能用这 100 个地址填补 100 枚 ETH 新发行代币的验收目标。
- Solana 和 BSC 按榜单顺序在独立任务中交错抽查，调用项目 readLaunchEvidence，关闭历史搜索。ETH 经 Blockscout 定位，再用 dRPC 校验创建交易和区块。各组抽查顺序有偏，时间不同。数字只适用于本轮，不能推广为完整覆盖率。平台原始 progress 未经统一语义和量纲校验，保留原值。未测实时刷新延迟。
- 后台已启动 72 小时按小时采样，计划至 12 月 19 日 12:50 左右。首批链上抽查按预算继续，后续小时只采集新榜单和 ETH 新池第一页，滚动文件可能重复出现相同地址。任务依赖当前本机进程和网络，不保证休眠或重启后仍运行。尚未完成完整观察期、同币五时点追踪或新增协议放行验收。

## Pump.fun 缺分母样本

按现有解析器取曲线 offset 24 与 Global offset 89 的小端无符号整数。下列原始余额大于当前 Global 初始量，无法套用已售量公式。应核对创建事件、参数版本与账户布局，不将负进度改为零。原始最小单位如下。

|代币|地址|剩余量|当前 Global 初始量|
|---|---|---:|---:|
"""
for r in d:
 if r['platform']=='Pump.fun' and not r['ratio']:
  x=next(t for t in proof if t['ca']==r['ca'])
  a,b=x['tape'][0]['data']['result']['value']
  balance=struct.unpack_from('<Q',base64.b64decode(a['data'][0]),24)[0]
  initial=struct.unpack_from('<Q',base64.b64decode(b['data'][0]),89)[0]
  assert balance>initial
  s+='|%s|[%s](%s)|%s|%s|\n'%(r['symbol'],r['ca'],r['url'],balance,initial)
s+="""
## 评审入口

打开工作台或 Chrome 侧栏 HTML，选择模拟场景，再查看来源与时间。Pump.fun 示例可回放与模拟买卖。Four.meme 将已售数量和迁移募集分开。候选平台和拍卖状态仅供设计评审。打开样本浏览器按链、标签或 CA 检索。实采数据不刷新演示榜单。
"""
Path('../采样报告.md').write_text(s)
with zipfile.ZipFile('../首轮公开证据.zip','w',zipfile.ZIP_DEFLATED) as z:
 files={p.name:p.read_bytes() for p in Path('raw').glob('*.json') if p.stem in ['1','56','CT_501']+['eth'+str(i) for i in range(1,7)]}
 files['proof.jsonl']=''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in proof).encode()
 for p in ['data.json','collect.py','snapshot.py','verify.ts','raw/requests.log']:files[p]=Path(p).read_bytes()
 for name,data in files.items():z.writestr(name,data)
 z.writestr('SHA256.txt',''.join(hashlib.sha256(v).hexdigest()+'  '+k+'\n' for k,v in files.items()))
