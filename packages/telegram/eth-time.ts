import { z } from "zod"
import { creationHash } from "./eth-index"
import type { Transport } from "./rpc"
import type { Moment } from "./token-data"

// The standard price node may return null for historical creation receipts.
export const deploymentRpc = "https://eth.drpc.org"

const hash = z
  .string()
  .regex(/^0x[0-9a-f]{64}$/i)
  .toLowerCase()
const quantity = z
  .string()
  .regex(/^0x(?:0|[1-9a-f][0-9a-f]{0,13})$/i)
  .transform(Number)
  .pipe(z.int())
const receipt = z.object({
  status: z.literal("0x1"),
  transactionHash: hash,
  blockNumber: quantity,
  blockHash: hash,
  contractAddress: z.string().toLowerCase().nullable(),
})
const header = z.object({ number: quantity, hash, timestamp: quantity })
const envelope = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string().optional() }).nullish(),
})
const traces = z.array(
  z.object({
    type: z.string(),
    transactionHash: hash,
    blockHash: hash,
    traceAddress: z.array(z.int()),
    error: z.string().nullish(),
    result: z.object({ address: z.string().toLowerCase().optional() }).nullish(),
  }),
)

export async function readDeployment(
  ca: string,
  send: Transport,
  nowMs: number,
  previous?: Moment,
  candidate?: { txHash?: string },
): Promise<{ moment: Moment | null; reason: string | null }> {
  const missing = { moment: null, reason: "time_unverified" }
  const reorg = { moment: null, reason: "reorg" }
  if (!/^0x[0-9a-f]{40}$/i.test(ca)) return missing
  const token = ca.toLowerCase()
  if ((await call(send, "eth_chainId", [])) !== "0x1") return { moment: null, reason: "chain_mismatch" }

  // A previously verified receipt remains bound to the transaction while its block is canonical.
  const cached = previous?.kind === "deployed" && previous.proof === "receipt" ? previous : undefined
  const txHash = cached?.txHash ?? candidate?.txHash ?? (await creationHash(token, send))
  if (!txHash) return missing
  if (candidate) candidate.txHash = txHash
  const data =
    cached?.blockNumber !== undefined && cached.blockHash && cached.txHash
      ? {
          blockNumber: cached.blockNumber,
          blockHash: cached.blockHash.toLowerCase(),
          transactionHash: txHash,
          contractAddress: token,
        }
      : receipt.safeParse(await call(send, "eth_getTransactionReceipt", [txHash])).data
  if (
    !data ||
    data.transactionHash !== txHash ||
    (data.contractAddress !== null && data.contractAddress !== token)
  )
    return missing
  const block = header.safeParse(
    await call(send, "eth_getBlockByNumber", ["0x" + data.blockNumber.toString(16), false]),
  ).data
  if (!block || block.number !== data.blockNumber) return missing
  if (block.hash !== data.blockHash) return reorg
  const atMs = block.timestamp * 1000
  if (!validTime(atMs, nowMs, false)) return missing
  const evidence = { atMs, blockNumber: block.number, blockHash: block.hash, txHash }
  if (data.contractAddress === null) {
    const records = traces.safeParse(await call(send, "trace_transaction", [txHash], true)).data
    // A successful child CREATE can still be rolled back by an enclosing failed call.
    const verified = records?.some(
      (row) =>
        row.transactionHash === txHash &&
        row.blockHash === block.hash &&
        (row.type === "create" || row.type === "create2") &&
        row.result?.address === token &&
        !records.some(
          (parent) =>
            parent.error &&
            parent.traceAddress.length <= row.traceAddress.length &&
            parent.traceAddress.every((part, i) => row.traceAddress[i] === part),
        ),
    )
    if (!verified)
      return {
        moment: { ...evidence, kind: "deployed", proof: "index", source: "blockscout", finality: "unknown" },
        reason: "time_unverified",
      }
  }
  const finalized = z
    .object({ number: quantity, hash: hash.optional() })
    .safeParse(await call(send, "eth_getBlockByNumber", ["finalized", false], true)).data
  if (finalized?.number === block.number && finalized.hash && finalized.hash !== block.hash) return reorg
  return {
    moment: {
      ...evidence,
      kind: "deployed",
      proof: "receipt",
      source: "rpc",
      finality: finalized && finalized.number >= block.number ? "finalized" : "pending",
    },
    reason: null,
  }
}

// Preserve transport/budget failures while allowing nodes without trace or finalized support.
async function call(send: Transport, method: string, params: unknown[], optional = false) {
  const response = await send(deploymentRpc, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })
  if (response.status === 429) throw Error("429 limited")
  if (!response.ok) throw Error("Ethereum RPC unavailable")
  const body = envelope.parse(await response.json())
  if (!body.error) return body.result
  if (
    [-32005, 429, -32016].includes(body.error.code) ||
    /limit|quota|429|too many/i.test(body.error.message ?? "")
  )
    throw Error("429 limited")
  if (optional) return null
  throw Error("Ethereum RPC error")
}

function validTime(atMs: number, nowMs: number, scheduled: boolean) {
  return (
    Number.isSafeInteger(atMs) &&
    atMs >= 1438269973000 &&
    atMs < 10000000000000 &&
    (scheduled || atMs <= nowMs)
  )
}

const order = ["opened", "scheduled", "created", "deployed", "reference", "poolCreated"]
const strength = { event: 3, contract: 3, receipt: 3, index: 2, reference: 1 }

export function selectMoment(
  timeline: Moment[],
  nowMs: number,
): { primary: Moment | null; conflict: boolean } {
  const valid = timeline.filter((item) =>
    validTime(item.atMs, nowMs, item.kind === "scheduled" && strength[item.proof] === 3),
  )
  const primary = valid
    .filter(
      (item) =>
        order.includes(item.kind) &&
        (strength[item.proof] === 3 || item.kind === "reference" || item.kind === "poolCreated"),
    )
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        strength[b.proof] - strength[a.proof] ||
        Number(b.finality === "finalized") - Number(a.finality === "finalized"),
    )[0]
  let conflict = false
  for (const [i, a] of valid.entries()) {
    for (const b of valid.slice(i + 1)) {
      if (a.kind !== b.kind || a.poolId !== b.poolId || a.atMs === b.atMs) continue
      const same =
        (a.txHash && a.txHash.toLowerCase() === b.txHash?.toLowerCase()) ||
        (a.blockHash && a.blockHash.toLowerCase() === b.blockHash?.toLowerCase()) ||
        (a.blockNumber !== undefined && a.blockNumber === b.blockNumber)
      if (!same && Math.abs(a.atMs - b.atMs) <= 60000) continue
      conflict = true
      if (
        primary?.kind === a.kind &&
        primary.poolId === a.poolId &&
        strength[a.proof] === 3 &&
        strength[b.proof] === 3
      )
        return { primary: null, conflict }
    }
  }
  return { primary: primary ?? null, conflict }
}
