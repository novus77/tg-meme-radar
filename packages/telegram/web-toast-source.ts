import { Database } from "bun:sqlite"
import type { focusApi } from "./focus-api"
import type { Notice } from "./focus-store"
import { ratioPct } from "./launch-progress"
import { validSol } from "./market"
import { discussionChain, type Quote } from "./ranking"
import type { Stats } from "./stats"
import type { ToastEvent } from "./web-toast-types"

type Row = { groupId: number; messageId: number; sender: number; ca: string; at: number }
type Entry = {
  received: number
  baseline: boolean
  event?: ToastEvent
  hits: Notice[]
  chain: ToastEvent["chain"]
}
const key = (row: Pick<Row, "groupId" | "messageId" | "ca">) => [row.groupId, row.messageId, row.ca].join("/")

export function createToastSource(path: string, mirror?: Database) {
  const db = mirror ?? new Database(path, { readonly: true })
  // The legacy mirror rebuilds its tables. Rowids are not stable across refreshes.
  const recent = db.query<Row, [number]>(`
    SELECT m.group_id AS groupId,m.message_id AS messageId,m.sender_id AS sender,
           m.address AS ca,m.sent_at AS at
    FROM mention m INDEXED BY mention_window
    JOIN groups_seen g ON g.id=m.group_id
    JOIN received r ON r.group_id=m.group_id AND r.message_id=m.message_id
    WHERE m.sent_at>? AND m.sent_at>=g.enabled_at AND m.effective=1
      AND m.source='member' AND m.sender_id IS NOT NULL
    ORDER BY m.sent_at,m.group_id,m.message_id,m.address`)
  const entries = new Map<string, Entry>()
  const salt = crypto.randomUUID()
  let started = false
  let cursor: number | undefined
  function read(
    stats: Stats,
    cache: ReadonlyMap<string, Quote>,
    focus: ReturnType<typeof focusApi> | undefined,
    now: number,
  ) {
    const output: ToastEvent[] = []
    // Bound reconciliation to the five-minute person notification horizon.
    const cutoff = Math.floor(now / 1000) - 300
    const rows = recent.all(cutoff).filter((row) => stats.groupNames[row.groupId] != null)
    const visible = new Set<string>()
    const counts = new Map<string, { people: Set<number>; groups: Set<number>; mentions: number }>()
    for (const row of rows) {
      const id = key(row)
      const prior = entries.get(id)
      if (!prior && !/^0x[\da-f]{40}$/.test(row.ca) && !validSol(row.ca)) continue
      visible.add(id)
      const item: Entry = prior ?? {
        received: started ? now : row.at * 1000,
        baseline: !started,
        hits: [],
        chain: null,
      }
      entries.set(id, item)
      const chain = discussionChain(row.ca, cache.get(row.ca))
      if (chain !== "evm") item.chain ??= chain
      if (!item.chain || item.received <= now - 30000) continue
      const asset = item.chain + ":" + row.ca
      const group = counts.get(asset) ?? { people: new Set<number>(), groups: new Set<number>(), mentions: 0 }
      group.people.add(row.sender)
      group.groups.add(row.groupId)
      group.mentions++
      counts.set(asset, group)
    }
    const notices = focus?.toastNotices(cursor)
    cursor = notices?.cursor
    for (const hit of notices?.hits ?? []) {
      // Attribute one joint crossing to the most recently received participating message.
      const target = hit.origins.reduce<Entry | undefined>((last, origin) => {
        const entry = entries.get(key(origin))
        if (!entry || entry.baseline || !visible.has(key(origin))) return last
        return !last || entry.received >= last.received ? entry : last
      }, undefined)
      target?.hits.push(hit)
    }
    for (const [id, item] of entries) {
      if (visible.has(id)) continue
      const old = item.event
      if (!old || old.sentAtMs <= cutoff * 1000) {
        entries.delete(id)
        continue
      }
      if (old.operation === "retract") continue
      item.hits = []
      item.event = { ...old, operation: "retract", revision: old.revision + 1 }
      output.push(item.event)
    }
    for (const row of rows) {
      const item = entries.get(key(row))
      if (!item || item.baseline) continue
      const old = item.event
      const chain = item.chain
      const sum = item.received > now - 30000 ? counts.get(chain + ":" + row.ca) : undefined
      const actor = focus?.identity(row.sender, row.groupId)?.name ?? "群成员"
      const title = stats.groupNames[row.groupId]
      item.hits = item.hits.filter((hit) => hit.chain === chain && focus?.toastAllowed(hit))
      const event: ToastEvent = {
        eventId:
          old?.eventId ??
          new Bun.CryptoHasher("sha256")
            .update(salt + key(row))
            .digest("hex")
            .slice(0, 32),
        revision: old?.revision ?? 1,
        operation: "upsert",
        receivedAtMs: item.received,
        sentAtMs: row.at * 1000,
        ca: row.ca,
        chain,
        actor,
        group: title === String(row.groupId) ? "监控群" : title,
        eligible: ["normal", ...new Set(item.hits.map((hit) => hit.kind))],
        counts: sum
          ? { people: sum.people.size, groups: sum.groups.size, mentions: sum.mentions }
          : (old?.counts ?? { people: 1, groups: 1, mentions: 1 }),
        quote: market(row.ca, chain, cache.get(row.ca), now),
      }
      if (old && JSON.stringify(old) === JSON.stringify(event)) continue
      if (old) event.revision++
      item.event = event
      output.push(event)
    }
    started = true
    return output
  }
  return {
    read,
    close() {
      if (!mirror) db.close()
    },
  }
}

