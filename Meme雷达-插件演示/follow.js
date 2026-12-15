// 只解析用户正在查看的站点路径。组装行情请求时不保留网址参数。
function canonical(chain, address) {
  if (typeof address !== 'string') return
  if (chain === 'bsc') return /^0x[a-fA-F0-9]{40}$/.test(address) ? address.toLowerCase() : undefined
  if (chain !== 'solana' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const value = [...address].reduce((v,c)=>v*58n+BigInt(alphabet.indexOf(c)),0n)
  const bytes = value ? Math.ceil(value.toString(2).length/8) : 0
  if (address.match(/^1*/)[0].length + bytes === 32) return address
}

function tokenPage(url) {
  if (!url?.startsWith('https://')) return
  const page = new URL(url)
  if (page.origin === 'https://gmgn.ai') {
    const parts = page.pathname.match(/^\/(sol|bsc)\/token\/(?:[\w-]+_)?([A-Za-z0-9]+)\/?$/)
    if (!parts) return
    const chain = parts[1] === 'sol' ? 'solana' : 'bsc'
    const id = canonical(chain,parts[2])
    if (id) return {site:'GMGN',chain,id}
  }
  if (page.origin !== 'https://dexscreener.com') return
  const parts = page.pathname.match(/^\/(solana|bsc)\/([a-zA-Z0-9]+)\/?$/)
  if (!parts) return
  const chain = parts[1]
  // DEX Screener 的 Solana 分享链接允许小写池标识，它不是 CA。
  if (chain === 'solana' && /^[a-zA-Z1-9]{32,44}$/.test(parts[2])) return {site:'DEX Screener',chain,id:parts[2]}
  const id = canonical(chain,parts[2])
  if (id) return {site:'DEX Screener',chain,id}
}

async function resolvePage(page,signal) {
  const chain = page.chain
  const endpoint = page.site === 'GMGN' ? 'token-pairs/v1' : 'latest/dex/pairs'
  const response = await fetch('https://api.dexscreener.com/'+endpoint+'/'+chain+'/'+page.id,{
    signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store'
  })
  if (!response.ok) throw Error('行情查询失败 '+response.status)
  const body = await response.json()
  const pairs = page.site === 'GMGN' ? body : body?.pairs
  const candidates = (Array.isArray(pairs)?pairs:[]).filter(p=>{
    if (p?.chainId !== chain || !canonical(chain,p.baseToken?.address)) return false
    if (page.site === 'GMGN') return canonical(chain,p.baseToken.address) === page.id
    if (typeof p.pairAddress !== 'string') return false
    if (chain === 'bsc') return canonical(chain,p.pairAddress) === page.id
    return p.pairAddress === page.id || (page.id === page.id.toLowerCase() && p.pairAddress.toLowerCase() === page.id)
  })
  const pair = candidates.sort((a,b)=>(b.liquidity?.usd||0)-(a.liquidity?.usd||0))[0]
  if (!pair || candidates.some(p=>canonical(chain,p.baseToken.address)!==canonical(chain,pair.baseToken.address))) return
  return {ca:canonical(chain,pair.baseToken.address),symbol:String(pair.baseToken.symbol||'未知代币').slice(0,28),
    price:Number(pair.priceUsd)||null,cap:Number(pair.marketCap)||null,liq:Number(pair.liquidity?.usd)||null,
    quote:String(pair.quoteToken?.symbol||'').slice(0,20),updated:Date.now()}
}

const follow = {enabled:true, page:null, current:null, collapsed:false, demo:0, records:null, error:'', serial:0}
const followKey = ()=>'follow_'+view.windowId
const encodeText = value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const usd = value=>value>0?'$'+value.toLocaleString('en-US',{maximumSignificantDigits:6}):'—'
const stamp = at=>new Date(at).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})

async function startFollow(){
  if (!isChrome) return changeDemo(0)
  const key = followKey()
  const snapshot = await chrome.storage.session.get([key,'mentions','following'])
  follow.enabled = snapshot.following !== false
  follow.records = snapshot.mentions
  follow.current = follow.enabled ? snapshot[key] : null
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area !== 'session') return
    if (changes.mentions) follow.records=changes.mentions.newValue
    if (changes[key] && !side()) {
      follow.current=changes[key].newValue
      follow.collapsed=false
    }
    if (changes.following) {
      follow.enabled=changes.following.newValue
      follow.current=null
      follow.page=null
      follow.serial++
      follow.controller?.abort()
      if (side()&&follow.enabled) monitorPage()
    }
    if (changes.mentions||changes.following||changes[key]) paintFollow()
  })
  if (!side()) return
  chrome.tabs.onActivated.addListener(info=>{if(info.windowId===view.windowId) monitorPage()})
  chrome.tabs.onUpdated.addListener((id,change,tab)=>{
    if(tab.active&&tab.windowId===view.windowId&&(change.url||change.status)) monitorPage()
  })
  await monitorPage()
}

