import { createHash, createPublicKey, randomBytes, verify } from "node:crypto"
import { readFileSync } from "node:fs"
import { audit, fail, hash, id, label } from "./lib.js"
import { fixedMode } from "./fixed-wallet.js"
import { exchangeCode } from "./device.js"
export { issueCode } from "./device.js"

const issuer = "https://oauth.telegram.org"
const prefix = "/api/v2/auth"
const lifetime = 7 * 86400
const secret = () => randomBytes(32).toString("base64url")
const challenge = value => createHash("sha256").update(value).digest("base64url")
const schema = readFileSync(import.meta.dir + "/auth.sql", "utf8")
const initialized = new WeakSet()
const privateHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }

function cookieKind(ctx,kind){
  if(ctx.config?.localProduction)return "local_v2_"+kind
  return ctx.config?.receivers&&kind==="admin"?"receiver_admin":kind
}

function cookie(ctx, kind, value, seconds) {
  const secure = ctx.config.origin.startsWith("https:") ? "; Secure" : ""
  return `radar_${cookieKind(ctx,kind)}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`
}

function readCookie(req, kind) {
  const key = "radar_" + kind + "="
  return req.headers.get("cookie")?.split(/;\s*/).find(part => part.startsWith(key))?.slice(key.length)
}

export function identify(ctx) {
  const admin = ctx.req.headers.get("X-Radar-Admin") === "1"
  const authorization = ctx.req.headers.get("authorization")
  const kind = admin ? "admin" : authorization == null ? "web" : "extension"
  const token = authorization == null ? readCookie(ctx.req, cookieKind(ctx,kind)) : /^Bearer ([\w-]+)$/i.exec(authorization)?.[1]
  if (!token || (admin && authorization != null)) return {}
  const session = ctx.db.query("SELECT * FROM sessions WHERE token_hash=? AND kind=? AND revoked_at IS NULL AND expires_at>?")
    .get(hash(token), kind, ctx.now)
  if (!session) return {}
  const user = ctx.db.query("SELECT * FROM users WHERE id=? AND disabled=0 AND role=?")
    .get(session.user_id, admin ? "admin" : "user")
  if (!user) return {}
  if (session.last_seen < ctx.now) {
    ctx.db.query("UPDATE sessions SET last_seen=? WHERE id=?").run(ctx.now, session.id)
    session.last_seen = ctx.now
  }
  return { user, session }
}

export function issue(ctx, user, kind, destination, deviceName) {
  if (!user || user.disabled || (user.role === "admin") !== (kind === "admin")) fail(403, "账号不可用")
  const token = secret()
  const session = id()
  // Rotating an admin session must not count as a new authentication for wallet changes.
  const authenticated=kind==="admin"&&ctx.path==="/auth/refresh"?ctx.session.created_at:ctx.now
  ctx.db.query("INSERT INTO sessions(id,user_id,token_hash,kind,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?,?)")
    .run(session, user.id, hash(token), kind, authenticated, ctx.now, ctx.now + lifetime * 1000)
  audit(ctx.db, user.id, "login", session)
  const expiresAt = ctx.now + lifetime * 1000
  if (deviceName) ctx.db.query("INSERT INTO device_names VALUES(?,?)").run(session, deviceName)
  if (kind === "extension") return Response.json(deviceName ? { token, expiresAt } : { token }, { headers: privateHeaders })
  const headers = new Headers(privateHeaders)
  headers.append("Set-Cookie", cookie(ctx, kind, token, lifetime))
  if (!destination) return Response.json(deviceName ? {
    ok: true, device: { id: session, kind, deviceName, current: true, lastSeen: ctx.now, expiresAt },
  } : { ok: true }, { headers })
  headers.append("Set-Cookie", cookie(ctx, "flow", "", 0))
  headers.set("Location", destination)
  return new Response(null, { status: 303, headers })
}

