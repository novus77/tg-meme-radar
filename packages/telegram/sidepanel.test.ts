import { test, expect } from "bun:test"
import { openStore } from "./store"
import { pairToken, parsePanel, parsePool, projectPanel } from "./sidepanel"
import { rank, type Quote } from "./ranking"
const sol = "So" + "1".repeat(39) + "12"
const pool = "A".repeat(44)
const item = { chainId: "solana", pairAddress: pool, baseToken: { address: sol } }
test("S02 pool must match exact chain and unambiguous base", () => {
  expect(pairToken({ pairs: [item] }, "solana", pool)).toBe(sol)
  const lower = "a".repeat(43)
  const other = "A" + lower.slice(1)
  const parse = (pair: string) => parsePool(new URLSearchParams({ chain: "solana", pair }))
  for (const pair of [lower, other]) expect(parse(pair)).toEqual({ chain: "solana", pair })
  for (const pair of ["I".repeat(44), "A".repeat(32), "z".repeat(44)]) expect(parse(pair)).toBeUndefined()
  expect(pairToken({ pairs: [{ ...item, pairAddress: other }] }, "solana", lower)).toBeUndefined()
  for (const row of [
    { ...item, chainId: "bsc" },
    { ...item, pairAddress: sol },
    { ...item, baseToken: { address: "short" } },
  ])
    expect(pairToken({ pairs: [row] }, "solana", pool)).toBeUndefined()
  expect(
    pairToken({ pairs: [item, { ...item, baseToken: { address: pool } }] }, "solana", pool),
  ).toBeUndefined()
})
test("S03 S04 S10 private fields excluded; full rank beyond top 20, pending and no groups", () => {
  const db = openStore(":memory:")
  const now = 1800000000
  const addresses = Array.from({ length: 22 }, (_, i) => "A".repeat(43) + "ABCDEFGHJKLMNPQRSTUVWX"[i])
  const msg = (id: number, text: string) => ({
    update_id: id,
    message: {
      message_id: id,
      date: now,
      text,
      chat: { id: -1, type: "group", title: "群" },
      from: { id: 77777777, is_bot: false },
    },
  })
  db.ingest([msg(1, "")], now - 1)
  db.toggle(-1, true, now - 1)
  db.ingest(
    addresses.map((a, i) => msg(i + 2, a)),
    now,
  )
  const data = db.stats({ window: 15, chain: "solana", selected: null })
  const cache = new Map<string, Quote>(
    addresses
      .slice(0, 21)
      .map((ca) => [
        ca,
        {
          ok: true,
          chain: "solana",
          status: "ok",
          market: "过期",
          launchProgress: { data:null, source:null, state:"limited", reason:"limited", fetchedAtMs:null, sourceAtMs:null },
          updated: 0,
          stale: true,
          price: "1",
          change: -3,
        },
      ]),
  )
  const board = rank(data, "solana", cache)
  const get = (ca: string) =>
    projectPanel(data, board, cache, { view: "token", chain: "solana", ca, window: 15 })
  expect(get(addresses[20])).toMatchObject({
    token: {
      status: "ranked",
      rank: 21,
      mentions: 1,
      accounts: 1,
      quote: { stale: true },
      origins: [{ name: "群", mentions: 1 }],
    },
  })
  expect(get(addresses[21])).toMatchObject({ token: { status: "pending", heat: null } })
  expect(get(sol)).toMatchObject({ token: { status: "no_mentions", mentions: 0 } })
  const result = projectPanel(data, board, cache, { view: "boards", chain: "all", window: 15 })
  if (!result.boards) throw Error("missing boards")
  expect(result.boards.hot[0].quote?.launchProgress?.state).toBe("limited")
  expect(result.boards.hot.map((t) => t.ca)).toEqual(addresses.slice(0, 20))
  expect(JSON.stringify(result)).not.toMatch(/77777777|personKey|sender_id|groupId/)
  const empty = db.stats({ window: 15, chain: "all", selected: [] })
  expect(
    projectPanel(empty, rank(empty, "all", cache), cache, {
      view: "token",
      chain: "solana",
      ca: sol,
      window: 15,
    }),
  ).toMatchObject({ token: { status: "no_groups", mentions: null } })
  db.close()
})
test("S04 validate sidepanel queries", () => {
  const parse = (q: string) => parsePanel(new URLSearchParams(q))
  expect(parse("view=token&chain=solana&ca=" + sol + "&window=15")).toBeTruthy()
  for (const query of [
    "view=token&chain=bsc&ca=" + sol,
    "view=boards&chain=all&window=300",
    "view=activity&url=foo",
    "view=activity&view=boards",
  ])
    expect(parse(query)).toBeUndefined()
})
import { focusApi } from "./focus-api"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
test("S11 single watched person stays visible; scoped joint records use configured window, no extra reminders", () => {
  const dir = mkdtempSync(tmpdir() + "/panel-")
  const path = dir + "/fixture"
  const db = openStore(path + ".sqlite")
  const f = focusApi(12, path)
  const msg = (id: number, at: number, user: number) => ({
    update_id: id,
    message: {
      message_id: id,
      date: at,
      text: sol,
      chat: { id: -1, type: "group", title: "合成群" },
      from: { id: user, is_bot: false },
    },
  })
  const input = { window: 15, chain: "solana", selected: null }
  const cache = new Map<string, Quote>([
    [sol, { ok: true, status: "ok", chain: "solana", updated: 0, market: "ok", symbol: "SOL" }],
  ])
  db.ingest([msg(1, 1, 1)], 1)
  db.toggle(-1, true, 1)
  db.ingest([msg(2, 10, 2), msg(3, 11, 3)], 11)
  f.sync(db.stats(input), cache, true)
  for (const card of f.cards())
    if ("personKey" in card)
      expect(
        f.mutate(
          "watch",
          {
            bot: 12,
            alias: "别名",
            category: "组",
            level: "重点",
            alertMode: "first",
            personKey: card.personKey,
            groupIds: null,
          },
          11,
        ),
      ).toBeTrue()
  db.ingest([msg(4, 80, 2)], 80)
  f.sync(db.stats(input), cache, true)
  expect(f.panel(80).activity).toHaveLength(1)
  expect(f.panel(80).joint).toHaveLength(0)
  db.ingest([msg(5, 100, 3)], 100)
  const data = db.stats(input)
  f.sync(data, cache, true)
  const get = () => f.get("snapshot", new URLSearchParams())
  const before = get()
  const board = rank(data, "solana", cache)
  const result = projectPanel(data, board, cache, { view: "token", chain: "solana", ca: sol, window: 15 }, f)
  expect(result).toMatchObject({
    token: {
      heat: board.tokens["solana:" + sol].heat,
      joint: { count: 2, span: 20 },
      members: [{ name: "别名" }, { name: "别名" }],
    },
  })
  expect(JSON.stringify(result)).not.toMatch(/personKey|sender_id|messageId|groupId/)
  expect(get()).toEqual(before)
  expect(f.panel(400).joint).toHaveLength(0)
  f.mutate("rule", { bot: 12, enabled: false, min: 2, minutes: 15 }, 100)
  expect(f.panel(400).joint).toHaveLength(1)
  f.close()
  db.close()
  rmSync(dir, { recursive: true })
})

