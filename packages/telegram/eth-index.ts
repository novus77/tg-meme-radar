import { z } from "zod"
import type { Transport } from "./rpc"

const address = z.object({
  hash: z.string(),
  creation_transaction_hash: z.string().regex(/^0x[0-9a-f]{64}$/i),
  creation_status: z.literal("success").nullish(),
  is_contract: z.literal(true).optional(),
})

export async function creationHash(ca: string, send: Transport) {
  const response = await send("https://eth.blockscout.com/api/v2/addresses/" + ca, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  })
  if (response.status === 429) throw Error("429 limited")
  if ([401, 403, 404].includes(response.status)) return null
  if (!response.ok) throw Error("Blockscout unavailable")
  const info = address.safeParse(await response.json()).data
  return info?.hash.toLowerCase() === ca ? info.creation_transaction_hash.toLowerCase() : null
}
