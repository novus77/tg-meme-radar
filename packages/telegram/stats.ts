import { Database } from "bun:sqlite"

export function options(url: URL) {
  const p = url.searchParams
  const window = p.get("window") ?? "15"
  const chain = p.get("chain") ?? "all"
  const groups = p.getAll("group")
  if ([...p.keys()].some((k) => !["chain", "group", "window", "scope"].includes(k))) return
  if (["chain", "scope", "window"].some((k) => p.getAll(k).length > 1)) return
  if (p.has("scope") && (p.get("scope") !== "none" || groups.length)) return
  if (!["all", "solana", "bsc", "ethereum"].includes(chain) || !["5", "15", "60"].includes(window)) return
  if (groups.some((g) => !/^-?[1-9]\d*$/.test(g) || !Number.isSafeInteger(Number(g)))) return
  return {
    window: Number(window),
    chain,
    selected: p.has("scope") ? [] : groups.length ? groups.map(Number) : null,
  }
}

type Options = NonNullable<ReturnType<typeof options>>
type Group = { id: number; title: string; enabled_at: number }
type Span = { group_id: number; start: number; end: number; reason: string }
type Message = {
  group_id: number
  message_id: number
  sent_at: number
  sender_id: number | null
  source: string
  addresses: string
}
type Mention = Omit<Message, "addresses"> & { address: string; effective: number }

