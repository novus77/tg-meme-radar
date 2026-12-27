import { Database } from "bun:sqlite"
import { z } from "zod"
import { periods } from "./focus"
import type { Stats } from "./stats"
import { discussionChain, type Quote } from "./ranking"

export const receiverState = z.object({
  phase: z.string(),
  lastSync: z.number().optional(),
  error: z.string().default(""),
  bot: z
    .object({
      id: z.int(),
      username: z.string().optional(),
      can_read_all_group_messages: z.boolean().optional(),
      can_join_groups: z.boolean().optional(),
    })
    .nullish(),
  statsVersion: z.number().optional(),
  groups: z
    .array(
      z.object({
        id: z.int(),
        title: z.string(),
        role: z.string(),
        enabled_at: z.int().nullable(),
        last_seen: z.int().nullable(),
        total: z.int(),
        members: z.int(),
        bots: z.int(),
        unknowns: z.int(),
      }),
    )
    .default([]),
  signals: z.array(
    z.object({ sent_at: z.number(), source: z.string(), title: z.string(), addresses: z.string() }),
  ),
})

const command = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("connect"),
    token: z
      .string()
      .trim()
      .regex(/^\d+:[\w-]{20,}$/),
  }),
  z.object({ type: z.literal("disconnect"), bot: z.int() }),
  z.object({ type: z.literal("check"), id: z.int(), bot: z.int() }),
  z.object({ type: z.literal("toggle"), id: z.int(), bot: z.int(), enabled: z.boolean() }),
])

export function writeAllowed(req: Request, origin: string) {
  return (
    req.method === "POST" &&
    req.headers.get("origin") === origin &&
    req.headers.get("content-type")?.split(";")[0].trim() === "application/json"
  )
}

export function deskAction(body: unknown, bot: number | null) {
  const parsed = command.safeParse(body)
  if (!parsed.success) return null
  const action = parsed.data
  if (action.type === "connect") return bot == null ? action : null
  return action.bot === bot ? action : null
}

type Entry = {
  ca: string
  groupId: number
  messageId: number
  sender: number | null
  at: number
  source: string
  effective: number
}
type Person = (
  sender: number,
  groupId: number,
) => { personKey: string; name: string; watched: boolean } | undefined
type Count = { id: number; today: number; unique: number }

export function deskData(path: string, mirror?: Database) {
  const db = mirror ?? new Database(path + ".sqlite", { readonly: true })
  const recent = db.query<Entry, [string, number, number]>(`
    SELECT address AS ca,group_id AS groupId,message_id AS messageId,sender_id AS sender,
      sent_at AS "at",source,effective FROM mention
    WHERE group_id IN (SELECT value FROM json_each(?)) AND sent_at>? AND sent_at<=?
    ORDER BY sent_at DESC,group_id DESC,message_id DESC,address`)
  const filtered = db.query<
    Pick<Entry, "ca" | "groupId" | "at" | "source" | "effective">,
    [string, number, string, string]
  >(`
    SELECT address AS ca,group_id AS groupId,sent_at AS "at",source,effective FROM mention
    WHERE group_id IN (SELECT value FROM json_each(?)) AND sent_at<=?
      AND ((?='solana' AND substr(address,1,2)!='0x') OR address IN (SELECT value FROM json_each(?)))
    ORDER BY sent_at DESC,group_id DESC,message_id DESC,address LIMIT 12`)
  function latest(data: Stats, chain: string, quotes: Map<string, Quote>) {
    // Older receivers truncate before the market service can separate BSC from Ethereum.
    if (chain === "all") return data.recent
    const addresses =
      chain === "solana" ? [] : [...quotes].filter(([ca, q]) => discussionChain(ca, q) === chain).map(([ca]) => ca)
    if (chain !== "solana" && !addresses.length) return []
    return filtered
      .all(JSON.stringify(data.groupIds), data.asOf, chain, JSON.stringify(addresses))
      .map((row) => ({ ...row, effective: Boolean(row.effective) }))
  }
  const totals = db.query<Count, [number, number]>(`
    SELECT group_id AS id,count(*) AS today,count(DISTINCT address) AS "unique" FROM mention
    WHERE effective=1 AND sent_at>=? AND sent_at<=? GROUP BY group_id`)
  function read(data: Stats, chain: string, quotes: Map<string, Quote>, person?: Person) {
    const ids = new Set<number>()
    const firsts = new Map(data.rows.map((row) => [row.ca, row.firsts[0]]))
    const lower = data.asOf - data.window * 60
    const events = recent.all(JSON.stringify(data.groupIds), lower, data.asOf).flatMap((row) => {
      const q = quotes.get(row.ca)
      const network = discussionChain(row.ca, q)
      if (chain !== "all" && chain !== network) return []
      const confirmed = !!q?.ok && network === q.chain && network !== "evm"
      const effective = !!row.effective
      const first = firsts.get(row.ca)
      const member = row.source === "member" ? row.sender : null
      if (confirmed && effective && member != null) ids.add(member)
      return [
        {
          ca: row.ca,
          groupId: row.groupId,
          at: row.at,
          source: row.source,
          chain: network,
          confirmed,
          effective,
          first:
            confirmed && effective && first?.group_id === row.groupId && first.message_id === row.messageId,
          ...(member == null ? undefined : person?.(member, row.groupId)),
        },
      ]
    })
    const daily = Object.fromEntries(
      totals
        .all(periods(data.asOf).today, data.asOf)
        .map((row) => [row.id, { today: row.today, unique: row.unique }]),
    )
    return { accounts: ids.size, events, daily }
  }
  return {
    read,
    latest,
    close: () => {
      if (!mirror) db.close()
    },
  }
}
