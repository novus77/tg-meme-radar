import { afterEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { openStore } from "./store"
import { createToastSource } from "./web-toast-source"
import { focusApi } from "./focus-api"
import { legacy } from "./legacy"
import type { Quote } from "./ranking"

const ca = "A".repeat(44)
const evm = "0x" + "Ab".repeat(20)
const start = 1700000000
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function fixture(v1 = false) {
  const root = mkdtempSync(tmpdir() + "/toast-")
  const path = root + "/1.sqlite"
  const store = openStore(path)
  const bridge = v1 ? legacy(1, path) : undefined
  const source = createToastSource(v1 ? root + "/missing" : path, bridge?.mirror)
  const focus = focusApi(1, root + "/1", bridge?.mirror)
  const cache = new Map<string, Quote>()
  let update = 0
  function send(id: number, sender: number, text: string, sec = 0, group = -1, edit = false) {
    const message = {
      message_id: id,
      from: { id: sender, is_bot: sender === 99 },
      date: start + sec,
      text,
      chat: { id: group, title: "群" + -group, type: "group" },
    }
    store.ingest(
      [{ update_id: ++update, ...(edit ? { edited_message: message } : { message }) }],
      start + sec,
    )
  }
  for (const group of [-1, -2]) {
    send(1, 1, "注册群", -2, group)
    store.toggle(group, true, start - 2)
  }
  function read(sec: number) {
    bridge?.update(start + sec, "接收中")
    const stats = (bridge ?? store).stats({ window: 5, chain: "all", selected: null })
    focus.sync(stats, cache, true, bridge?.version())
    return source.read(stats, cache, focus, (start + sec) * 1000)
  }
  cleanup.push(() => {
    focus.close()
    source.close()
    bridge?.close()
    store.close()
    rmSync(root, { recursive: true })
  })
  return { send, read, cache, source, bridge, focus, store }
}

for (const mirror of [false, true]) {
  test("baseline, same-second edits, retractions, reappearance and cooldown, mirror=" + mirror, () => {
    const f = fixture(mirror)
    f.send(2, 10, ca)
    expect(f.read(0)).toEqual([])
    f.send(3, 10, ca)
    f.send(4, 99, ca)
    f.send(5, 20, ca + " " + evm + " " + evm)
    f.send(6, 20, ca, 0, -2)
    const rows = f.read(0)
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((e) => e.eventId)).size).toBe(3)
    const first = rows.find((e) => e.ca === ca && e.group === "群1")!
    expect(first.counts).toEqual({ people: 2, groups: 2, mentions: 3 })
    expect(rows.find((e) => e.ca === evm.toLowerCase())).toMatchObject({ chain: null, quote: null })
    expect(f.read(0)).toEqual([])
    f.send(5, 20, evm, 0, -1, true)
    const revised = f.read(1)
    expect(revised).toContainEqual({ ...first, operation: "retract", revision: 2 })
    expect(revised.find((e) => e.group === "群2")?.counts.mentions).toBe(2)
    f.send(5, 20, evm + " " + ca, 0, -1, true)
    expect(f.read(2)).toContainEqual({ ...first, revision: 3 })
    if (mirror) {
      f.source.close()
      expect(f.bridge!.mirror.query("SELECT 1 AS ok").get()).toEqual({ ok: 1 })
    }
  })
}

test("out of order receipt, 30 second rolloff, no cross-chain repricing", () => {
  const f = fixture()
  f.read(0)
  f.send(2, 1, evm, 20)
  const first = f.read(20)[0]
  f.send(3, 2, evm, 10)
  const second = f.read(22)[0]
  expect(second.receivedAtMs - second.sentAtMs).toBe(12000)
  expect(second.counts.mentions).toBe(1)
  const quote = { ok: true, updated: (start + 23) * 1000, status: "", market: "", chain: "bsc", cap: 1024, icon: "https://cdn.dexscreener.com/test.png" }
  f.cache.set(evm.toLowerCase(), quote)
  const resolved = f.read(23)
  expect(resolved).toHaveLength(2)
  expect(resolved.find((e) => e.eventId === first.eventId)).toMatchObject({
    chain: "bsc",
    revision: 2,
    counts: { mentions: 2 },
    quote: { cap: 1024, icon: quote.icon },
  })
  f.cache.set(evm.toLowerCase(), { ...quote, chain: "ethereum" })
  expect(f.read(24).every((e) => e.quote === null && e.chain === "bsc")).toBe(true)
  f.send(4, 3, evm, 51)
  expect(f.read(51).find((e) => e.chain === "ethereum")?.counts.mentions).toBe(1)
})

