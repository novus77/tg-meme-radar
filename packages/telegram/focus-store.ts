import { Database } from "bun:sqlite"
import { z } from "zod"

export const watchInput = z.object({
  personKey: z.uuid(),
  alias: z.string().trim().max(36),
  category: z.string().trim().min(1).max(24),
  level: z.enum(["普通", "重点"]),
  groupIds: z.array(z.int()).nonempty().nullable(),
  alertMode: z.enum(["off", "first", "all"]),
})
export type Watch = z.infer<typeof watchInput> & { followedAt: number }
export const ruleInput = z.object({
  enabled: z.boolean(),
  minutes: z.union([z.literal(5), z.literal(15), z.literal(60)]),
  min: z.int().min(2).max(10),
})
export type Rule = z.infer<typeof ruleInput>
type Row = { sender_id: number; groupId: number; messageId: number; at: number; ca: string }
export function readMentions(db: Database, groupIds: number[], from: number, asOf: number) {
  return db
    .query<Row, [string, number, number]>(
      `SELECT sender_id,group_id AS groupId,message_id AS messageId,sent_at AS at,address AS ca
 FROM mention WHERE effective=1 AND source='member' AND sender_id IS NOT NULL
 AND group_id IN (SELECT value FROM json_each(?)) AND sent_at>? AND sent_at<=?
 ORDER BY sent_at DESC,group_id DESC,message_id DESC,address`,
    )
    .all(JSON.stringify(groupIds), from, asOf)
}
type Chain = "solana" | "bsc" | "ethereum"
export type Notice = { kind: "joint" | "person"; ca: string; chain?: Chain; at: number; origins: Mention[] }
export function openFocus(bot: number, path: string, network?: (ca: string) => Chain | "evm") {
  const db = new Database(path, { create: true, strict: true })
  db.exec(
    `CREATE TABLE IF NOT EXISTS person(bot INTEGER,sender_id INTEGER,person_key TEXT UNIQUE,PRIMARY KEY(bot,sender_id))`,
  )
  const find = db.query<{ key: string }, [number, number]>(
    "SELECT person_key AS key FROM person WHERE bot=? AND sender_id=?",
  )
  const add = db.query("INSERT INTO person VALUES(?,?,?)")
  const resolve = db.transaction((rows: Row[]) => {
    const keys = new Map<number, string>()
    return rows.map((r) => {
      const known = keys.get(r.sender_id) ?? find.get(bot, r.sender_id)?.key
      const personKey = known ?? crypto.randomUUID()
      if (!known) add.run(bot, r.sender_id, personKey)
      keys.set(r.sender_id, personKey)
      return { personKey, groupId: r.groupId, messageId: r.messageId, at: r.at, ca: r.ca }
    })
  })
  db.exec(`CREATE TABLE IF NOT EXISTS watch(person_key TEXT PRIMARY KEY,options TEXT,followed_at INTEGER);
 CREATE TABLE IF NOT EXISTS rule(bot INTEGER PRIMARY KEY,options TEXT);
 CREATE TABLE IF NOT EXISTS confirmed(bot INTEGER,ca TEXT,at INTEGER,PRIMARY KEY(bot,ca));
 CREATE TABLE IF NOT EXISTS notice(id INTEGER PRIMARY KEY,bot INTEGER,stamp TEXT,at INTEGER,payload TEXT,UNIQUE(bot,stamp))`)
  function watches(): Watch[] {
    return db
      .query<{ options: string; followed_at: number }, [number]>(
        "SELECT options,followed_at FROM watch JOIN person USING(person_key) WHERE bot=? ORDER BY followed_at DESC",
      )
      .all(bot)
      .map((r) => ({ ...watchInput.parse(JSON.parse(r.options)), followedAt: r.followed_at }))
  }
  function watch(w: z.infer<typeof watchInput>, now: number) {
    db.query(
      "INSERT INTO watch SELECT person_key,?,? FROM person WHERE person_key=? AND bot=? ON CONFLICT(person_key) DO UPDATE SET options=excluded.options",
    ).run(JSON.stringify(w), now + 1, w.personKey, bot)
  }
  function unwatch(key: string) {
    db.query(
      "DELETE FROM watch WHERE person_key IN (SELECT person_key FROM person WHERE person_key=? AND bot=?)",
    ).run(key, bot)
  }
  const readRule = db.query<{ options: string }, [number]>("SELECT options FROM rule WHERE bot=?")
  const rule = () =>
    ruleInput.parse(JSON.parse(readRule.get(bot)?.options ?? '{"enabled":true,"minutes":5,"min":2}'))
  const configure = (value: Rule) =>
    db.query("INSERT OR REPLACE INTO rule VALUES(?,?)").run(bot, JSON.stringify(value))
  const confirmed = new Set(
    db
      .query<{ ca: string }, [number]>("SELECT ca FROM confirmed WHERE bot=?")
      .all(bot)
      .map((r) => r.ca),
  )
  // CA-only history is sufficient for Solana, but cannot distinguish BSC from Ethereum.
  function verified(ca: string): Chain | undefined {
    if (!ca.startsWith("0x")) return confirmed.has(ca) ? "solana" : undefined
    const chain = network?.(ca)
    if (chain === "ethereum" || chain === "bsc") return chain
  }
  const eligible = { has: (ca: string) => verified(ca) !== undefined }
  function confirm(ca: string, at: number) {
    if (confirmed.has(ca)) return
    db.query("INSERT OR IGNORE INTO confirmed VALUES(?,?,?)").run(bot, ca, at)
    confirmed.add(ca)
  }
  function notify(stamp: string, value: Notice & { chain: Chain }) {
    db.query("INSERT OR IGNORE INTO notice(bot,stamp,at,payload) VALUES(?,?,?,?)").run(
      bot,
      stamp,
      value.at,
      JSON.stringify(value),
    )
  }
  function notices(): (Notice & { id: number })[] {
    return db
      .query<{ id: number; payload: string }, [number]>(
        "SELECT id,payload FROM notice WHERE bot=? ORDER BY id DESC LIMIT 50",
      )
      .all(bot)
      .map((r) => ({ ...JSON.parse(r.payload), id: r.id }))
  }
  function cooling(ca: string, at: number, chain: Chain) {
    return !!db
      .query(
        `SELECT 1 FROM notice WHERE bot=? AND at>? AND stamp LIKE 'joint/%'
          AND json_extract(payload,'$.ca')=?
          AND (json_extract(payload,'$.chain')=? OR (?='solana' AND json_extract(payload,'$.chain') IS NULL))
          LIMIT 1`,
      )
      .get(bot, at - 300, ca, chain, chain)
  }
  return {
    bot,
    resolve,
    keyFor: (sender: number) => find.get(bot, sender)?.key,
    notify,
    notices,
    cooling,
    watch,
    watches,
    unwatch,
    confirmed,
    verified,
    eligible,
    confirm,
    rule,
    configure,
    close: () => db.close(),
  }
}
export type FocusStore = ReturnType<typeof openFocus>
export type Mention = ReturnType<FocusStore["resolve"]>[number]
