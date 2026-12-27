import {parsePool,pairToken,resolvePair} from "../telegram/sidepanel.ts"
import {fail,service} from "./lib.js"

export function pairLookup() {
  const cache=new Map()
  return async function lookup({db,config,path,now}) {
    const parts=path.match(/^\/pairs\/(solana|bsc|ethereum)\/([a-zA-Z0-9]{32,44})$/)
    if(!parts)fail(422,"无效的交易池地址")
    const parsed=parsePool(new URLSearchParams({chain:parts[1],pair:parts[2],panel:"2"}))
    if(!parsed)fail(422,"请使用有效的同链交易池地址")
    if(!service(db,"market") || (!config.pairSample && (config.demo||!config.marketLive)))
      fail(503,"暂未启用交易池核验")
    const {chain,pair}=parsed
    const key=chain+"/"+pair
    if(cache.get(key)?.until>now)return cache.get(key).value
    const ca=config.pairSample ? pairToken(await config.pairSample(chain,pair),chain,pair) :
      await resolvePair(chain,pair).catch(()=>null)
    const value={chain,ca:ca??null}
    if(cache.size>=500)cache.delete(cache.keys().next().value)
    cache.set(key,{value,until:now+(ca?300000:15000)})
    return value
  }
}
