import { assetKey, type Asset, type LaunchProgress } from "./token-data"

export function ratioPct(numerator: bigint, denominator: bigint) {
  if (numerator < 0n || denominator <= 0n) return null
  const n = (numerator * 10000n) / denominator
  if (n === 0n && numerator > 0n) return "<0.01"
  return String(n / 100n) + "." + String(n % 100n).padStart(2, "0")
}

export function blankProgress(asset: Asset): LaunchProgress {
  return {
    assetKey: assetKey(asset),
    protocol: null,
    version: null,
    instance: null,
    phase: "unknown",
    basis: null,
    numeratorRaw: null,
    denominatorRaw: null,
    upperRaw: null,
    unit: null,
    ratioPct: null,
    verification: "none",
    snapshot: null,
    expiresAtMs: null,
    revision: 0,
  }
}
