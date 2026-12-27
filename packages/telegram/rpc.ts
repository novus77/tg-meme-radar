import { z } from "zod"

export const sol = "https://api.mainnet-beta.solana.com"
export const bsc = "https://bsc-dataseed.bnbchain.org"
export const ethereum = "https://ethereum-rpc.publicnode.com"
export type Transport = (url: string, init: RequestInit) => Promise<Response>

const envelope = z.object({ result: z.unknown(), error: z.never().optional() })

export async function rpc(url: string, method: string, params: unknown[], send: Transport = fetch) {
  const response = await send(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })
  if (!response.ok) throw Error("接口请求失败")
  return envelope.parse(await response.json()).result
}