function market(
  ca: string,
  chain: ToastEvent["chain"],
  q: Quote | undefined,
  now: number,
): ToastEvent["quote"] {
  if (!q || !chain || q.chain !== chain) return null
  const observedAtMs = q.quoteAtMs ?? q.updated
  const symbol = q.ok ? q.symbol : undefined
  if (
    !q.ok ||
    q.reason ||
    q.stale ||
    q.marketState === "stale" ||
    q.marketState === "unavailable" ||
    q.marketState === "pending" ||
    now - observedAtMs > 45000
  )
    return { symbol, observedAtMs, reason: q.reason ?? "unavailable" }
  return {
    symbol,
    icon: q.icon?.startsWith("https://cdn.dexscreener.com/") ? q.icon : undefined,
    observedAtMs,
    progress: progress(ca, q, now),
    cap: q.cap != null && q.cap > 0 && Number.isFinite(q.cap) ? q.cap : undefined,
    change: q.change != null && Number.isFinite(q.change) ? q.change : undefined,
  }
}

function progress(ca: string, q: Quote, now: number) {
  const launch = q.launchProgress
  if (!launch) {
    if (!q.curve || q.progress == null || !(q.progress >= 0 && q.progress <= 100)) return
    if (q.progress > 0 && q.progress < 0.01) return "<0.01%"
    return Math.floor(q.progress * 100) / 100 + "%"
  }
  const data = launch.data
  if (launch.state !== "ready" || data?.assetKey !== q.chain + ":" + ca || data.phase !== "active") return
  if (
    !data.snapshot ||
    now - data.snapshot.observedAtMs > 45000 ||
    !data.expiresAtMs ||
    data.expiresAtMs <= now
  )
    return
  if (data.verification !== "verified" && data.verification !== "estimated") return
  if (
    !data.basis ||
    !data.ratioPct ||
    !/^\d+$/.test(data.numeratorRaw ?? "") ||
    !/^\d+$/.test(data.denominatorRaw ?? "")
  )
    return
  const n = BigInt(data.numeratorRaw!)
  const d = BigInt(data.denominatorRaw!)
  if ((data.basis === "sold" || data.basis === "protocolRatio") && n > d) return
  if (ratioPct(n, d) !== data.ratioPct) return
  return (data.verification === "estimated" ? "约" : "") + data.ratioPct + "%"
}
