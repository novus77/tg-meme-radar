import { z } from "zod"
import { ethereum, rpc, type Transport } from "./rpc"
import type { Asset } from "./token-data"

// Historical identity only. See docs/superpowers/plans/eth-registry.md for the release gate.
export const dopplerLive = false
export const airlock = "0xde3599a2ec440b296373a983c85c365da55d9dfa"
const initializer = "0x53b4c21a6cb61d64f636abbfa6e8e90e6558e8ad"
const native = "0x" + "0".repeat(40)
const hash = /^0x[0-9a-f]{64}$/
const registration = /^0x(?:0{24}[a-f0-9]{40}){7}[a-f0-9]{128}0{24}[a-f0-9]{40}$/
const pool = /^0x(?:0{24}[a-f0-9]{40}){2}[a-f0-9]{128}0{24}[a-f0-9]{40}$/
const bytes = z.string().regex(/^0x(?:[a-f0-9]{2})*$/)
type Evidence = {
  chainId: string
  blockNumber: number
  blockHash: string
  airlockHash: string
  initializerHash: string
  hookHash: string
  registration: string
  poolKey: string
}

// Read-only replay at an explicit block. Unsupported EIP-1898 or RPC errors propagate to the caller.
export async function replayDoppler(asset: Asset, blockNumber: number, blockHash: string, send: Transport) {
  const result = await readDopplerRegistry(asset, blockNumber, blockHash, (method, params) =>
    rpc(ethereum, method, params, send),
  )
  return result?.identity ?? null
}

export async function readDopplerRegistry(
  asset: Asset,
  blockNumber: number,
  blockHash: string,
  read: (method: string, params: unknown[]) => Promise<unknown>,
  byNumber = false,
) {
  if (!eligible(asset, blockNumber, blockHash)) return null
  const chainId = await read("eth_chainId", [])
  if (chainId !== "0x1") return { identity: null, reason: "chain_mismatch" } as const
  const header = z.object({ hash: z.string(), number: z.string(), timestamp: z.unknown().optional() })
  const number = "0x" + blockNumber.toString(16)
  const block = header.parse(await read("eth_getBlockByNumber", [number, false]))
  if (block.hash !== blockHash || block.number !== number) return { identity: null, reason: "reorg" } as const
  const ref = byNumber ? number : { blockHash, requireCanonical: true }
  const digest = async (address: string) => {
    const code = bytes.parse(await read("eth_getCode", [address, ref]))
    return new Bun.CryptoHasher("sha256").update(Buffer.from(code.slice(2), "hex")).digest("hex")
  }
  const call = async (to: string, data: string) => bytes.parse(await read("eth_call", [{ to, data }, ref]))
  const record = await call(airlock, "0x1652e7b7" + asset.ca.slice(2).padStart(64, "0"))
  if (/^0x0{640}$/.test(record)) return { identity: null, reason: "unknown_protocol" } as const
  if (!registration.test(record) || addressAt(record, 4) !== initializer) return null
  const hook = addressAt(record, 5)
  if (hook === native || hook === asset.ca) return null
  const identity = identifyDoppler(asset, {
    chainId,
    blockNumber,
    blockHash,
    registration: record,
    airlockHash: await digest(airlock),
    initializerHash: await digest(initializer),
    hookHash: await digest(hook),
    poolKey: await call(hook, "0x182148ef"),
  })
  return identity && { identity, ref, timestamp: block.timestamp, migrationPool: addressAt(record, 6) }
}

// getAssetData is keyed by the requested CA. The hook independently binds both currencies and itself.
export function identifyDoppler(asset: Asset, evidence: Evidence) {
  if (evidence.chainId !== "0x1" || !eligible(asset, evidence.blockNumber, evidence.blockHash)) return null
  if (
    evidence.airlockHash !== "ff69f05ee58a713143300e36369a2957826a07381a3ec6a0e3509eeca0a6d709" ||
    evidence.initializerHash !== "0e6a8030b5c83de5e22a369ae45b49efdb302459bae9de90b51ca58fdae5c715" ||
    evidence.hookHash !== "46605737d86fa0b7edf6899307cafd64e77792d7ef104c03247013765afc9c58"
  )
    return null
  if (!registration.test(evidence.registration) || !pool.test(evidence.poolKey)) return null
  const quote = addressAt(evidence.registration, 0)
  const instance = addressAt(evidence.registration, 5)
  if (
    addressAt(evidence.registration, 4) !== initializer ||
    instance === native ||
    instance === asset.ca ||
    instance === quote ||
    quote === asset.ca
  )
    return null
  const currencies = [quote, asset.ca].sort()
  if (
    addressAt(evidence.poolKey, 0) !== currencies[0] ||
    addressAt(evidence.poolKey, 1) !== currencies[1] ||
    addressAt(evidence.poolKey, 4) !== instance
  )
    return null
  return {
    chainId: 1 as const,
    protocol: "doppler",
    version: "afc1226/5aa31e1",
    asset: asset.ca,
    instance,
    token: quote === native ? "native" : quote,
    blockNumber: evidence.blockNumber,
    blockHash: evidence.blockHash,
  }
}

function eligible(asset: Asset, number: number, digest: string) {
  return (
    asset.chain === "ethereum" &&
    /^0x[0-9a-f]{40}$/.test(asset.ca) &&
    asset.ca !== native &&
    Number.isSafeInteger(number) &&
    number >= 24334663 &&
    hash.test(digest) &&
    !/^0x0+$/.test(digest)
  )
}

function addressAt(data: string, index: number) {
  return "0x" + data.slice(26 + 64 * index, 66 + 64 * index)
}
