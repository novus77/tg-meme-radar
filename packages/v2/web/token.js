export const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
export const chainNames = {solana:"Solana", bsc:"BSC", ethereum:"Ethereum", xlayer:"X Layer"}
export const copyPath = "M9 9h12v12H9zM15 6V3H3v12h3"

export function coin(item) {
  const ca = String(item.ca)
  const name = item.name || item.symbol || "未知代币"
  const detail = 'data-do="detail:'+encodeURIComponent(item.chain+":"+ca)+'"'
  const avatar = item.icon?.startsWith("https://cdn.dexscreener.com/")
    ? '<img class="tokenPhoto" alt="" width="36" height="36" loading="lazy" referrerpolicy="no-referrer" src="' + esc(item.icon) + '">'
    : ""
  const ticker = item.symbol && name !== item.symbol ? '<span class="ticker">'+esc(item.symbol)+'</span>' : ""
  const chain = Object.hasOwn(chainNames,item.chain) ? item.chain : ""
  return `<div class="tokenCell">${avatar}<div class="tokenText">
    <div class="tokenLine"><button type="button" ${detail} class="coin"><b title="${esc(name)}">${esc(name)}</b>${ticker}</button>
      <span class="chainLabel ${chain}">${chainNames[chain] || "未知链"}</span></div>
    <div class="address"><button type="button" ${detail} title="${esc(ca)}" aria-label="查看合约 ${esc(ca)}">${esc(ca.slice(0,6)+"…"+ca.slice(-5))}</button>
      <button type="button" class="icon" data-do="copy:${encodeURIComponent(ca)}" title="复制 CA" aria-label="复制 CA"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="${copyPath}"/></svg></button>
    </div></div></div>`
}

export function mountPhotos(root) {
  root.addEventListener("load",event=>{
    if(event.target.matches?.(".tokenPhoto"))event.target.classList.add("loaded")
  },true)
  root.addEventListener("error",event=>{
    if(event.target.matches?.(".tokenPhoto"))event.target.remove()
  },true)
}
