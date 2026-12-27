import type { Mention, Watch } from "./focus-store"

export function periods(at: number) {
  const today = Math.floor((at + 28800) / 86400) * 86400 - 28800
  return { today, week: today - ((new Date((today + 28800) * 1000).getUTCDay() + 6) % 7) * 86400 }
}
export function activity(events: Mention[], watches: Watch[], groups: number[], asOf: number) {
  const byKey = new Map(watches.map((w) => [w.personKey, w]))
  const ids = new Set(groups)
  return events
    .filter((e) => {
      const w = byKey.get(e.personKey)
      return (
        w &&
        ids.has(e.groupId) &&
        e.at >= w.followedAt &&
        e.at <= asOf &&
        (!w.groupIds || w.groupIds.includes(e.groupId))
      )
    })
    .sort(
      (a, b) => b.at - a.at || b.groupId - a.groupId || b.messageId - a.messageId || a.ca.localeCompare(b.ca),
    )
}
export function joint(
  events: Mention[],
  asOf: number,
  width: number,
  min: number,
  confirmed: Pick<ReadonlySet<string>, "has">,
) {
  const byCa = Map.groupBy(
    events.filter((e) => e.at > asOf - width && e.at <= asOf && confirmed.has(e.ca)),
    (e) => e.ca,
  )
  return [...byCa]
    .flatMap(([ca, rows]) => {
      const origins = rows.toSorted(
        (a, b) => a.at - b.at || a.groupId - b.groupId || a.messageId - b.messageId,
      )
      const members = [...Map.groupBy(origins, (e) => e.personKey).values()].map((v) => v[0])
      if (members.length < min) return []
      return [
        {
          ca,
          count: members.length,
          span: members.at(-1)!.at - members[0].at,
          last: origins.at(-1)!.at,
          members,
          origins,
        },
      ]
    })
    .sort((a, b) => b.count - a.count || b.last - a.last || a.ca.localeCompare(b.ca))
}

import type { FocusStore, Rule } from "./focus-store"
const stamp = (e: Mention) => [e.personKey, e.groupId, e.messageId, e.ca].join("/")
export class Notifications {
  private connectedAt = 0
  private seen?: Set<string>
  private pending = new Set<string>()
  private above = new Set<string>()
  constructor(private store: FocusStore) {}
  reset() {
    this.seen = undefined
    this.pending.clear()
    this.above.clear()
  }
  private matches(events: Mention[], rule: Rule, at: number) {
    return joint(events, at, rule.minutes * 60, rule.min, this.store.eligible).map((match) => {
      const chain = this.store.verified(match.ca)!
      const key = chain === "solana" ? match.ca : chain + ":" + match.ca
      return { ...match, chain, key }
    })
  }
  rebase(events: Mention[], rule: Rule, at: number) {
    const current = new Set(events.filter((e) => e.at > at - 3600).map(stamp))
    this.seen = current
    for (const key of this.pending) if (!current.has(key)) this.pending.delete(key)
    this.above = new Set(this.matches(events, rule, at).map((m) => m.key))
  }
  sync(events: Mention[], watches: Watch[], rule: Rule, at: number) {
    if (!this.seen) this.connectedAt = at
    const width = rule.minutes * 60
    const recent = events.filter((e) => e.at > at - Math.max(300, width) && e.at <= at)
    const current = new Set(recent.map(stamp))
    const matches = this.matches(recent, rule, at)
    if (this.seen) {
      const changed = new Set<string>()
      for (const key of this.pending) if (!current.has(key)) this.pending.delete(key)
      for (const e of recent.toReversed()) {
        const id = stamp(e)
        if (e.at > this.connectedAt && !this.seen.has(id)) this.pending.add(id)
        const chain = this.store.verified(e.ca)
        if (!chain || !this.pending.delete(id)) continue
        if (e.at > at - width) changed.add(e.ca)
        const w = watches.find((w) => w.personKey === e.personKey)
        if (!w || w.alertMode === "off" || e.at <= at - 300) continue
        if (
          w.alertMode === "first" &&
          events.some((v) => v.personKey === e.personKey && v.ca === e.ca && v.at < e.at)
        )
          continue
        const key = w.alertMode === "first" ? e.personKey + "/" + e.ca : id
        this.store.notify(["person", w.followedAt, chain === "solana" ? key : chain + "/" + key].join("/"), {
          kind: "person", chain, ca: e.ca, at, origins: [e],
        })
      }
      if (rule.enabled)
        for (const m of matches) {
          if (this.above.has(m.key) || !changed.has(m.ca) || this.store.cooling(m.ca, at, m.chain)) continue
          this.store.notify("joint/" + m.key + "/" + at, {
            kind: "joint", chain: m.chain, ca: m.ca, at, origins: m.origins,
          })
        }
    }
    this.above = new Set(matches.map((m) => m.key))
    this.seen = current
  }
}
