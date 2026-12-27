import { expect, test } from "bun:test"
import { createHmac, generateKeyPairSync, sign } from "node:crypto"
import { auth, identify, issueCode, telegramUser, verifyProfile } from "./auth.js"
import { openDb, seed } from "./db.js"
import { platformLogin } from "./extension/api.js"

const admin = { "X-Radar-Admin": "1" }
const origin = "http://127.0.0.1:4260"
const extensionOrigin = "chrome-extension://" + "a".repeat(32)
const now = Date.now()

function fixture() {
  const db = openDb()
  seed(db)
  const config = { origin, extensionOrigin, demo: true, telegramEnabled: false, codeSecret: "fixture-only" }
  function context(route, headers = {}, body, method = body ? "POST" : "GET", time = now) {
    const url = new URL("/api/v2" + route, origin)
    const req = new Request(url, { method, headers: { "X-Radar": "v2", origin, ...headers } })
    const ctx = { db, config, url, req, body, method, now: time, path: url.pathname.slice(7) }
    return Object.assign(ctx, identify(ctx))
  }
  async function login(userId, headers = {}) {
    const response = await auth(context("/auth/demo", headers, { userId }))
    expect(await response.json()).toEqual({ ok: true })
    const cookie = response.headers.get("set-cookie")
    expect(cookie).toContain("HttpOnly")
    return cookie.split(";")[0]
  }
  return { context, config, db, login }
}

test("separate admin and user cookies, no cookie fallback for bearer requests", async () => {
  const f = fixture()
  const cookie = await f.login("u1") + "; " + await f.login("ops", admin)
  expect(f.context("/", { cookie }).user.id).toBe("u1")
  expect(f.context("/", { cookie, ...admin }).user.id).toBe("ops")
  expect(f.context("/", { cookie, authorization: "Bearer invalid" }).user).toBeUndefined()
  await expect(auth(f.context("/auth/demo", admin, { userId: "ops", kind: "extension" }))).rejects.toMatchObject({ status: 403 })
  await auth(f.context("/auth/logout", { cookie, ...admin }, {}))
  expect(f.context("/", { cookie, ...admin }).user).toBeUndefined()
  expect(f.context("/", { cookie }).user.id).toBe("u1")
  f.config.demo = false
  await expect(f.login("u1")).rejects.toMatchObject({ status: 404 })
  await expect(auth(f.context("/auth/telegram/start"))).rejects.toMatchObject({ status: 503 })
  f.db.close()
})

test("device ownership, revocation, expiry and disabled users", async () => {
  const f = fixture()
  const web = { cookie: await f.login("u1") }
  const other = { cookie: await f.login("u2") }
  const response = await auth(f.context("/auth/demo", {}, { userId: "u1", kind: "extension" }))
  expect(response.headers.has("set-cookie")).toBe(false)
  const token = (await response.json()).token
  const ext = { authorization: "Bearer " + token }
  const session = f.context("/", ext).session
  expect(session.token_hash).not.toBe(token)
  expect(f.context("/", { cookie: "radar_web=" + token }).user).toBeUndefined()
  const devices = await auth(f.context("/devices", web))
  expect(devices.items).toHaveLength(2)
  expect(devices.items.find(item => !item.current).id).toBe(session.id)
  const path = "/devices/" + session.id
  await expect(auth(f.context(path, other, {}, "DELETE"))).rejects.toMatchObject({ status: 404 })
  expect(f.context("/", ext, undefined, "GET", session.expires_at).user).toBeUndefined()
  await auth(f.context(path, web, {}, "DELETE"))
  expect(f.context("/", ext).user).toBeUndefined()
  const refresh = await auth(f.context("/auth/refresh", web, {}))
  expect(f.context("/", web).user).toBeUndefined()
  const renewed = { cookie: refresh.headers.get("set-cookie").split(";")[0] }
  expect(f.context("/", renewed).user.id).toBe("u1")
  f.db.run("UPDATE users SET disabled=1 WHERE id='u1'")
  expect(f.context("/", renewed).user).toBeUndefined()
  f.db.close()
})

