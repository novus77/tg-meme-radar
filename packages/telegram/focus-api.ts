import { Database } from "bun:sqlite"
import { z } from "zod"
import { openFocus, readMentions, watchInput, ruleInput, type Mention, type Notice, type Watch } from "./focus-store"
import { activity, joint, Notifications, periods } from "./focus"
import { chainFor } from "./market"
import { discussionChain, type Quote } from "./ranking"
import type { Stats } from "./stats"

const mutation = z.discriminatedUnion("type", [
  watchInput.extend({ bot: z.int(), type: z.literal("watch") }),
  z.object({ bot: z.int(), type: z.literal("unwatch"), personKey: z.uuid() }),
  ruleInput.extend({ bot: z.int(), type: z.literal("rule") }),
])
const label = (key: string) => "成员 · " + key.slice(0, 6).toUpperCase()
type Signal = {
  title: string
  sent_at: number
  source: string
  addresses: string
  group_id: number
  message_id: number
}
export function focusApi(bot: number, path: string, mirror?: Database) {
  const db = mirror ?? new Database(path + ".sqlite", { readonly: true })
  let cache = new Map<string, Quote>()
  const network = (ca: string) => chainFor(ca, cache.get(ca))
  const store = openFocus(bot, path + ".focus.sqlite", network)
  const notices = new Notifications(store)
  let events: Mention[] = []
  let watched: Mention[] = []
  let watches = store.watches()
  let rule = store.rule()
  let groups: Record<string, string> = {}
  let version = ""
  let asOf = 0
  let coverage: Stats["coverage"] | undefined
  let online = false
  let signals: Signal[] = []
  let identities = new Map<string, string>()
  let byPerson = new Map<string, Mention[]>()
  const watchMap = () => new Map(watches.map((w) => [w.personKey, w]))
  let index = watchMap()
  const name = (key: string) => index.get(key)?.alias || label(key)
  const ids = () => Object.keys(groups).map(Number)
  function identity(sender: number, groupId: number) {
    const personKey = store.keyFor(sender)
    if (!personKey) return
    const watch = index.get(personKey)
    if (watch?.groupIds && !watch.groupIds.includes(groupId)) return
    return { personKey, name: name(personKey), watched: !!watch }
  }
  const token = (ca: string, chain = network(ca)) => {
    const q = cache.get(ca)
    const confirmed = store.verified(ca) === chain
    const matched = confirmed && q?.ok && q.chain === chain
    return {
      ca,
      chain,
      symbol: matched ? q.symbol : undefined,
      confirmed,
      cap: matched && !q.stale ? (q.cap ?? null) : null,
    }
  }
  const origin = (e: Mention) => ({
    personKey: e.personKey,
    name: name(e.personKey),
    at: e.at,
    groupId: e.groupId,
    group: groups[e.groupId],
  })
  const show = (e: Mention) => ({ ...origin(e), ...token(e.ca) })
  const allowed = (e: Mention, w?: Watch) => !w?.groupIds || w.groupIds.includes(e.groupId)
  const timeline = (key: string) =>
    (byPerson.get(key) ?? []).filter((e) => allowed(e, index.get(key)) && e.at <= asOf)
  function person(key: string) {
    const rows = timeline(key)
    const day = periods(asOf)
    const count = (start: number) =>
      new Set(rows.filter((e) => e.at >= start && store.confirmed.has(e.ca)).map((e) => e.ca)).size
    return {
      personKey: key,
      name: name(key),
      code: label(key),
      watch: index.get(key),
      today: count(day.today),
      week: count(day.week),
      sources: new Set(rows.map((e) => e.groupId)).size,
      last: rows[0] ? show(rows[0]) : null,
    }
  }
  function refresh() {
    watches = store.watches()
    index = watchMap()
    rule = store.rule()
    watched = activity(
      watches.flatMap((w) => byPerson.get(w.personKey) ?? []),
      watches,
      ids(),
      asOf,
    )
    if (online) notices.rebase(watched, rule, asOf)
  }
  function sync(
    data: Pick<Stats, "groupNames" | "asOf" | "coverage">,
    quotes: Map<string, Quote>,
    connected: boolean,
    revision?: number,
  ) {
    const sourceVersion =
      revision ?? db.query<{ data_version: number }, []>("PRAGMA data_version").get()!.data_version
    const next = JSON.stringify([sourceVersion, data.groupNames])
    const differentGroups = JSON.stringify(groups) !== JSON.stringify(data.groupNames)
    const reset = !online || !connected || data.asOf - asOf > 35
    if (reset) notices.reset()
    coverage = data.coverage
    online = connected
    groups = data.groupNames
    asOf = data.asOf
    cache = quotes
    if (next !== version) {
      events = store.resolve(readMentions(db, ids(), 0, Number.MAX_SAFE_INTEGER))
      byPerson = Map.groupBy(events, (e) => e.personKey)
      signals = db
        .query<Signal, []>(
          `SELECT title,sent_at,source,addresses,group_id,message_id FROM received JOIN groups_seen ON groups_seen.id=received.group_id WHERE addresses!='' AND enabled_at IS NOT NULL ORDER BY sent_at DESC,message_id DESC,group_id DESC LIMIT 30`,
        )
        .all()
      identities = new Map(events.map((e) => [e.groupId + "/" + e.messageId, e.personKey]))
      version = next
    }
    for (const [ca, q] of quotes)
      if (q.ok && q.chain !== "evm" && q.chain === network(ca)) store.confirm(ca, asOf)
    watched = activity(
      watches.flatMap((w) => byPerson.get(w.personKey) ?? []),
      watches,
      ids(),
      asOf,
    )
    if (connected && differentGroups && !reset) notices.rebase(watched, rule, asOf)
    if (connected) notices.sync(watched, watches, rule, asOf)
  }
  // The UI history is capped at 50. Read committed rule hits by id so bursts and
  // INSERT OR IGNORE (first-only alerts) retain the same semantics as Notifications.
  let history: Database | undefined
  function toastNotices(after?: number) {
    history ??= new Database(path + ".focus.sqlite", { readonly: true })
    if (after === undefined) {
      const last = history.query<{ id: number }, []>("SELECT coalesce(max(id),0) AS id FROM notice").get()!
      return { cursor: last.id, hits: [] }
    }
    const rows = history.query<{ id: number; payload: string }, [number, number]>(
      "SELECT id,payload FROM notice WHERE id>? AND bot=? ORDER BY id",
    ).all(after, bot)
    return { cursor: rows.at(-1)?.id ?? after, hits: rows.map((row): Notice => JSON.parse(row.payload)) }
  }
  function toastAllowed(hit: Notice) {
    if (!online || hit.chain !== store.verified(hit.ca)) return false
    if (hit.kind === "joint" && !rule.enabled) return false
    const people = new Set<string>()
    for (const e of hit.origins) {
      const w = index.get(e.personKey)
      if (!w || !allowed(e, w) || e.at < w.followedAt || groups[e.groupId] == null) continue
      if (hit.kind === "person" && w.alertMode === "off") continue
      if (hit.kind === "joint" && e.at <= hit.at - rule.minutes * 60) continue
      if (identities.get(e.groupId + "/" + e.messageId) !== e.personKey) continue
      if (!byPerson.get(e.personKey)?.some((v) =>
        v.groupId === e.groupId && v.messageId === e.messageId && v.ca === hit.ca)) continue
      people.add(e.personKey)
    }
    return people.size >= (hit.kind === "person" ? 1 : rule.min)
  }
  function cards() {
    return signals.map(({ group_id, message_id, ...signal }) => {
      const personKey = identities.get(group_id + "/" + message_id)
      if (personKey && index.get(personKey)?.groupIds && !index.get(personKey)?.groupIds?.includes(group_id))
        return signal
      return personKey
        ? { ...signal, personKey, name: name(personKey), watched: index.has(personKey) }
        : signal
    })
  }
  function alerts() {
    return store
      .notices()
      .filter((n) =>
        n.origins.every(
          (e) =>
            groups[e.groupId] != null &&
            index.has(e.personKey) &&
            allowed(e, index.get(e.personKey)) &&
            e.at >= index.get(e.personKey)!.followedAt,
        ),
      )
      .map((n) => {
        // An untagged legacy 0x notice has no evidence for either network.
        const asset = token(n.ca, n.chain ?? chainFor(n.ca))
        return {
          id: n.id, kind: n.kind, at: n.at, ...asset,
          origins: n.origins.map((e) => ({ ...origin(e), ...asset })),
        }
      })
  }
  function radar(data: Stats, chain: string, keys: string[]) {
    const inScope = (e: Mention) =>
      e.at > data.asOf - data.window * 60 &&
      e.at <= data.asOf &&
      data.groupIds.includes(e.groupId) &&
      (chain === "all" || chain === network(e.ca))
    const rows = watched.filter(inScope)
    const origins = Map.groupBy(
      events.filter((e) => inScope(e) && allowed(e, index.get(e.personKey))),
      (e) => e.ca,
    )
    const tracked = Map.groupBy(rows, (e) => e.ca)
    const people = Object.fromEntries(
      keys.map((key) => {
        const ca = key.split(":")[1]
        const members = [...Map.groupBy(tracked.get(ca) ?? [], (e) => e.personKey).values()].map((v) =>
          show(v[0]),
        )
        const known = new Set(members.map((m) => m.personKey))
        const others = [...Map.groupBy(origins.get(ca) ?? [], (e) => e.personKey).values()]
          .filter((v) => !known.has(v[0].personKey))
          .map((v) => ({ ...show(v[0]), followed: index.has(v[0].personKey) }))
        return [key, { watchedCount: members.length, members, others }]
      }),
    )
    return {
      people,
      summary: { activity: rows.slice(0, 5).map(show), alerts: alerts().slice(0, 3), count: watches.length },
    }
  }
  function panel(time: number, ca?: string, version?: 2) {
    const chains = version === 2 ? ["solana", "bsc", "ethereum"] : ["solana", "bsc"]
    const clean = (e: Mention) => {
      const item = show(e)
      return {
        name: item.name,
        group: item.group,
        at: item.at,
        ca: item.ca,
        chain: item.chain,
        symbol: item.symbol,
        confirmed: item.confirmed,
      }
    }
    const rows = watched.filter(
      (e) => e.at <= time && (!ca || ca === e.ca) && chains.includes(network(e.ca)),
    )
    const shared = joint(rows, time, rule.minutes * 60, rule.min, store.eligible)
      .slice(0, 20)
      .map((m) => ({
        ca: m.ca,
        chain: network(m.ca),
        symbol: cache.get(m.ca)?.symbol,
        count: m.count,
        span: m.span,
        last: m.last,
        members: m.members.map(clean),
      }))
    const start = time - rule.minutes * 60
    return {
      rule: { minutes: rule.minutes, min: rule.min },
      incomplete: !coverage?.since || coverage.since > start || coverage.gaps.some((g) => g.to > start),
      joint: shared,
      activity: ca ? [] : rows.slice(0, 20).map(clean),
    }
  }
  function get(path: string, p: URLSearchParams) {
    const query = (p.get("q") ?? "").trim().toLowerCase()
    const key = p.get("key") ?? ""
    const page = Math.max(0, Number.parseInt(p.get("page") ?? "0") || 0)
    const matches = (k: string) =>
      !query ||
      [name(k), label(k), index.get(k)?.category].some((s) => s?.toLowerCase().includes(query)) ||
      timeline(k).some(
        (e) => groups[e.groupId]?.toLowerCase().includes(query) || e.ca.toLowerCase().includes(query),
      )
    const start = asOf - rule.minutes * 60
    const incomplete =
      ids().length > 0 &&
      (!coverage?.since || coverage.since > start || coverage.gaps.some((g) => g.to > start))
    const base = { bot, asOf, groups, online, rule, incomplete }
    if (path === "people") {
      const keys = [...byPerson.keys()].filter(matches)
      return { ...base, total: keys.length, people: keys.slice(page * 30, page * 30 + 30).map(person) }
    }
    if (path === "token") {
      const ca = p.get("ca")
      const chain = p.get("chain")
      if (chain !== null && (!["solana", "bsc", "ethereum"].includes(chain) || p.getAll("chain").length !== 1))
        return null
      if (chain && ca && discussionChain(ca, cache.get(ca)) !== chain)
        return { ...base, total: 0, events: [] }
      const selected = p.getAll("group").map(Number)
      const rows = events.filter(
        (e) =>
          e.ca === ca &&
          e.at <= asOf &&
          allowed(e, index.get(e.personKey)) &&
          (!selected.length || selected.includes(e.groupId)),
      )
      const pageRows = rows.slice(page * 30, page * 30 + 30)
      return {
        ...base,
        total: rows.length,
        events: pageRows.map(e => chain ? { ...show(e), chain } : show(e)),
      }
    }
    if (path === "person") {
      if (!byPerson.has(key) && !index.has(key)) return null
      const rows = timeline(key)
      return {
        ...base,
        person: person(key),
        total: rows.length,
        events: rows.slice(page * 30, page * 30 + 30).map(show),
      }
    }
    const matchesRule = joint(watched, asOf, rule.minutes * 60, rule.min, store.eligible)
    const list = matchesRule.map((m) => ({
      ...m,
      ...token(m.ca),
      members: m.members.map(show),
      origins: m.origins.map(show),
    }))
    if (path === "joint") return { ...base, joint: list }
    if (path === "activity") {
      const rows = watched.filter(
        (e) =>
          !query ||
          [name(e.personKey), label(e.personKey), e.ca, groups[e.groupId], cache.get(e.ca)?.symbol].some(
            (s) => s?.toLowerCase().includes(query),
          ),
      )
      return { ...base, total: rows.length, activity: rows.slice(page * 30, page * 30 + 30).map(show) }
    }
    if (path !== "snapshot") return null
    return {
      ...base,
      people: watches.map((w) => ({ ...person(w.personKey), matches: matches(w.personKey) })),
      activity: watched.slice(0, 30).map(show),
      joint: list,
      alerts: alerts(),
    }
  }
  function mutate(path: string, body: unknown, now: number) {
    const result = mutation.safeParse({ ...(typeof body === "object" ? body : {}), type: path })
    if (!result.success || result.data.bot !== bot) return false
    const v = result.data
    if (v.type === "rule") store.configure(ruleInput.parse(v))
    else if (v.type === "unwatch") {
      if (!index.has(v.personKey)) return false
      store.unwatch(v.personKey)
    } else {
      if (!byPerson.has(v.personKey) && !index.has(v.personKey)) return false
      if (v.groupIds?.some((id) => !ids().includes(id) && !index.get(v.personKey)?.groupIds?.includes(id)))
        return false
      store.watch(watchInput.parse(v), now)
    }
    refresh()
    return true
  }
  return {
    sync,
    radar,
    panel,
    get,
    mutate,
    cards,
    identity,
    toastNotices,
    toastAllowed,
    interrupt: () => {
      online = false
      notices.reset()
    },
    close() {
      history?.close()
      store.close()
      if (!mirror) db.close()
    },
  }
}