export async function auth(ctx) {
  const { db, path, method, body, config, user, session, now } = ctx
  if (!path.startsWith("/auth/") && path !== "/devices" && !path.startsWith("/devices/")) return
  if (path === "/auth/code/exchange" && method === "POST") return exchangeCode(ctx, issue)
  if (path === "/auth/demo" && method === "POST") {
    if (config.demo !== true) fail(404, "演示登录未启用")
    if (!["u1", "u2", "u3", "ops"].includes(body.userId) && !(body.userId==="fin" && fixedMode(ctx))) fail(403, "演示账号不可用")
    const kind = body.kind === "extension" ? "extension" : ctx.req.headers.get("X-Radar-Admin") === "1" ? "admin" : "web"
    return db.transaction(() => issue(ctx, db.query("SELECT * FROM users WHERE id=?").get(body.userId), kind))()
  }
  if (path.startsWith("/auth/telegram/") || path.startsWith("/auth/extension/")) {
    if (!initialized.has(db)) {
      db.exec(schema)
      initialized.add(db)
    }
    if (path === "/auth/telegram/start" && method === "GET") return telegram(ctx, "/")
    if (path === "/auth/telegram/callback" && method === "GET") return telegram(ctx)
    if (path === "/auth/extension/authorize" && ["GET", "POST"].includes(method)) return authorize(ctx)
    if (path === "/auth/extension/exchange" && method === "POST") return exchange(ctx)
  }
  if (!user || !session) fail(401, "请重新登录")
  if (path === "/devices" && method === "GET") {
    return { items: db.query("SELECT id,kind,last_seen AS lastSeen,expires_at AS expiresAt,n.name AS deviceName FROM sessions LEFT JOIN device_names n ON n.session_id=sessions.id WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY last_seen DESC")
      .all(user.id, now).map(item => ({ ...item, current: item.id === session.id })) }
  }
  const logout = path === "/auth/logout" && method === "POST"
  const refresh = path === "/auth/refresh" && method === "POST"
  const device = method === "DELETE" && /^\/devices\/([^/]+)$/.exec(path)?.[1]
  if (!logout && !refresh && !device) return
  return db.transaction(() => {
    const target = device || session.id
    if (!db.query("UPDATE sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?")
      .run(now, target, user.id, now).changes) fail(404, "设备不可用")
    audit(db, user.id, "session.revoke", target)
    if (refresh) return issue(ctx, user, session.kind, undefined,
      db.query("SELECT name FROM device_names WHERE session_id=?").get(session.id)?.name)
    if (target !== session.id || session.kind === "extension") return { ok: true }
    return Response.json({ ok: true }, { headers: { ...privateHeaders, "Set-Cookie": cookie(ctx, session.kind, "", 0) } })
  })()
}

function extensionCallback(ctx) {
  const match = /^chrome-extension:\/\/([a-p]{32})$/.exec(ctx.config.extensionOrigin)
  if (!match) fail(503, "未登记扩展")
  return "https://" + match[1] + ".chromiumapp.org/"
}