test("real extension client confirms in web session, exchanges only once with matching origin and verifier", async () => {
  const f = fixture()
  const web = { cookie: await f.login("u1") }
  const result = await platformLogin(async options => {
    const url = new URL(options.url)
    expect(url.pathname).toBe("/api/v2/auth/extension/authorize")
    const route = url.pathname.slice("/api/v2".length) + url.search
    const ctx = f.context(route, web)
    const page = await auth(ctx)
    expect(await page.text()).toContain("确认授权")
    const confirmation = await auth(f.context(route, web, { session: ctx.session.id }))
    return (await confirmation.json()).redirect
  }, "https://" + "a".repeat(32) + ".chromiumapp.org/", async (path, token, body) => {
    expect(path).toBe("/auth/extension/exchange")
    expect(token).toBeNull()
    const exchange = (input, from = extensionOrigin) => auth(f.context(path, { origin: from }, input))
    await expect(exchange(body, origin)).rejects.toMatchObject({ status: 403 })
    await expect(exchange({ ...body, verifier: "a".repeat(43) })).rejects.toMatchObject({ status: 401 })
    const response = await exchange(body)
    await expect(exchange(body)).rejects.toMatchObject({ status: 401 })
    return response.json()
  })
  expect(f.context("/", { authorization: "Bearer " + result.token }).user.id).toBe("u1")
  f.db.close()
})

test("local RSA fixture validates OIDC signature and identity claims", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const keys = [{ ...pair.publicKey.export({ format: "jwk" }), kid: "test" }]
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url")
  const seconds = Math.floor(now / 1000)
  function jwt(fields) {
    const data = encode({ kid: "test", alg: "RS256" }) + "." + encode({
      iss: "https://oauth.telegram.org", aud: "123", nonce: "nonce", iat: seconds, exp: seconds + 60,
      id: 456, sub: "789", name: "测试", ...fields,
    })
    return data + "." + sign("RSA-SHA256", Buffer.from(data), pair.privateKey).toString("base64url")
  }
  const check = value => verifyProfile(value, keys, "123", "nonce", now)
  expect(check(jwt())).toEqual({ telegram: "456", sub: "789", name: "测试" })
  expect(() => check(jwt() + "xx")).toThrow()
  for (const fields of [{ iss: "other" }, { aud: "other" }, { nonce: "" }, { exp: seconds }, { id: undefined }, { sub: "" }])
    expect(() => check(jwt(fields))).toThrow()
})

function devices() {
  const f = fixture()
  const ctx = f.context("/")
  ctx.user = telegramUser(ctx, { telegram: "808", name: "新用户" })
  function redeem(code, target = "web", time = now, headers = {}, extra = {}) {
    return auth(f.context("/auth/code/exchange", {
      origin: target === "web" ? origin : extensionOrigin, ...headers,
    }, { code, target, deviceName: "测试设备", ...extra }, "POST", time))
  }
  return { ...f, ctx, redeem }
}

test("verified Telegram identities link once, conflicting claims leave an audit record", () => {
  const f = devices()
  const profile = { telegram: "808", sub: "verified" }
  expect(telegramUser(f.ctx, profile).id).toBe(f.ctx.user.id)
  expect(telegramUser(f.ctx, { telegram: 808 }).id).toBe(f.ctx.user.id)
  expect(() => telegramUser(f.ctx, { ...profile, telegram: "809" })).toThrow()
  expect(() => telegramUser(f.ctx, { ...profile, sub: "other" })).toThrow()
  expect(f.db.query("SELECT count(*) n FROM audit WHERE action='identity.conflict'").get().n).toBe(2)
  expect(() => telegramUser(f.ctx, { telegram: "104" })).toThrow()
  expect(() => issueCode({ ...f.ctx, user: { id: "ops" } }, "web")).toThrow()
  f.db.close()
})

test("codes are scoped, replaced independently, HMAC only, one concurrent winner and independent revoke", async () => {
  const f = devices()
  const old = issueCode(f.ctx, "web")
  const ext = issueCode(f.ctx, "extension")
  const web = issueCode(f.ctx, "web")
  expect(web).toMatch(/^\d{8}$/)
  expect(f.db.query("SELECT digest FROM device_codes WHERE target='web' AND invalidated_at IS NULL").get().digest)
    .toBe(createHmac("sha256", f.config.codeSecret).update(web).digest("hex"))
  for (const code of [old, ext]) await expect(f.redeem(code)).rejects.toMatchObject({ status: 422, code: "CODE_INVALID" })
  await expect(f.redeem(ext, "extension", now, { origin })).rejects.toMatchObject({ status: 403 })
  await expect(f.redeem(web, "web", now, admin)).rejects.toMatchObject({ status: 403 })
  await expect(f.redeem(web, "web", now, {}, { userId: "ops" })).rejects.toMatchObject({ status: 422 })
  const response = await f.redeem(web)
  const cookie = response.headers.get("set-cookie").split(";")[0]
  const summary = await response.json()
  expect(summary.token).toBeUndefined()
  expect(summary.device.id).toBe(f.context("/", { cookie }).session.id)
  const results = await Promise.allSettled([f.redeem(ext, "extension"), f.redeem(ext, "extension")])
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1)
  const accepted = results.find(r => r.status === "fulfilled").value
  expect(accepted.headers.has("set-cookie")).toBe(false)
  const payload = await accepted.json()
  expect(payload.expiresAt).toBeGreaterThan(now)
  const headers = { authorization: "Bearer " + payload.token }
  const list = await auth(f.context("/devices", { cookie }))
  expect(list.items).toHaveLength(2)
  const session = f.context("/", headers).session
  expect(list.items.find(i => !i.current)).toMatchObject({ id: session.id, deviceName: "测试设备" })
  await auth(f.context("/devices/" + session.id, { cookie }, {}, "DELETE"))
  expect(f.context("/", headers).user).toBeUndefined()
  expect(f.context("/", { cookie }).user.id).toBe(f.ctx.user.id)
  await expect(f.redeem(ext, "extension")).rejects.toMatchObject({ status: 422 })
  f.db.close()
})

