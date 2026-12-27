import { readPumpProgress } from "./launch-pump"
import { readBscProgress } from "./launch-bsc"
import { readEthSale } from "./eth-sale"
import { pilotKey, readPilot } from "./launch-adapters/pilot"
import type { Asset, ProgressEvidence, Reading, LaunchProgress } from "./token-data"
import type { Transport } from "./rpc"
import { ethereumOptions } from "./eth-detail"

export function launchOptions() {
  const enabled = process.env.RADAR_TOKEN_DETAILS !== "0" && process.env.RADAR_LAUNCH_PROGRESS_V1 === "1"
  const keys = new Set(
    enabled ? (process.env.RADAR_LAUNCH_ADAPTERS ?? "pump,four,flap").split(",").map((x) => x.trim()) : [],
  )
  if (process.env.RADAR_LAUNCH_PILOT !== "1") keys.delete(pilotKey)
  const allowed = {
    solana: keys.has("pump") || keys.has(pilotKey),
    bsc: keys.has("four") || keys.has("flap"),
    ethereum: keys.has("doppler") && ethereumOptions().sale,
  }
  return {
    ...allowed,
    async load(
      asset: Asset,
      send: Transport,
      now: number,
      history: boolean,
      initial?: bigint,
      known?: string,
    ): Promise<ProgressEvidence> {
      if (!allowed[asset.chain])
        return standalone({
          data: null,
          state: "unsupported",
          source: null,
          sourceAtMs: null,
          fetchedAtMs: null,
          reason: "disabled",
        })
      if (asset.chain === "bsc") return readBscProgress(asset, send, now, keys, known)
      if (asset.chain === "ethereum") return standalone(await readEthSale(asset, send, now))
      if (keys.has(pilotKey) && known === "meteora") return standalone(await readPilot(asset, send, now))
      if (keys.has("pump")) {
        const result = await readPumpProgress(asset, send, now, history, initial)
        if (!keys.has(pilotKey) || result.progress.reason !== "unknown_protocol") return result
      }
      return standalone(await readPilot(asset, send, now))
    },
  }
}

function standalone(progress: Reading<LaunchProgress>): ProgressEvidence {
  const missing = {
    state: "unsupported",
    source: null,
    reason: null,
    data: null,
    sourceAtMs: null,
    fetchedAtMs: null,
  } as const
  return { progress, sale: missing, launch: missing }
}
