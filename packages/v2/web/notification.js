// One conversion for both /alerts/pull and the workbench's local card preview.
export const kinds = {normal:"普通讨论",person:"重点关注",joint:"共同提及"}
export const platforms = {gmgn:"GMGN",debot:"Debot",dex:"DEX Screener",okx:"OKX Wallet"}
export const layoutOptions = {
  mode:{follow:"跟随平台消息",fixed:"固定位置"},
  side:{left:"左侧",right:"右侧",auto:"自动"},
  width:{compact:"紧凑 268 px",match:"与平台同宽"},
  gap:{4:"4 px",8:"8 px",12:"12 px"},
  background:{panel:"面板链色",token:"代币链色",native:"平台原色"},
  position:{tl:"左上",tc:"中上",tr:"右上",bl:"左下",bc:"中下",br:"右下"},
  size:{compact:"紧凑 298 px",standard:"标准 356 px",large:"大号 420 px"},
  newest:{top:"最新在上",bottom:"最新在下"},
}

export function cardPreferences(p) {
  const sites=Object.keys(platforms).filter(site=>p.alerts[site])
  return {
    enabled:p.alertsEnabled&&sites.length>0, sites, types:p.types, size:p.size, position:p.position,
    newest:p.newest, safe:p.safe, merge:p.merge, sound:p.sound, seconds:p.seconds, max:p.max, docking:p.docking,
  }
}
