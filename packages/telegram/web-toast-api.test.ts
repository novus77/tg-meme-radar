import { afterEach, expect, setSystemTime, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createToastApi } from "./web-toast-api"
import type { ToastBatch, ToastEvent, ToastSettings } from "./web-toast-types"

const host = "127.0.0.1:58137"
const origin = "http://" + host
const id = "a".repeat(32)
const extension = "chrome-extension://" + id
const folders: string[] = []
afterEach(() => {
  setSystemTime()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function fixture(folder = mkdtempSync(join(tmpdir(), "toast-"))) {
  if (!folders.includes(folder)) folders.push(folder)
  const api = createToastApi(folder, origin, id)
  const request = (path: string, method: string, headers: Record<string, string>, body?: string) =>
    api.route(new Request(origin + "/alerts/" + path, { method, headers: { host, ...headers }, body }))
  const post = (path: string, body: unknown) =>
    request(path, "POST", { origin: extension, "content-type": "application/json" }, JSON.stringify(body))
  const read = async (): Promise<ToastSettings & { dockingV1: true }> =>
    (await request("preferences", "GET", { origin })).json()
  const pull = async (last?: ToastBatch): Promise<ToastBatch & ToastSettings> =>
    (await post("pull", { session: last?.session ?? null, cursor: last?.cursor ?? null })).json()
  async function enable() {
    const saved = await read()
    saved.prefs.enabled = true
    expect((await post("preferences", saved)).status).toBe(200)
    return pull()
  }
  return { api, folder, request, post, read, pull, enable }
}

function event(index: number): ToastEvent {
  return {
    eventId: String(index), revision: 1, operation: "upsert", receivedAtMs: Date.now(),
    sentAtMs: Date.now() - 60000, chain: null, ca: "0x" + "a".repeat(40),
    eligible: ["normal"], actor: "成员", group: "群",
    counts: { people: null, groups: 1, mentions: 1 }, quote: null,
  }
}

test("only the registered extension and desk can read settings or post", async () => {
  const f = fixture()
  const desk = { "sec-fetch-site": "same-origin", "x-radar-client": "desk" }
  expect((await f.request("preferences", "GET", desk)).status).toBe(200)
  const unauthorized: Record<string, string>[] = [
    {}, { "sec-fetch-site": "same-origin" }, { "x-radar-client": "desk" },
    { ...desk, "sec-fetch-site": "cross-site" }, { ...desk, origin: "null" },
    { origin, host: "evil.test" }, { origin: "https://debot.ai" },
    { origin: "chrome-extension://" + "b".repeat(32) }, { "x-radar-toast": "1" },
  ]
  for (const headers of unauthorized) {
    const result = await f.request("preferences", "GET", headers)
    expect(result.status).toBe(403)
    expect(result.headers.has("access-control-allow-origin")).toBeFalse()
    expect(result.headers.get("cache-control")).toBe("no-store")
  }
  expect((await f.request("pull", "POST", desk)).status).toBe(403)
  const cors = { origin: extension, "access-control-request-method": "POST",
    "access-control-request-headers": "Content-Type, X-Radar-Toast" }
  const result = await f.request("pull", "OPTIONS", cors)
  expect(result.status).toBe(204)
  expect(result.headers.get("access-control-allow-origin")).toBe(extension)
  expect((await f.request("pull", "OPTIONS", { ...cors, origin: "https://evil.test" })).status).toBe(403)
  expect((await f.request("pull", "GET", { origin })).status).toBe(405)
  expect((await f.request("pull", "POST", { origin }, "{}")).status).toBe(415)
  expect((await f.request("pull", "POST", { origin, "content-type": "application/json" }, "{")).status).toBe(400)
  expect((await f.post("pull?url=secret", {})).status).toBe(400)
  for (const body of [{}, { session: null, cursor: -1 }, { session: null, cursor: null, extra: true }])
    expect((await f.post("pull", body)).status).toBe(400)
})

test("strict settings, concurrent version conflicts, persistence and restart", async () => {
  const f = fixture()
  const saved = await f.read()
  expect(saved.prefs).toEqual({
    enabled: false, sites: ["debot"], types: ["normal", "person", "joint"], size: "standard",
    docking: {
      gmgn: { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" },
      debot: { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" },
    },
    position: "tr", safe: true, newest: "top", max: 2, seconds: 8, merge: true, sound: false,
  })
  for (const patch of [
    { enabled: 1 }, { sites: ["evil"] }, { sites: ["dex", "dex"] }, { types: [] },
    { types: ["normal", "normal"] }, { seconds: 6 }, { max: 5 }, { max: 1.5 },
    { position: "left" }, { size: "l" }, { newest: "end" }, { merge: undefined }, { unknown: 1 },
  ]) {
    const result = await f.post("preferences", { ...saved, prefs: { ...saved.prefs, ...patch } })
    expect(result.status).toBe(400)
  }
  saved.prefs.enabled = true
  saved.prefs.seconds = 0
  const results = await Promise.all([f.post("preferences", saved), f.post("preferences", saved)])
  expect(results.map(r => r.status).sort()).toEqual([200, 409])
  const last = await f.pull()
  const restart = fixture(f.folder)
  expect(await restart.read()).toEqual({ version: saved.version + 1, prefs: saved.prefs, dockingV1: true })
  expect(await restart.pull(last)).toMatchObject({ reset: true, events: [] })
})

test("disabled periods never queue events and pull always carries current preferences", async () => {
  const f = fixture()
  expect(f.api.enabled()).toBeFalse()
  const last = await f.enable()
  expect(f.api.enabled()).toBeTrue()
  f.api.publish([event(1)])
  const saved = await f.read()
  saved.prefs.enabled = false
  await f.post("preferences", saved)
  expect(f.api.enabled()).toBeFalse()
  f.api.publish([event(2)])
  expect(await f.pull(last)).toMatchObject({ reset: true, events: [], prefs: saved.prefs, version: saved.version + 1 })
  await f.enable()
  expect(await f.pull(last)).toMatchObject({ reset: true, events: [] })
})

test("reconnect skips stale upserts, advances cursor and preserves withdrawals", async () => {
  const f = fixture()
  const last = await f.enable()
  const now = Date.now()
  setSystemTime(now)
  f.api.publish([event(1)])
  setSystemTime(now + 30001)
  const update = { ...event(1), receivedAtMs: now, revision: 2, quote: { symbol: "TEST" } }
  const recent = event(2)
  const retract = { ...recent, operation: "retract" as const, revision: 2 }
  f.api.publish([update, recent, retract])
  const batch = await f.pull(last)
  expect(batch.events).toEqual([update, recent, retract])
  expect((await f.pull(last)).events).toEqual(batch.events)
  expect((await f.pull(batch)).events).toEqual([])
  setSystemTime(now + 130000)
  expect(await f.pull(last)).toMatchObject({ reset: true, events: [] })
})

test("first subscription, reset, future cursor, overflow and independent pagination", async () => {
  const f = fixture()
  const last = await f.enable()
  f.api.publish(Array.from({ length: 501 }, (_, i) => event(i)))
  for (const input of [undefined, last, { ...last, cursor: 502 }])
    expect(await f.pull(input)).toMatchObject({ reset: true, cursor: 501, events: [], hasMore: false })
  const first = await f.pull({ ...last, cursor: 1 })
  expect(first.events).toHaveLength(50)
  expect(first.hasMore).toBeTrue()
  expect(first.events[0].eventId).toBe("1")
  expect((await f.pull(first)).events[0].eventId).toBe("51")
  expect(await f.pull({ ...last, cursor: 451 })).toMatchObject({ cursor: 501, hasMore: false })
  f.api.reset()
  expect(await f.pull(first)).toMatchObject({ reset: true, events: [] })
})

test("corrupt preferences fail closed without being overwritten", async () => {
  const f = fixture()
  writeFileSync(join(f.folder, "web-toast-preferences.json"), "{")
  const restart = fixture(f.folder)
  expect(restart.api.enabled()).toBeFalse()
  expect((await restart.post("preferences", await f.read())).status).toBe(503)
})

test("desk delivery requires both opt-ins and reflects saved changes immediately", async () => {
  const f = fixture()
  expect(f.api.deskEnabled()).toBeFalse()
  await f.enable()
  expect(f.api.deskEnabled()).toBeFalse()
  const saved = await f.read()
  saved.prefs.sites.push("desk")
  await f.post("preferences", saved)
  expect(f.api.deskEnabled()).toBeTrue()
  const next = await f.read()
  next.prefs.enabled = false
  await f.post("preferences", next)
  expect(f.api.deskEnabled()).toBeFalse()
})

test("rate limits are independent per authorized origin and recover after retry", async () => {
  const f = fixture()
  const now = Date.now()
  setSystemTime(now)
  const get = () => f.request("preferences", "GET", { origin: extension })
  for (let i = 0; i < 120; i++) await get()
  const limited = await get()
  expect(limited.status).toBe(429)
  expect(limited.headers.get("retry-after")).toBe("1")
  expect((await f.request("preferences", "GET", { origin })).status).toBe(200)
  setSystemTime(now + 1000)
  expect((await get()).status).toBe(200)
})

test("only a registered extension can read preferences via explicit JSON null", async () => {
  const f = fixture()
  const saved = await f.read()
  const result = await f.post("preferences", null)
  expect(result.status).toBe(200)
  expect(await result.json()).toEqual(saved)
  const json = { "content-type": "application/json" }
  expect((await f.request("preferences", "POST", { ...json, origin }, "null")).status).toBe(400)
  expect((await f.request("preferences", "POST", { ...json, origin: extension }, "{")).status).toBe(400)
  expect((await f.request("preferences", "POST", json, "null")).status).toBe(403)
  expect(await f.read()).toEqual(saved)
})

test("V1.5 preferences migrate without enabling sites or changing existing layout", async () => {
  const f = fixture()
  const base = await f.read()
  delete base.prefs.docking
  base.prefs.max = 4
  base.prefs.position = "bl"
  base.prefs.enabled = true
  writeFileSync(join(f.folder, "web-toast-preferences.json"), JSON.stringify({ version: 9, prefs: base.prefs }))
  const upgraded = fixture(f.folder)
  const saved = await upgraded.read()
  expect(saved).toMatchObject({ version: 9, dockingV1: true, prefs: base.prefs })
  expect(saved.prefs.docking?.debot).toMatchObject({ mode: "fixed", background: "native" })
  const docking = saved.prefs.docking!
  docking.gmgn = { mode: "follow", width: "match", side: "right", gap: 12, background: "token" }
  expect((await upgraded.post("preferences", saved)).status).toBe(200)
  expect((await upgraded.post("preferences", { version: 10, prefs: base.prefs })).status).toBe(200)
  const restarted = fixture(f.folder)
  expect((await restarted.read()).prefs.docking).toEqual(docking)
  expect((await restarted.pull()).prefs.docking).toEqual(docking)
})

test("invalid site settings are rejected atomically", async () => {
  const f = fixture()
  const saved = await f.read()
  const valid = saved.prefs.docking!
  for (const patch of [{ mode: "global" }, { width: 360 }, { side: "top" }, { gap: 7 },
    { gap: "4" }, { background: "red" }, { extra: true }]) {
    const docking = { ...valid, gmgn: { ...valid.gmgn, ...patch } }
    expect((await f.post("preferences", { ...saved, prefs: { ...saved.prefs, docking } })).status).toBe(400)
  }
  for (const docking of [{ gmgn: valid.gmgn }, { ...valid, dex: valid.debot }, null]) {
    expect((await f.post("preferences", { ...saved, prefs: { ...saved.prefs, docking } })).status).toBe(400)
  }
  expect(await f.read()).toEqual(saved)
})

test("registered extension gets 30 seconds of recovery without changing desk cutoff", async () => {
  const f = fixture()
  const last = await f.enable()
  const now = Date.now()
  setSystemTime(now)
  const first = event(1)
  f.api.publish([first])
  setSystemTime(now + 30000)
  expect((await f.pull(last)).events).toEqual([first])
  const response = await f.request("pull", "POST", { origin, "content-type": "application/json" },
    JSON.stringify({ session: last.session, cursor: last.cursor }))
  expect((await response.json()).events).toEqual([])
  setSystemTime(now + 30001)
  expect((await f.pull(last)).events).toEqual([])
})
