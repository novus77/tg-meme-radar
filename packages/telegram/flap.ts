import { bsc, rpc, type Transport } from "./rpc"

export const portal = "0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0"
export const pool = "0x000042108465206185a077edc3f3fd2b49060000"

function words(body: unknown, count: number) {
  if (typeof body !== "string" || body.length !== 2 + count * 64 || !/^0x[0-9a-fA-F]+$/.test(body)) return
  return body
    .slice(2)
    .match(/.{64}/g)!
    .map((w) => BigInt("0x" + w))
}

export function flapInfo(to: string, body: unknown) {
  if (to.toLowerCase() !== portal) return
  const fields = words(body, 18)
  if (
    !fields ||
    !fields[0] ||
    [0, 4, 16, 17].some((i) => fields[i] > 255n) ||
    fields[10] > 1n ||
    fields[9] >> 160n ||
    fields[14] >> 160n
  )
    return
  const status = fields[0]
  const progress = fields[15]
  const pct = progress < 10n ** 14n ? Number(progress) / 1e16 : Number(progress / 10n ** 14n) / 100
  return {
    stage: status === 1n ? "active" : status === 4n ? "migrated" : status === 5n ? "staged" : "unknown",
    progressPct: status === 1n && progress <= 10n ** 18n ? Math.min(99.99, pct) : null,
    quote: fields[9].toString(16).padStart(40, "0"),
    funds: fields[1],
  } as const
}

export function poolInfo(to: string, body: unknown) {
  // getLaunchToken returns a dynamic tuple. V2 venueData is empty.
  const fields = words(body, 15)
  if (to.toLowerCase() !== pool || !fields) return false
  return (
    fields[0] === 32n &&
    fields[1] === 0n &&
    fields[2] === 0n &&
    [3, 4, 5].every((i) => fields[i] <= 255n) &&
    fields[6] >> 160n === 0n &&
    fields[7] === 4n &&
    fields[10] > 0n &&
    fields[10] >> 160n === 0n &&
    fields[11] === 0n &&
    fields[12] === 416n &&
    fields[13] > 0n &&
    fields[14] === 0n
  )
}

export async function readFlap(ca: string, send: Transport) {
  const call = (to: string, selector: string) =>
    rpc(bsc, "eth_call", [{ to, data: selector + ca.slice(2).padStart(64, "0") }, "latest"], send)
  const curve = flapInfo(portal, await call(portal, "0x62fafcca"))
  if (curve) return curve
  // Pool Launch reverts with LaunchTokenNotFound for unrelated tokens.
  if (poolInfo(pool, await call(pool, "0xbdaa780a").catch(() => null))) return { stage: "direct" } as const
}

// Preserve the full precision and layout checks independently of the V1.3 display cap.
export function flapState(body: unknown) {
  const fields = words(body, 18)
  if (!fields) throw Error("unsupported_version")
  if (fields.every(value => !value)) return
  if (
    ![1n, 4n, 5n].includes(fields[0]) || fields[4] > 7n || fields[10] > 1n ||
    fields[9] >> 160n || fields[14] >> 160n || fields[16] > 2n || fields[17] !== 0n
  ) throw Error("unsupported_version")
  if (fields[15] > 10n ** 18n || (fields[0] === 1n && fields[14])) throw Error("progress_conflict")
  return {
    status: fields[0], version: fields[4], ratio: fields[15], listedPool: fields[14],
    quote: fields[9].toString(16).padStart(40, "0"), funds: fields[1],
  }
}
