import {prices} from "./plans.js"
import {hash} from "./lib.js"

// Public identifiers only, never payment destinations.
export const solana=Object.freeze({
  "mint": "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  "program": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "genesis": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  "decimals": 6
})
export const bsc=Object.freeze({
  chainId:56,contract:"0x55d398326f99059ff775485246999027b3197955",decimals:18,
  topic:"0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
})

export function replayCheckout(){
  function offer(plan,network,asset,decimals){
    const [whole,fraction]=prices[plan].split(".")
    return {unit:"USDT",merchant:"replay",version:"offline-v1",amount:whole+fraction.padEnd(decimals,"0"),
      network,asset,decimals}
  }
  function tier(plan){
    return {transfer:{bsc:offer(plan,"bsc",bsc.contract,bsc.decimals),solana:offer(plan,"solana",solana.mint,solana.decimals)}}
  }
  return {sandbox:true,replay:true,offers:{plus:tier("plus"),vip:tier("vip")}}
}

// Deterministic wire-format fixtures. Never expose these as wallet addresses.
export function replayDestination(network,id){
  const suffix=hash("simulation:"+id).slice(0,40)
  return network==="bsc"?"0x"+suffix:"Sim"+suffix.replaceAll("0","1")
}
