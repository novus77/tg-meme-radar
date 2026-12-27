from collect import *
if '--public' not in sys.argv: raise SystemExit('--public')
start=int((root/'CT_501.json').stat().st_mtime)
for i in range(1,73):
 target=start+i*3600
 if time.time()>target+1800:continue
 time.sleep(max(0,target-time.time()))
 dest=root/'hours'/('%02d'%i)
 dest.mkdir(parents=True,exist_ok=True)
 for chain in ['CT_501','56','1']:
  grab(dest/(chain+'.json'),rank,dict(chainId=chain,rankType=10,limit=100))
  time.sleep(2)
 grab(dest/'eth1.json','https://api.geckoterminal.com/api/v2/networks/eth/new_pools?page=1')
