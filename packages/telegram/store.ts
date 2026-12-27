import { Database } from "bun:sqlite"
import { projection } from "./stats"
import { z } from "zod"

const chat = z.object({ id: z.int(), type: z.string(), title: z.string().optional() })
const user = z.object({ id: z.int(), is_bot: z.boolean() })
const message = z.object({
  chat,
  message_id: z.int(),
  date: z.int(),
  from: user.optional(),
  sender_chat: chat.optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  has_protected_content: z.boolean().optional(),
  migrate_to_chat_id: z.int().optional(),
})
export const updates = z.array(
  z.object({
    update_id: z.int(),
    message: message.optional(),
    edited_message: message.optional(),
    my_chat_member: z
      .object({
        chat,
        new_chat_member: z.object({ status: z.string(), is_member: z.boolean().optional() }),
      })
      .optional(),
  }),
)

// Only candidates. A matching string may still be a wallet or pool.
function candidates(text: string) {
  const matches =
    text.match(/(?<![a-zA-Z0-9])(?:0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![a-zA-Z0-9])/g) ?? []
  return [...new Set(matches.map((value) => (value.startsWith("0x") ? value.toLowerCase() : value)))]
}

export function openStore(path: string) {
  const db = new Database(path, { create: true, strict: true })
  db.exec(`
    CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY, next_id INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS groups_seen (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'unknown',
      enabled_at INTEGER, last_seen INTEGER
    );
    CREATE TABLE IF NOT EXISTS received (
      group_id INTEGER, message_id INTEGER, sent_at INTEGER, source TEXT, sender_id INTEGER,
      addresses TEXT, PRIMARY KEY(group_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS recent ON received(sent_at DESC);
  `)
  const index = projection(db)
  const toggle = db.query("UPDATE groups_seen SET enabled_at=? WHERE id=? AND role NOT IN ('left','kicked')")
  const role = db.query(`UPDATE groups_seen SET role=?1,
    enabled_at=CASE WHEN ?1 IN ('left','kicked') THEN NULL ELSE enabled_at END WHERE id=?2`)
  const record = db.query(`INSERT OR IGNORE INTO received VALUES(?,?,?,?,?,?)`)
  const revise = db.query("UPDATE received SET addresses=? WHERE group_id=? AND message_id=?")
  const seen = db.query(`INSERT INTO groups_seen(id,title) VALUES(?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title`)
  const active = db.query("SELECT id FROM groups_seen WHERE id=? AND enabled_at<=?")
  const last = db.query("UPDATE groups_seen SET last_seen=max(coalesce(last_seen,0),?) WHERE id=?")
  const offset = db.query<{ next_id: number }, []>("SELECT next_id FROM cursor WHERE id=1")
  const save = db.query("INSERT OR REPLACE INTO cursor VALUES(1,?)")
  const ingest = db.transaction((batch: z.infer<typeof updates>, at = Math.floor(Date.now() / 1000)) => {
    for (const item of batch) {
      const msg = item.message ?? item.edited_message
      const member = item.my_chat_member?.new_chat_member
      const group = item.my_chat_member?.chat ?? msg?.chat
      if (!group || !["group", "supergroup"].includes(group.type)) continue
      seen.run(group.id, group.title ?? String(group.id))
      if (member) role.run(member.is_member === false ? "left" : member.status, group.id)
      if (msg?.migrate_to_chat_id) role.run("left", group.id)
      if (!msg || msg.has_protected_content || !active.get(group.id, msg.date)) continue
      const text = msg.text ?? msg.caption
      if (!text && !item.edited_message) continue
      const addresses = candidates(text ?? "").join(" ")
      if (item.edited_message) {
        revise.run(addresses, group.id, msg.message_id)
        continue
      }
      const source = msg.sender_chat || !msg.from ? "unknown" : msg.from.is_bot ? "bot" : "member"
      record.run(
        group.id,
        msg.message_id,
        msg.date,
        source,
        source === "unknown" ? null : (msg.from?.id ?? null),
        addresses,
      )
      last.run(msg.date, group.id)
    }
    index.flush()
    index.observe(at)
    const end = batch.at(-1)
    if (end) save.run(end.update_id + 1)
  })
  return {
    close: () => db.close(),
    offset: () => offset.get()?.next_id,
    ingest,
    stats: index.stats,
    interrupt: index.interrupt,
    toggle(id: number, enabled: boolean, now = Math.floor(Date.now() / 1000)) {
      // Telegram dates have second precision. Skip the partial second before activation.
      return toggle.run(enabled ? now + 1 : null, id).changes
    },
    role: (id: number, status: string) => role.run(status, id),
    snapshot() {
      return {
        groups: db
          .query(
            `SELECT g.*, count(r.message_id) AS total,
          count(CASE WHEN source='member' THEN 1 END) AS members,
          count(CASE WHEN source='bot' THEN 1 END) AS bots,
          count(CASE WHEN source='unknown' THEN 1 END) AS unknowns
          FROM groups_seen g LEFT JOIN received r ON r.group_id=g.id
          GROUP BY g.id ORDER BY g.last_seen DESC, g.title`,
          )
          .all(),
        signals: db
          .query(
            `SELECT title, sent_at, source, addresses FROM received
          JOIN groups_seen ON groups_seen.id=received.group_id
          WHERE addresses!='' ORDER BY sent_at DESC, message_id DESC LIMIT 30`,
          )
          .all(),
      }
    },
  }
}
