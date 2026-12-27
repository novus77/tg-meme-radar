from pathlib import Path
import json,sys,time,subprocess,hashlib,re
root=Path(__file__).resolve().parent/'raw'
rank='https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/pulse/rank/list/ai'
def grab(file,url,body=None):
 if file.exists():return json.loads(file.read_text())
 args=['curl','-sS','--max-time','12','-w','%{http_code}',url]
 if body:args+=['-H','Content-Type: application/json','-d',json.dumps(body)]
 r=subprocess.run(args,capture_output=True)
 code=r.stdout[-3:].decode()
 print(file.name,code,flush=True)
 with (root/'requests.log').open('a') as f:print(int(time.time()),file.name,code,url,body,file=f)
 if code=='429':time.sleep(61)
 if code=='200':
  try:d=json.loads(r.stdout[:-3])
  except ValueError:return {}
  file.write_bytes(r.stdout[:-3])
  return d
 return {}
if __name__=='__main__' and '--public' in sys.argv:
 for i in range(2,11):
  file=root/('eth%d.json'%i)
  a=grab(file,'https://api.geckoterminal.com/api/v2/networks/eth/new_pools?page='+str(i))
  if len({x['relationships']['base_token']['data']['id'] for p in root.glob('eth[0-9]*.json') for x in json.loads(p.read_text())['data']})>=115:break
  time.sleep(7)