test("leading zeros, exact expiry, issuance limit and disable invalidate outstanding codes", async () => {
  const f = devices()
  const web = issueCode(f.ctx, "web")
  await expect(f.redeem(web, "web", now + 300000)).rejects.toMatchObject({ status: 422 })
  issueCode(f.ctx, "web")
  issueCode(f.ctx, "web")
  expect(() => issueCode(f.ctx, "web")).toThrow(/60 秒/)
  const ext = issueCode(f.ctx, "extension")
  f.db.query("UPDATE device_codes SET digest=? WHERE target='web' AND invalidated_at IS NULL")
    .run(createHmac("sha256", f.config.codeSecret).update("00112233").digest("hex"))
  await expect(f.redeem(112233)).rejects.toMatchObject({ status: 422 })
  expect((await f.redeem("00112233", "web", now + 299999)).status).toBe(200)
  f.db.query("UPDATE users SET disabled=1 WHERE id=?").run(f.ctx.user.id)
  expect(() => issueCode(f.ctx, "extension")).toThrow()
  f.db.query("UPDATE users SET disabled=0 WHERE id=?").run(f.ctx.user.id)
  await expect(f.redeem(ext, "extension")).rejects.toMatchObject({ status: 422 })
  f.db.close()
})

test("five failures cool down for a full minute from the last attempt", async () => {
  const f = devices()
  const code = issueCode(f.ctx, "web")
  for (const n of [0, 1, 2, 3, 4])
    await expect(f.redeem("bad", "web", now + n * 1000)).rejects.toMatchObject({ status: 422 })
  await expect(f.redeem(code, "web", now + 63000)).rejects.toMatchObject({ status: 429, retryAfter: 1 })
  expect((await f.redeem(code, "web", now + 64000)).status).toBe(200)
  f.db.close()
})

test("session failure rolls back consumption, idempotency key never replays credentials", async () => {
  const f = devices()
  const code = issueCode(f.ctx, "web")
  const headers = { "Idempotency-Key": "fixture-1" }
  f.db.exec("CREATE TRIGGER reject_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'offline'); END")
  await expect(f.redeem(code, "web", now, headers)).rejects.toThrow(/offline/)
  f.db.exec("DROP TRIGGER reject_session")
  expect((await f.redeem(code, "web", now, headers)).status).toBe(200)
  await expect(f.redeem(code, "web", now, headers)).rejects.toMatchObject({ status: 422 })
  const next = issueCode(f.ctx, "web")
  await expect(f.redeem(next, "web", now, headers)).rejects.toMatchObject({ status: 409 })
  expect(f.db.query("SELECT count(*) n FROM sessions").get().n).toBe(1)
  f.db.close()
})

test("rotating names cannot bypass source limit, rotating IPs cannot bypass global limit", async () => {
  const f = devices()
  function attempt(ip, index) {
    const ctx = f.context("/auth/code/exchange", {}, { target: "web", code: "bad", deviceName: String(index) })
    return auth({ ...ctx, ip })
  }
  for (const n of Array.from({ length: 300 }, (_, i) => i)) {
    const ip = "192.0.2." + Math.floor(n / 30)
    await expect(attempt(ip, n)).rejects.toMatchObject({ status: 422 })
    if (n === 29) await expect(attempt(ip, 30)).rejects.toMatchObject({ status: 429 })
  }
  await expect(attempt("192.0.2.100", 301)).rejects.toMatchObject({ status: 429 })
  f.db.close()
})