export function projection(db: Database) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mention (
        group_id INTEGER, message_id INTEGER, address TEXT, sent_at INTEGER,
        sender_id INTEGER, source TEXT, effective INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(group_id,message_id,address)
      );
      CREATE INDEX IF NOT EXISTS mention_sequence ON mention(group_id,sender_id,address,sent_at,message_id);
      CREATE INDEX IF NOT EXISTS mention_window ON mention(sent_at,group_id);
      CREATE INDEX IF NOT EXISTS mention_first ON mention(address,sent_at,group_id,message_id) WHERE effective=1;
      CREATE TABLE IF NOT EXISTS coverage (
        id INTEGER PRIMARY KEY, group_id INTEGER, start INTEGER, end INTEGER, reason TEXT
      );
      CREATE TABLE IF NOT EXISTS dirty (
        group_id INTEGER, message_id INTEGER, PRIMARY KEY(group_id,message_id)
      );
    `)
    // Triggers also capture writes if an older receiver is used after migration.
    if (!db.query("SELECT 1 FROM sqlite_master WHERE name='mention_insert'").get()) {
      db.exec(`
        INSERT OR IGNORE INTO dirty SELECT group_id,message_id FROM received WHERE addresses!='';
        CREATE TRIGGER mention_insert AFTER INSERT ON received WHEN NEW.addresses!=''
        BEGIN INSERT OR IGNORE INTO dirty VALUES(NEW.group_id,NEW.message_id); END;
        CREATE TRIGGER mention_edit AFTER UPDATE OF addresses ON received WHEN OLD.addresses!=NEW.addresses
        BEGIN INSERT OR IGNORE INTO dirty VALUES(NEW.group_id,NEW.message_id); END;
      `)
    }
  })()
  const changed = db.query<Message, []>("SELECT r.* FROM dirty JOIN received r USING(group_id,message_id)")
  const old = db.query<{ address: string }, [number, number]>(
    "SELECT address FROM mention WHERE group_id=? AND message_id=?",
  )
  const clear = db.query("DELETE FROM mention WHERE group_id=? AND message_id=?")
  const insert = db.query(
    "INSERT INTO mention(group_id,message_id,address,sent_at,sender_id,source) VALUES(?,?,?,?,?,?)",
  )
  const sequence = db.query<Mention, [number, number, string]>(`
    SELECT * FROM mention WHERE group_id=? AND sender_id=? AND address=? AND source='member'
    ORDER BY sent_at,message_id`)
  const mark = db.query("UPDATE mention SET effective=? WHERE group_id=? AND message_id=? AND address=?")
  function flush() {
    const series = new Map<string, [number, number, string]>()
    for (const m of changed.all()) {
      const prior = old.all(m.group_id, m.message_id)
      const addresses = new Set(
        m.addresses
          .split(" ")
          .filter(Boolean)
          .map((a) => (a.startsWith("0x") ? a.toLowerCase() : a)),
      )
      clear.run(m.group_id, m.message_id)
      for (const ca of addresses) insert.run(m.group_id, m.message_id, ca, m.sent_at, m.sender_id, m.source)
      if (m.source !== "member" || m.sender_id === null) continue
      for (const ca of [...addresses, ...prior.map((a) => a.address)]) {
        series.set([m.group_id, m.sender_id, ca].join("/"), [m.group_id, m.sender_id, ca])
      }
    }
    // A late edit can change which later messages survive the 60s cooldown.
    for (const args of series.values()) {
      let last = -Infinity
      for (const m of sequence.all(...args)) {
        const effective = Number(m.sent_at - last >= 60)
        if (effective) last = m.sent_at
        if (effective !== m.effective) mark.run(effective, m.group_id, m.message_id, m.address)
      }
    }
    db.exec("DELETE FROM dirty")
  }
  db.transaction(flush)()

  const enabled = db.query<Group, []>(
    "SELECT id,title,enabled_at FROM groups_seen WHERE enabled_at IS NOT NULL ORDER BY id",
  )
  const open = new Map<number, { id: number; enabled: number }>()
  const begin = db.query("INSERT INTO coverage(group_id,start,end,reason) VALUES(?,?,?,?)")
  const extend = db.query("UPDATE coverage SET end=? WHERE id=?")
  const spans = db.query<Span, []>("SELECT * FROM coverage ORDER BY group_id,start,id")
  const events = db.query<Mention, [number, number]>(
    "SELECT * FROM mention WHERE sent_at>? AND sent_at<=? ORDER BY sent_at,group_id,message_id",
  )
  const latest = db.query<Mention, [string, number, string, number]>(`
    SELECT * FROM mention WHERE group_id IN (SELECT value FROM json_each(?)) AND sent_at<=?
    AND (?='all' OR (address LIKE '0x%')=?)
    ORDER BY sent_at DESC,group_id DESC,message_id DESC LIMIT 12`)
  const groupFirsts = db.query<Pick<Mention, "group_id" | "message_id" | "sent_at">, [string, string]>(`
    SELECT group_id,message_id,sent_at FROM (
      SELECT group_id,message_id,sent_at,row_number() OVER(PARTITION BY group_id ORDER BY sent_at,message_id) AS n
      FROM mention WHERE effective=1 AND address=? AND group_id IN (SELECT value FROM json_each(?))
    ) WHERE n=1 ORDER BY sent_at,group_id`)
  let watermark = 0
  let cause = "启动或重连"
  function interrupt(reason: string) {
    cause = reason
    open.clear()
  }
  function observe(time: number) {
    if (watermark && time - watermark > 35) interrupt("同步超时")
    const groups = enabled.all()
    for (const id of open.keys()) if (!groups.some((g) => g.id === id)) open.delete(id)
    for (const g of groups) {
      if (g.enabled_at > time) continue
      const span = open.get(g.id)
      if (span && span.enabled === g.enabled_at) {
        extend.run(time, span.id)
        continue
      }
      const id = Number(begin.run(g.id, time, time, cause).lastInsertRowid)
      open.set(g.id, { id, enabled: g.enabled_at })
    }
    watermark = time
    cause = "群聊重新开启"
  }

  function stats(input: Options) {
    const groups = enabled.all()
    const selected = groups.filter((g) => input.selected === null || input.selected.includes(g.id))
    const ids = selected.map((g) => g.id)
    const width = input.window * 60
    const start = watermark - width * 2
    const history = spans.all()
    const windows = ids.map((id) => history.filter((row) => row.group_id === id))
    const since =
      ids.length && windows.every((rows) => rows.length)
        ? Math.max(...windows.map((rows) => rows[0].start))
        : null
    const gaps = windows.flatMap((rows) =>
      rows.slice(1).flatMap((span, i) => {
        const from = rows[i].end
        if (span.start <= start || from >= span.start) return []
        return [{ groupId: span.group_id, from, to: span.start, reason: span.reason }]
      }),
    )
    const state = gaps.length ? "gap" : since === null || since > start ? "warming" : "complete"
    const byAddress = new Map<string, Mention[]>()
    for (const m of events.all(start, watermark)) {
      if (!ids.includes(m.group_id)) continue
      const list = byAddress.get(m.address) ?? []
      list.push(m)
      byAddress.set(m.address, list)
    }
    const rows = [...byAddress].flatMap(([ca, all]) => {
      const now = all.filter((m) => m.sent_at > watermark - width)
      if (!now.length) return []
      const valid = now.filter((m) => m.effective)
      const prev = all.filter((m) => m.effective && m.sent_at <= watermark - width)
      const firsts = groupFirsts.all(ca, JSON.stringify(ids))
      const earliest = firsts[0]
      const origins = [...new Set(valid.map((m) => m.group_id))]
        .map((groupId) => ({
          groupId,
          mentions: valid.filter((m) => m.group_id === groupId).length,
        }))
        .sort((a, b) => b.mentions - a.mentions || a.groupId - b.groupId)
      const accounts = new Set(valid.map((m) => m.sender_id))
      const previousAccounts = new Set(prev.map((m) => m.sender_id))
      const priorGroups = new Set(prev.map((m) => m.group_id))
      const buckets = (items: Mention[], left: number) => {
        const counts = Array<number>(Math.min(input.window, 15)).fill(0)
        for (const item of items) counts[Math.floor(((item.sent_at - left - 1) * counts.length) / width)]++
        return counts
      }
      return [
        {
          ca,
          origins,
          raw: now.length,
          mentions: valid.length,
          accounts: accounts.size,
          groups: origins.length,
          bots: now.filter((m) => m.source === "bot").length,
          unknown: now.filter(
            (m) => m.source === "unknown" || (m.source === "member" && m.sender_id === null),
          ).length,
          duplicates: now.filter((m) => m.source === "member" && m.sender_id !== null && !m.effective).length,
          previous: prev.length,
          firsts,
          firstAt: earliest?.sent_at ?? null,
          firstGroupId: earliest?.group_id ?? null,
          lastAt: valid.at(-1)?.sent_at ?? null,
          newAccounts:
            state === "complete" ? [...accounts].filter((id) => !previousAccounts.has(id)).length : null,
          newGroups: state === "complete" ? origins.filter((g) => !priorGroups.has(g.groupId)).length : null,
          trend: buckets(valid, watermark - width),
          priorTrend: buckets(prev, start),
        },
      ]
    })
    // Keep candidates per address until rank can apply the verified chain and the final 12-row limit.
    const evm = input.chain !== "solana"
    const candidates = [...byAddress].flatMap(([ca, items]) =>
      input.chain === "all" || ca.startsWith("0x") === evm ? items.slice(-12) : [],
    )
    const signals =
      candidates.length < 12
        ? latest.all(JSON.stringify(ids), watermark, input.chain, Number(evm))
        : candidates.sort(
            (a, b) => b.sent_at - a.sent_at || b.group_id - a.group_id || b.message_id - a.message_id,
          )
    const recent = signals.map((m) => ({
      ca: m.address,
      groupId: m.group_id,
      at: m.sent_at,
      source: m.source,
      effective: Boolean(m.effective),
    }))
    return {
      asOf: watermark,
      window: input.window,
      groupIds: ids,
      groupNames: Object.fromEntries(groups.map((g) => [g.id, g.title])),
      coverage: { state, since, gaps },
      rows,
      recent,
    }
  }
  return { flush, observe, interrupt, stats }
}

export type Stats = ReturnType<ReturnType<typeof projection>["stats"]>
