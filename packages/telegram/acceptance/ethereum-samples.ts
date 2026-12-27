import { deploymentRpc, readDeployment } from "../eth-time"
import type { Transport } from "../rpc"
const pools = (await Bun.file(import.meta.dir + "/../fixtures/token-data/ethereum/pools.json").json()) as {
  samples: { ca: string }[]
}

if (!Bun.argv.includes("--public")) throw Error("公开样本需要 --public")
const ordinary = [
  "0x6982508145454ce325ddbe47a25d4ec3d2311933",
  "0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce",
  "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984",
  "0x514910771af9ca656af840dff83e8264ecf986ca",
  "0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9",
  "0xae7ab96520de3a18e5e111b5eaab095312d7fe84",
  "0x6b175474e89094c44da98b954eedeac495271d0f",
  "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "0xdac17f958d2ee523a2206206994597c13d831ec7",
]
const endpoint = Bun.argv.includes("--publicnode") ? "https://ethereum-rpc.publicnode.com" : deploymentRpc
const starts: number[] = []
const indexes: number[] = []
const send: Transport = async (url, init) => {
  const queue = url === deploymentRpc ? starts : indexes
  const max = queue === starts ? 10 : 4
  if (queue.length >= max) await Bun.sleep(Math.max(0, queue.shift()! + 60100 - Date.now()))
  queue.push(Date.now())
  return fetch(url === deploymentRpc ? endpoint : url, { ...init, signal: AbortSignal.timeout(5000) })
}
for (const ca of Bun.argv.includes("--controls") ? ordinary : pools.samples.map((item) => item.ca)) {
  const result = await readDeployment(ca, send, Date.now()).catch(() => ({
    moment: null,
    reason: "request_failed",
  }))
  console.log(
    JSON.stringify({
      ca,
      endpoint,
      group: ordinary.includes(ca) ? "control" : "pool",
      checkedAt: new Date().toISOString(),
      ...result,
    }),
  )
}