async function monitorPage(force=false){
  if(!follow.enabled)return
  const serial=++follow.serial
  const active=(await chrome.tabs.query({active:true,windowId:view.windowId}))[0]
  if (serial!==follow.serial) return
  // Without the broad tabs permission Chrome may omit even this extension's dashboard URL.
  if (follow.enabled && active && !active.url) {
    if (active.id===follow.dashboard && active.status==='loading') return
    const own=await chrome.runtime.getContexts({tabIds:[active.id]})
    if (serial!==follow.serial || own.some(c=>c.documentUrl===chrome.runtime.getURL('wide.html'))) return
  }
  if (follow.enabled && active?.url===chrome.runtime.getURL('wide.html')) return
  if (active?.status==='loading'&&!active.url&&!active.pendingUrl) return
  const page=follow.enabled?tokenPage(active?.url):null
  const key=page?[active.id,page.site,page.chain,page.id].join('/'):''
  if(!force && key===follow.page) return
  follow.page=key
  follow.controller?.abort()
  follow.collapsed=false
  closeModal()
  const publish=item=>{
    follow.current=item
    chrome.storage.session.set({[followKey()]:item})
    paintFollow()
  }
  if(!page) return publish(null)
  const controller=new AbortController()
  follow.controller=controller
  const base={...page,ca:page.site==='GMGN'?page.id:null}
  publish({...base,loading:true})
  const timeout=setTimeout(()=>controller.abort(),10000)
  const result=await resolvePage(page,controller.signal).then(token=>token?{...base,...token}:{...base,warning:'未查到匹配的交易池'}).catch(()=>({...base,warning:'行情请求失败，请检查网络或稍后重试'}))
  clearTimeout(timeout)
  if(follow.controller===controller&&follow.page===key&&follow.enabled)publish(result)
}

// 文件只接收已去重的提及，剔除无关字段。所有时间均带时区。
function parseRecords(input){
  const at=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN
  const from=at(input?.from), end=at(input?.asOf)
  if(!(from<end)||!Array.isArray(input?.mentions))throw Error('请检查 from、asOf 和 mentions')
  const rows=input.mentions.map((m,index)=>{
    const ca=canonical(m?.chain,m?.ca)
    const when=at(m?.at)
    if(!ca||!(when>=from&&when<=end)||typeof m.group!=='string'||!m.group.trim()||
       typeof m.account!=='string'||!m.account.trim()||
       (m.marketCap!=null&&!(Number.isFinite(m.marketCap)&&m.marketCap>0))) throw Error('第 '+(index+1)+' 条记录格式不正确')
    return {ca,chain:m.chain,at:when,group:m.group.trim(),account:m.account.trim(),cap:m.marketCap??null}
  }).sort((a,b)=>a.at-b.at)
  return {from,end,rows}
}

function historyFor(item){
  if(!follow.records)return
  const log=follow.records
  const rows=log.rows.filter(r=>r.ca===item.ca&&r.chain===item.chain)
  const recent=rows.filter(r=>r.at>log.end-900000)
  const previous=rows.filter(r=>r.at>log.end-1800000&&r.at<=log.end-900000)
  const diff=recent.length-previous.length
  return {first:rows[0],mentions:recent.length,people:unique(recent.map(r=>r.account)),rooms:unique(recent.map(r=>r.group)),
    trend:log.end-log.from<1800000?'样本不足':diff===0?'持平':diff>0?'升温':'降温',previous:previous.length}
}