function authorize(ctx) {
  const callback = extensionCallback(ctx)
  const params = ctx.url.searchParams
  const state = params.get("state")
  const proof = params.get("code_challenge")
  if (!state || !/^[\w-]{16,128}$/.test(state) || !/^[\w-]{43}$/.test(proof)) fail(400, "授权参数无效")
  if (ctx.method === "GET") {
    if (!ctx.user) return telegram(ctx, prefix + "/extension/authorize?" + new URLSearchParams({ state, code_challenge: proof }))
    if (ctx.session.kind !== "web") fail(403, "请使用工作台账号")
    const nonce = secret()
    return new Response(`<!doctype html><meta charset=utf-8><title>扩展授权</title>
      <h2>允许 Meme 雷达扩展访问当前账号？</h2><p>扩展将可读取信号和修改偏好。可在已登录设备中撤销。</p>
      <button>确认授权</button> <button>取消</button><p id="status"></p>
      <script nonce="${nonce}">
      document.buttons = document.querySelectorAll("button")
      document.buttons[1].onclick = () => window.close()
      document.buttons[0].onclick = async () => {
        const response = await fetch(location.href, {method:"POST", headers:{"X-Radar":"v2","Content-Type":"application/json"}, body:'{"session":"${ctx.session.id}"}'})
        if (response.ok) location.replace((await response.json()).redirect)
        else document.getElementById("status").textContent = "授权失败，请重新登录"
      }</script>`, { headers: { ...privateHeaders, "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'` } })
  }
  if (ctx.session?.kind !== "web" || ctx.body.session !== ctx.session.id || ctx.req.headers.get("origin") !== ctx.config.origin ||
    ctx.req.headers.get("X-Radar") !== "v2") fail(403, "请重新确认授权")
  const ticket = secret()
  ctx.db.transaction(() => {
    ctx.db.query("DELETE FROM extension_tickets WHERE expires_at<=?").run(ctx.now)
    ctx.db.query("INSERT INTO extension_tickets VALUES(?,?,?,?,?)")
      .run(hash(ticket), ctx.session.id, proof, ctx.config.extensionOrigin, ctx.now + 60000)
  })()
  return Response.json({ redirect: callback + "?" + new URLSearchParams({ ticket, state }) }, { headers: privateHeaders })
}

function exchange(ctx) {
  extensionCallback(ctx)
  const { ticket, verifier } = ctx.body
  if (ctx.req.headers.get("origin") !== ctx.config.extensionOrigin || typeof ticket !== "string" ||
    typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) fail(403, "扩展授权无效")
  return ctx.db.transaction(() => {
    const row = ctx.db.query("DELETE FROM extension_tickets WHERE digest=? AND challenge=? AND origin=? AND expires_at>? RETURNING session_id")
      .get(hash(ticket), challenge(verifier), ctx.config.extensionOrigin, ctx.now)
    if (!row) fail(401, "授权已失效")
    const user = ctx.db.query("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.id=? AND s.revoked_at IS NULL AND s.expires_at>?")
      .get(row.session_id, ctx.now)
    return issue(ctx, user, "extension")
  })()
}

async function telegram(ctx, destination) {
  if (ctx.config.demo || (ctx.config.telegramEnabled ?? (process.env.RADAR_V2_TELEGRAM === "1")) !== true) fail(503, "Telegram 登录未启用")
  const client = process.env.TELEGRAM_CLIENT_ID
  const password = process.env.TELEGRAM_CLIENT_SECRET
  if (!client || !password) fail(503, "Telegram 登录未配置")
  const redirect_uri = ctx.config.origin + prefix + "/telegram/callback"
  if (destination) {
    const state = secret()
    const browser = secret()
    const nonce = secret()
    const verifier = secret()
    ctx.db.transaction(() => {
      ctx.db.query("DELETE FROM oidc_flows WHERE expires_at<=?").run(ctx.now)
      ctx.db.query("INSERT INTO oidc_flows VALUES(?,?,?,?,?,?)")
        .run(hash(state), hash(browser), nonce, verifier, destination, ctx.now + 300000)
    })()
    const query = new URLSearchParams({ client_id: client, redirect_uri, response_type: "code", scope: "openid profile",
      state, nonce, code_challenge: challenge(verifier), code_challenge_method: "S256" })
    return new Response(null, { status: 302, headers: { ...privateHeaders,
      Location: issuer + "/auth?" + query, "Set-Cookie": cookie(ctx, "flow", browser, 300) } })
  }
  const params = ctx.url.searchParams
  const flow = ctx.db.query("DELETE FROM oidc_flows WHERE state_hash=? AND browser_hash=? AND expires_at>? RETURNING *")
    .get(hash(params.get("state") || ""), hash(readCookie(ctx.req, cookieKind(ctx,"flow")) || ""), ctx.now)
  const code = params.get("code")
  if (!flow || !code || params.has("error")) fail(401, "登录已取消或过期")
  const token = await request("/token", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(client + ":" + password).toString("base64") },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri, client_id: client, code_verifier: flow.verifier }),
  })
  if (!token?.id_token) fail(401, "登录失败")
  const keys = await request("/.well-known/jwks.json")
  const profile = verifyProfile(token.id_token, keys?.keys, client, flow.nonce, ctx.now)
  const user = telegramUser(ctx, profile)
  return issue(ctx, user, user.role === "admin" ? "admin" : "web", user.role === "admin" ? "/admin" : flow.destination)
}

