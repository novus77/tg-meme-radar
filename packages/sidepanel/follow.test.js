import { test, expect } from "bun:test"
import { Follower, delay } from "./follow.js"
const a = "0x" + "a".repeat(40),
  b = "0x" + "b".repeat(40),
  c = "0x" + "c".repeat(40)
const url = (ca) => "https://gmgn.ai/bsc/token/" + ca
test("S07 out of order activity and pair resolution cannot overwrite C", async () => {
  const f = new Follower()
  let release
  const old = f.read(() => new Promise((r) => (release = r)))
  await f.read(async () => url(b))
  f.accept({ chain: "bsc", ca: c })
  release(url(a))
  await old
  expect(f.token.ca).toBe(c)
  let resolve
  const pair = f.read(
    async () => "https://dexscreener.com/bsc/" + b,
    () => new Promise((r) => (resolve = r)),
  )
  await Promise.resolve()
  await f.read(async () => url(c))
  resolve({ ca: a })
  await pair
  expect(f.token.ca).toBe(c)
})
test("S08 lock and disabled prevent URL access and manual reset", async () => {
  const f = new Follower()
  await f.read(async () => url(a))
  let reads = 0
  const get = async () => {
    reads++
    return url(b)
  }
  f.lock(true)
  await f.read(get)
  expect(f.token.ca).toBe(a)
  f.enable(false)
  f.lock(false)
  await f.read(get)
  expect(reads).toBe(0)
  f.enable(true)
  await f.read(get)
  expect(f.token.ca).toBe(b)
  await f.read(async () => undefined)
  expect(f.token).toBeNull()
})
test("S09 bounded retry", () => expect([0, 1, 2, 3, 4].map(delay)).toEqual([2000, 2000, 5000, 15000, 15000]))
test("S09 resolve retries on recovery only for active page", async () => {
  const f = new Follower()
  const tab = async () => "https://dexscreener.com/bsc/" + a
  await f.read(tab, async () => {
    throw Error("offline")
  })
  expect(f.retry).toBeTrue()
  await f.read(tab, async () => ({ ca: b }), true)
  expect(f.token.ca).toBe(b)
  expect(f.retry).toBeFalse()
  f.enable(false)
  expect(f.retry).toBeFalse()
})

test("lock A, cancel change, unlock on C, manual survives same URL", async () => {
  const f = new Follower()
  await f.read(async () => url(a))
  f.lock(true)
  await f.read(async () => url(b))
  f.accept({ chain: "ethereum", ca: b })
  await f.read(async () => url(c))
  expect(f.token.ca).toBe(a)
  f.lock(false)
  await f.read(async () => url(c))
  expect(f.token.ca).toBe(c)
  f.accept({ chain: "ethereum", ca: b })
  await f.read(async () => url(c))
  expect(f.manual).toBeTrue()
  expect(f.token.chain).toBe("ethereum")
  await f.read(async () => url(b))
  expect(f.manual).toBeFalse()
  expect(f.token.chain).toBe("bsc")
})
test("pool cannot resolve to another chain", async () => {
  const f = new Follower()
  await f.read(
    async () => "https://dexscreener.com/ethereum/" + a,
    async () => ({ chain: "bsc", ca: b }),
  )
  expect(f.token).toBeNull()
  expect(f.error).toBeTruthy()
})
test("confirmed manual choice stays on unsupported pages until next valid target", async () => {
  const f = new Follower()
  await f.read(async () => url(a))
  f.lock(true)
  f.accept({ chain: "ethereum", ca: b }, true)
  await f.read(async () => url(a))
  await f.read(async () => undefined)
  expect(f.token.ca).toBe(b)
  expect(f.manual).toBeTrue()
  await f.read(async () => url(c))
  expect(f.token.ca).toBe(c)
})
test("a cancelled pool lookup cannot revive after hiding or supply a CA on failure", async () => {
  const f = new Follower()
  const tab = async () => "https://dexscreener.com/ethereum/" + a
  const pending = Promise.withResolvers()
  const reading = f.read(tab, () => pending.promise)
  await Promise.resolve()
  f.cancel()
  pending.resolve({ chain: "ethereum", pair: a, ca: b })
  await reading
  expect(f.token).toBeNull()
  await f.read(tab, async () => ({ permanent: true, error: "无法确认基础币" }), true)
  expect(f.token).toBeNull()
  expect(f.retry).toBeFalse()
  expect(f.error).toContain("无法确认")
})
