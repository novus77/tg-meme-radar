// Wire format shared by the projection, local queue and presentation clients.
export type ToastProfile = {
  mode: "follow" | "fixed"
  side: "left" | "right" | "auto"
  width: "compact" | "match"
  gap: 4 | 8 | 12
  background: "panel" | "token" | "native"
}

export type ToastPrefs = {
  docking?: { gmgn: ToastProfile; debot: ToastProfile }
  enabled: boolean
  sites: string[]
  types: string[]
  size: string
  position: string
  safe: boolean
  newest: string
  max: number
  seconds: number
  merge: boolean
  sound: boolean
}

export type ToastEvent = {
  eventId: string
  revision: number
  operation: "upsert" | "retract"
  receivedAtMs: number
  sentAtMs: number
  chain: "solana" | "bsc" | "ethereum" | null
  ca: string
  eligible: string[]
  actor: string
  group: string
  counts: { people: number | null; groups: number; mentions: number }
  quote: {
    symbol?: string
    icon?: string
    cap?: number
    change?: number
    progress?: string
    reason?: string
    observedAtMs?: number
  } | null
}

export type ToastBatch = {
  session: string
  cursor: number
  reset: boolean
  hasMore: boolean
  events: ToastEvent[]
}

export type ToastSettings = { version: number; prefs: ToastPrefs }