const evm = "0x" + "ab".repeat(20)
const mixed = "0x" + "Ab".repeat(20)
test("T5b explicit panel version and detail opt-in preserve legacy shapes", () => {
  const parse = (q: string) => parsePanel(new URLSearchParams(q))
  const token = "view=token&window=15&chain=ethereum&ca=" + mixed
  const boards = "view=boards&chain=ethereum&window=5"
  expect(parse("view=activity")).toEqual({ view: "activity" })
  expect(parse("view=activity&panel=2")).toEqual({ view: "activity", panel: 2 })
  expect(parse(boards + "&panel=2")).toEqual({ view: "boards", chain: "ethereum", window: 5, panel: 2 })
  expect(parse(token.replace("ethereum", "bsc"))).toEqual({ view: "token", chain: "bsc", ca: evm, window: 15 })
  expect(parse(token + "&panel=2&detail=1")).toEqual({
    view: "token", window: 15, chain: "ethereum", ca: evm, panel: 2, detail: true,
  })
  expect(parse(token + "&panel=2")).not.toHaveProperty("detail")
  for (const q of [
    token, boards, token.replace("ethereum", "bsc") + "&detail=1",
    "view=activity&panel=2&detail=1", "view=activity&panel=1", boards + "&panel=2&detail=1",
    token.replace("ethereum", "eth") + "&panel=2", token + "1&panel=2",
    ...["panel=2", "detail=0", "detail=1&detail=1", "detailCa=" + evm, "chain=bsc", "ca=" + evm]
      .map((extra) => token + "&panel=2&" + extra),
  ]) expect(parse(q)).toBeUndefined()
})

test("T5b Ethereum pool requires explicit version and matching network", () => {
  const parse = (q: string) => parsePool(new URLSearchParams(q))
  const query = "chain=ethereum&pair=" + mixed
  expect(parse(query + "&panel=2")).toMatchObject({ chain: "ethereum", pair: evm })
  expect(parse(query.replace("ethereum", "bsc"))).toEqual({ chain: "bsc", pair: evm })
  for (const suffix of ["", "&panel=1", "&panel=2&panel=2", "&panel=2&detail=1", "&panel=2&extra=0"])
    expect(parse(query + suffix)).toBeUndefined()
  const row = { pairAddress: mixed, chainId: "ethereum", baseToken: { address: mixed } }
  expect(pairToken({ pairs: [row] }, "ethereum", evm)).toBe(evm)
  expect(pairToken({ pairs: [row] }, "bsc", evm)).toBeUndefined()
  for (const chainId of ["ethereum", "bsc"])
    expect(pairToken({ pairs: [{ ...row, chainId, pairAddress: evm }] }, chainId, mixed)).toBe(evm)
})