function pageCard(item){
  const h=item.ca&&historyFor(item)
  const history=!follow.records?'<p>未接入 TG。可导入本机提及记录，核对当前代币的讨论情况。</p>':
    !h?'<p>等待确认基础币地址。</p>':`
      <p>记录截至 ${stamp(follow.records.end)} · ${h.first?'曾有提及':'导入时段内未提及'}</p>
      <div class="fkpis">${[['近 15 分钟',h.mentions+' 次'],['参与账号',h.people],['来源群',h.rooms],['环比',h.trend]].map(([label,v])=>`<div><small>${label}</small><b>${v}</b></div>`).join('')}</div>
      ${h.first?`<p>最早提及　${stamp(h.first.at)} · ${encodeText(h.first.group)}</p><p>首见市值　${h.first.cap?usd(h.first.cap):'无历史快照'}　·　上期 ${h.previous} 次</p>`:''}
      ${follow.records.end-follow.records.from<900000?'<p>记录未满 15 分钟</p>':''}`
  return `<section class="realResult">
   <div class="flex between"><b>${item.site}</b><small>${item.ca?'代币地址':'交易池地址'}</small></div>
   <h2 class="flex g8">${network(item.chain==='bsc'?'BSC':'Solana',18)}${encodeText(item.symbol||(item.loading?'正在识别…':item.ca?'已识别 CA':'交易池待确认'))}<small>${item.chain==='bsc'?'BSC':'Solana'}</small></h2>
   <div class="mono">${item.ca||item.id}</div>
   ${item.warning?`<p class="orange">${item.warning}</p>`:''}
   ${item.updated?`<div class="fkpis"><div><small>价格</small><b>${usd(item.price)}</b></div><div><small>市值</small><b>${usd(item.cap)}</b></div><div><small>流动性</small><b>${usd(item.liq)}</b></div></div><p>DEX Screener · ${stamp(item.updated)}${item.quote?' · 计价币 '+encodeText(item.quote):''}</p>`:''}
   <hr><h3>群聊提及记录</h3>${history}
   <p>仅统计导入文件中的群，按链和完整 CA 匹配。</p>
   <div class="flex g10"><button class="picker" data-act="link-import">导入记录 JSON</button>${follow.records?'<button class="smallBtn" data-act="link-clear">清除记录</button>':''}
   ${side()?'<button class="smallBtn" data-act="link-retry">重新查询</button>':''}</div>
   <p class="orange" role="status">${encodeText(follow.error)}</p>
   <button class="smallBtn" data-act="link-fold">浏览模拟热榜 →</button></section>`
}

function paintFollow(){
  const host=side()?$('rail'):$('full').querySelector('header')
  if(!host.firstElementChild)return
  $('followBox')?.remove()
  const enabled=follow.enabled
  const item=enabled&&isChrome&&follow.current
  const opened=!!item&&!follow.collapsed
  document.body.classList.toggle('linked',opened)
  const title=!enabled?'网页联动已关闭':item?(side()?'网页联动':'侧栏联动')+' · '+item.site:
    isChrome?(side()?'联动已开 · 等待看盘页':'网页联动 · 在侧栏打开看盘页'):'网页联动 · '+(follow.demo?'DEX Screener':'GMGN')
  const extra=!isChrome?demoSummary():opened?pageCard(item):''
  const label=enabled?'关闭网页联动':'开启网页联动'
  const content=`<section id="followBox"><div class="followLine flex g8">
    <span class="flex g6 ${enabled?'up':'muted'}">${ic('pulse',16)}${title}</span>
    <span class="grow"></span>
    ${item&&follow.collapsed?'<button class="smallBtn up" data-act="link-fold">查看当前币</button>':''}
    <button aria-label="${label}" title="${label}" class="fSwitch" role="switch" aria-checked="${enabled}" data-act="link-toggle"></button>
    </div>${extra}</section>`
  host.firstElementChild.insertAdjacentHTML('afterend',content)
}

async function followAction(action,v){
  if(action==='toggle'){
    if(isChrome){
      if(follow.enabled){
        const keys=Object.keys(await chrome.storage.session.get(null)).filter(k=>k.startsWith('follow_'))
        await chrome.storage.session.remove(keys)
      }
      await chrome.storage.session.set({following:!follow.enabled})
      return
    }
    follow.enabled=!follow.enabled
    return changeDemo(follow.demo)
  }
  if(action==='sample')return changeDemo(Number(v))
  if(action==='locate')return changeDemo(follow.demo)
  if(action==='fold'){follow.collapsed=!follow.collapsed;paintFollow()}
  if(action==='retry')return monitorPage(true)
  if(action==='clear'){follow.error='';return chrome.storage.session.remove('mentions')}
  if(action!=='import')return
  const input=document.createElement('input')
  input.type='file'
  input.accept='.json'
  input.onchange=async()=>{
    const file=input.files[0]
    if(!file)return
    follow.error=''
    try {
      if(file.size>3000000)throw Error('文件请控制在 3 MB 以内')
      const mentions=parseRecords(JSON.parse(await file.text()))
      await chrome.storage.session.set({mentions})
    }catch(e){
      follow.error=e instanceof SyntaxError?'文件不是有效的 JSON':e.message
    }
    paintFollow()
  }
  input.click()
}