// Only verified OIDC claims or the sender of a trusted private Bot update belong here.
export function telegramUser(ctx, profile) {
  const db = ctx.db
  const telegram = String(profile.telegram)
  if (!/^[1-9]\d*$/.test(telegram) || !Number.isSafeInteger(Number(telegram))) fail(422, "Telegram 身份无效")
  const subject = profile.sub ? issuer + "|" + profile.sub : null
  const user = db.transaction(() => {
    const account = db.query("SELECT * FROM users WHERE telegram_id=?").get(telegram)
    const linked = subject && db.query("SELECT id FROM users WHERE subject=?").get(subject)
    if ((linked && linked.id !== account?.id) || (subject && account?.subject && subject !== account.subject) ||
      (account?.role === "admin" && !linked)) {
      audit(db, account?.id ?? linked.id, "identity.conflict", "telegram")
      return
    }
    if (account?.disabled) fail(403, "账号不可用")
    if (!account) db.query("INSERT INTO users(id,name,telegram_id,subject) VALUES(?,?,?,?)")
      .run(id(), label(profile.name || "Telegram 用户", 128), telegram, subject)
    if (account && subject && !linked) db.query("UPDATE users SET subject=? WHERE id=?").run(subject, account.id)
    return db.query("SELECT * FROM users WHERE telegram_id=?").get(telegram)
  }).immediate()
  if (!user) fail(403, "账号身份不匹配")
  return user
}

async function request(path, options) {
  const response = await fetch(issuer + path, { ...options, redirect: "error", signal: AbortSignal.timeout(8000) })
    .catch(() => fail(503, "Telegram 暂不可用"))
  if (!response.ok) fail(response.status >= 500 ? 503 : 401, "Telegram 登录失败")
  return response.json().catch(() => fail(503, "Telegram 响应无效"))
}

export function verifyProfile(token, keys, client, nonce, now) {
  const parts = typeof token === "string" ? token.split(".") : []
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) fail(401, "登录凭据无效")
  const [head, payload, signature] = parts
  const header = decode(head)
  if (header?.alg !== "RS256" || typeof header.kid !== "string" || !Array.isArray(keys)) fail(401, "签名无效")
  const key = keys.find(item => item?.kid === header.kid && item.kty === "RSA" && (!item.alg || item.alg === "RS256"))
  if (!key || !verify("RSA-SHA256", Buffer.from(head + "." + payload),
    createPublicKey({ key, format: "jwk" }), Buffer.from(signature, "base64url"))) fail(401, "签名无效")
  const claims = decode(payload)
  if (claims?.iss !== issuer || claims.aud !== client || claims.nonce !== nonce ||
    !Number.isSafeInteger(claims.exp) || claims.exp * 1000 <= now ||
    !Number.isSafeInteger(claims.iat) || claims.iat * 1000 > now + 30000 || claims.iat >= claims.exp ||
    (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf * 1000 > now)) ||
    typeof claims.sub !== "string" || !claims.sub.trim() || !Number.isSafeInteger(claims.id) || claims.id <= 0)
    fail(401, "Telegram 身份无效")
  return { sub: claims.sub, telegram: String(claims.id), name: label(claims.name || "Telegram 用户", 128) }
}

function decode(value) {
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString())
  } catch {
    fail(401, "登录凭据无效")
  }
}