test("T5b filter before top 20 and isolate same-symbol quotes by chain and address", () => {
  const db = openStore(":memory:")
  const message = (id: number, text: string) => ({
    update_id: id,
    message: { message_id: id, date: 100, text, chat: { id: -1, type: "group", title: "群" },
      from: { id, is_bot: false } },
  })
  db.ingest([message(1, "")], 98)
  db.toggle(-1, true, 99)
  const addresses = Array.from({ length: 20 }, (_, i) => "0x" + i.toString(16).padStart(40, "a"))
  db.ingest([evm, evm, ...addresses].map((ca, i) => message(i + 2, ca)), 100)
  const data = db.stats({ window: 5, chain: "all", selected: null })
  const cache = new Map<string, Quote>([evm, ...addresses].map((ca) => [ca, {
    chain: ca === evm ? "ethereum" : "bsc", ok: true, status: "ok", market: "ok",
    updated: 100, symbol: "SAME", price: ca === evm ? "7" : "1",
  }]))
  const board = rank(data, "all", cache)
  const query = { view: "boards", chain: "all", window: 5 } as const
  const legacy = projectPanel(data, board, cache, query).boards
  expect(legacy?.hot).toHaveLength(20)
  expect(legacy?.hot.every((row) => row.chain === "bsc")).toBeTrue()
  const current = projectPanel(data, board, cache, { ...query, panel: 2 })
  expect(current.boards?.hot).toHaveLength(20)
  expect(current.boards?.hot[0]).toMatchObject({ rank: 1, chain: "ethereum", ca: evm })
  expect(current).not.toHaveProperty("detail")
  const eth = projectPanel(data, board, cache, { ...query, chain: "ethereum", panel: 2 })
  expect(eth.boards?.hot.map((row) => row.ca)).toEqual([evm])
  const token = { view: "token", chain: "ethereum", window: 5, ca: evm, panel: 2 } as const
  expect(projectPanel(data, board, cache, token).token).toMatchObject({ mentions: 2, quote: { price: "7" } })
  expect(projectPanel(data, board, cache, { ...token, chain: "bsc" }).token)
    .toMatchObject({ mentions: 0, symbol: null, quote: null, origins: [], rank: null })
  cache.set(evm, { chain: "bsc", ok: true, status: "ok", market: "ok", updated: 101, price: "1", stale: true })
  expect(projectPanel(data, board, cache, token).token)
    .toMatchObject({ mentions: 0, symbol: null, quote: null, origins: [], rank: null })
  db.close()
})

test("single window zero mentions does not require two windows of growth history", () => {
  const db = openStore(":memory:")
  const now = 1800000000
  const chat = { id: -42, type: "supergroup", title: "test" }
  db.ingest([{update_id: 1, my_chat_member: {chat, new_chat_member: {status: "member"}}}], now - 1000)
  db.toggle(chat.id, true, now - 1000)
  for (let i = 960; i >= 0; i -= 30) db.ingest([], now - i)
  const read = (window: number) => {
    const data = db.stats({window, chain: "all", selected: null})
    expect(data.coverage.state).toBe("warming")
    return projectPanel(data, rank(data, "all", new Map()), new Map(), {
      view: "token", chain: "solana", ca: sol, window,
    })
  }
  expect(read(15)).toMatchObject({windowComplete: true})
  expect(read(60)).toMatchObject({windowComplete: false})
  db.close()
})

test("unique EVM identity without a market pool keeps mentions on its network only", () => {
  const db = openStore(":memory:")
  const now = 1800000000
  const ca = "0x" + "cc".repeat(20)
  const chat = { id: -15, type: "supergroup", title: "sample" }
  db.ingest([{ update_id: 1, my_chat_member: {chat, new_chat_member: {status: "member"}} }], now-2)
  db.toggle(chat.id, true, now-2)
  db.ingest([{update_id: 2, message: {chat, message_id: 2, date: now, text: ca, from: {id: 9, is_bot: false}}}], now)
  const data = db.stats({window: 15, chain: "all", selected: null})
  const cache = new Map<string, Quote>([[ca, {
    ok: false, chain: "evm", signalChain: "ethereum", status: "waiting", market: "no pool", updated: now,
  }]])
  const read = (chain: "ethereum" | "bsc") => {
    const board = rank(data, chain, cache)
    expect(board.boards.hot).toEqual([])
    return projectPanel(data, board, cache, {view:"token", ca, chain, panel:2, window:15})
  }
  expect(read("ethereum")).toMatchObject({token: {mentions: 1, status: "pending"}})
  expect(read("bsc")).toMatchObject({token: {mentions: 0}})
  expect(rank(data,"ethereum",cache).discussions["ethereum:" + ca]).toEqual({mentions:1, accounts:1, groups:1})
  db.close()
})