test("actual focus notices upgrade, respect person off, first only, joint and unwatch", () => {
  const f = fixture()
  f.send(2, 1, evm)
  f.send(3, 2, evm)
  f.read(0)
  const people = [1, 2].map((sender) => f.focus.identity(sender, -1)!.personKey)
  people.forEach((personKey, i) => {
    expect(
      f.focus.mutate(
        "watch",
        {
          bot: 1,
          personKey,
          alias: i ? "乙" : "甲",
          category: "研究",
          level: "重点",
          groupIds: null,
          alertMode: i ? "off" : "first",
        },
        start,
      ),
    ).toBe(true)
  })
  f.send(4, 1, ca, 1)
  f.send(5, 2, ca, 2)
  const rows = f.read(2)
  expect(rows.map((e) => e.eligible)).toEqual([["normal"], ["normal"]])
  const quote = { ok: true, chain: "solana", updated: (start + 3) * 1000, status: "", market: "", cap: 55 }
  f.cache.set(ca, quote)
  const upgraded = f.read(3)
  expect(upgraded[0]).toMatchObject({ actor: "甲", eventId: rows[0].eventId, eligible: ["normal", "person"] })
  expect(upgraded[1]).toMatchObject({ actor: "乙", eventId: rows[1].eventId, eligible: ["normal", "joint"] })
  f.cache.set(ca, { ...quote, reason: "low_liquidity" })
  expect(f.read(4)[0].quote?.cap).toBeUndefined()
  f.send(6, 1, ca, 5, -2)
  expect(f.read(5).find((e) => e.group === "群2")?.eligible).toEqual(["normal"])
  f.focus.mutate("unwatch", { bot: 1, personKey: people[0] }, start + 6)
  const changed = f.read(6)
  expect(changed.find((e) => e.eventId === rows[1].eventId)?.eligible).toEqual(["normal"])
  expect(changed.some((e) => e.actor === "甲")).toBe(false)
})

test("100 committed person hits survive the 50-row focus history limit", () => {
  const f = fixture()
  f.send(2, 1, ca)
  f.read(0)
  const personKey = f.focus.identity(1, -1)!.personKey
  expect(
    f.focus.mutate(
      "watch",
      {
        bot: 1,
        personKey,
        alias: "甲",
        category: "研究",
        level: "重点",
        groupIds: [-1],
        alertMode: "all",
      },
      start,
    ),
  ).toBe(true)
  const tokens = Array.from({ length: 100 }, (_, i) => "0x" + i.toString(16).padStart(40, "0"))
  for (const token of tokens)
    f.cache.set(token, {
      ok: true,
      chain: "ethereum",
      updated: (start + 1) * 1000,
      status: "",
      market: "",
    })
  f.send(3, 1, tokens.join(" "), 1)
  f.send(4, 1, tokens[0], 1, -2)
  const rows = f.read(1)
  expect(rows).toHaveLength(101)
  expect(rows.filter((e) => e.eligible.includes("person"))).toHaveLength(100)
  expect(rows.find((e) => e.group === "群2")).toMatchObject({ actor: "群成员", eligible: ["normal"] })
  expect(f.read(2)).toEqual([])
})

test("late earlier member message replaces the effective row, rolloff excludes previous arrivals", () => {
  const f = fixture()
  f.read(0)
  f.send(2, 1, ca, 10)
  const old = f.read(10)[0]
  f.send(3, 1, ca, 5)
  const change = f.read(11)
  expect(change).toHaveLength(2)
  expect(change[0]).toMatchObject({ eventId: old.eventId, operation: "retract" })
  expect(change[1]).toMatchObject({ operation: "upsert", counts: { mentions: 1 } })
  f.send(4, 2, ca, 42)
  expect(f.read(42)).toMatchObject([{ counts: { mentions: 1, people: 1 } }])
})

test("fresh estimated launch progress, conflict, mismatched denominator and stale pricing", () => {
  const f = fixture()
  f.read(0)
  f.send(2, 1, ca, 1)
  const now = (start + 1) * 1000
  const q: Quote = {
    ok: true,
    updated: now,
    market: "",
    status: "",
    chain: "solana",
    change: 0,
    cap: 100,
    launchProgress: {
      state: "ready",
      source: "pump",
      fetchedAtMs: now,
      sourceAtMs: now,
      reason: null,
      data: {
        assetKey: "solana:" + ca,
        protocol: "pump",
        version: null,
        instance: null,
        phase: "active",
        basis: "sold",
        numeratorRaw: "1",
        denominatorRaw: "2",
        upperRaw: null,
        unit: null,
        ratioPct: "50.00",
        verification: "estimated",
        snapshot: { height: 1, observedAtMs: now, finality: "finalized" },
        expiresAtMs: now + 30000,
        revision: 1,
      },
    },
  }
  f.cache.set(ca, q)
  expect(f.read(1)[0].quote).toMatchObject({ progress: "约50.00%", cap: 100, change: 0 })
  q.launchProgress!.data!.denominatorRaw = "0"
  expect(f.read(2)[0].quote?.progress).toBeUndefined()
  q.launchProgress!.data!.denominatorRaw = "2"
  q.launchProgress!.state = "conflict"
  expect(f.read(3)).toEqual([])
  expect(f.read(47)[0].quote?.cap).toBeUndefined()
})
