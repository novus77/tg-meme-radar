import {fixedTarget} from "./fixed-wallet.js"
import {currency,day,prices} from "./plans.js"

export const channels=Object.freeze(["transfer"])
export const networks=Object.freeze(["bsc","solana"])
export const cycle=Object.freeze({months:1,zone:"UTC"})
export const policy="usdt-networks-v2"
const identifier=value=>typeof value==="string"&&/^[a-zA-Z0-9._:-]{1,100}$/.test(value)
const positive=value=>Number.isSafeInteger(value)&&value>0

// SQLite integer affinity and JS numbers can both lose high-precision base units.
export function minorUnits(value) {
  if(positive(value))return String(value)
  if(typeof value==="string"&&/^[1-9][0-9]{0,77}$/.test(value))return value
}

// The business calendar is explicit. Never derive an order term from a displayed monthly price.
export function endOfTerm(start,cycle) {
  if(cycle.days)return start+cycle.days*day
  const date=new Date(start)
  const original=date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth()+2,0)
  date.setUTCDate(Math.min(original,date.getUTCDate()))
  return date.getTime()
}

export function amountLabel(quote) {
  const places=quote.decimals??0
  const digits=String(quote.amount).padStart(places+1,"0")
  const fraction=places?digits.slice(-places).replace(/0+$/,""):""
  return (places?digits.slice(0,-places):digits)+(fraction?"."+fraction:"")+" "+quote.unit
}

function check(ctx,plan,network) {
  const service=ctx.config?.checkout
  if(ctx.config?.displayCurrency!==undefined&&ctx.config.displayCurrency!==currency)return {reason:"currency"}
  if(service?.sandbox!==true||ctx.db.query("PRAGMA database_list").get().file)return {reason:"disabled"}
  const target=service.fixed?fixedTarget(ctx,network):undefined
  if(service.fixed&&!target)return {reason:"disabled"}
  const configured=service.cycle
  if(configured!==undefined&&(!configured||configured.months!==1||configured.zone!=="UTC"||
    Object.keys(configured).length!==2))return {reason:"cycle"}
  const item=service.offers?.[plan]?.transfer?.[network]
  if(!item)return {reason:"missing"}
  if(item.network!==network||!identifier(item.asset)||item.asset.toUpperCase()===currency)return {reason:"asset"}
  if((item.merchant==="fixed")!==!!service.fixed)return {reason:"invalid"}
  if(item.unit!==currency)return {reason:"currency"}
  if(item.days!==undefined||item.cycle!==undefined)return {reason:"cycle"}
  const amount=minorUnits(item.amount)
  if(!identifier(item.version)||!identifier(item.merchant)||!amount||
    !positive(item.decimals)||item.decimals>36)return {reason:"invalid"}
  if(item.expiresAt!==undefined&&(!positive(item.expiresAt)||item.expiresAt<=ctx.now))return {reason:"expired"}
  const [whole,fraction]=prices[plan].split(".")
  if(amount!==whole+fraction.padEnd(item.decimals,"0"))return {reason:"price"}
  return {offer:{unit:currency,amount,merchant:item.merchant,decimals:item.decimals,version:item.version,
    cycle,displayCurrency:currency,expiresAt:item.expiresAt,network,asset:item.asset,
    ...(target?{walletId:target.id,receiver:target.target}:{})}}
}

export function configuration(ctx,plan,channel,network) {
  if(!channels.includes(channel)||!["plus","vip"].includes(plan)||!networks.includes(network))return
  return check(ctx,plan,network).offer
}

export function readiness(ctx) {
  const offers=networks.flatMap(network=>["plus","vip"].map(plan=>{
    const item=check(ctx,plan,network)
    if(!item.offer)return {plan,channel:"transfer",network,ready:false,reason:item.reason}
    const offer=item.offer
    return {plan,channel:"transfer",network,ready:true,display:amountLabel(offer),amount:offer.amount,
      unit:offer.unit,decimals:offer.decimals,version:offer.version}
  }))
  return {live:false,currency,cycle,networks,offers}
}
