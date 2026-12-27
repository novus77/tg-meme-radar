import { createHmac, randomInt } from "node:crypto"
import { fail, hash, id, label } from "./lib.js"

function digest(ctx, code) {
  if (!ctx.config.codeSecret) fail(503, "设备登录未配置")
  return createHmac("sha256", ctx.config.codeSecret).update(code).digest("hex")
}

function limited(seconds) {
  return Object.assign(new Error("请在 " + seconds + " 秒后重试"), {
    status: 429, code: "RATE_LIMITED", retryAfter: seconds,
  })
}

export function issueCode(ctx, target) {
  const db = ctx.db
  if (!["web", "extension"].includes(target)) fail(422, "设备类型无效")
  return db.transaction(() => {
    const user = db.query("SELECT id FROM users WHERE id=? AND disabled=0 AND role='user' AND telegram_id IS NOT NULL")
      .get(ctx.user?.id ?? null)
    if (!user) fail(403, "账号不可用")
    db.query("DELETE FROM device_codes WHERE expires_at<=?").run(ctx.now)
    const recent = db.query("SELECT issued_at FROM device_codes WHERE user_id=? AND target=? AND issued_at>? ORDER BY issued_at DESC LIMIT 1 OFFSET 2")
      .get(user.id, target, ctx.now - 60000)
    if (recent) throw limited(Math.ceil((recent.issued_at + 60000 - ctx.now) / 1000))
    db.query("UPDATE device_codes SET invalidated_at=? WHERE user_id=? AND target=? AND consumed_at IS NULL AND invalidated_at IS NULL")
      .run(ctx.now, user.id, target)
    // Reserve even superseded and consumed numbers until their original expiry.
    const insert = db.query(`INSERT INTO device_codes(id,user_id,target,digest,issued_at,expires_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(digest) DO NOTHING`)
    while (true) {
      const code = String(randomInt(100000000)).padStart(8, "0")
      if (insert.run(id(), user.id, target, digest(ctx, code), ctx.now, ctx.now + 300000).changes) return code
    }
  }).immediate()
}

export function exchangeCode(ctx, issue) {
  const db = ctx.db
  const body = ctx.body
  const headers = ctx.req.headers
  const extension = body.target === "extension"
  const origin = extension ? ctx.config.extensionOrigin : ctx.config.origin
  if (!origin || headers.get("origin") !== origin || headers.has("X-Radar-Admin") || ctx.user?.role === "admin" ||
    (extension && (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || headers.has("cookie"))))
    fail(403, "请求来源无效")
  const source = hash(ctx.ip || "unknown")
  const device = hash(JSON.stringify([source, headers.get("user-agent"), body.deviceName]))
  const key = headers.get("Idempotency-Key")
  if (key?.length > 128) fail(422, "请求标识过长")
  const result = db.transaction(() => {
    db.query("DELETE FROM device_failures WHERE at<=?").run(ctx.now - 60000)
    const counts = db.query(`SELECT count(*) total, count(*) FILTER(WHERE source=?) address,
      count(*) FILTER(WHERE device=?) attempts, max(at) FILTER(WHERE device=? AND blocked=1) last FROM device_failures`)
      .get(source, device, device)
    if (counts.last != null) return limited(Math.ceil((counts.last + 60000 - ctx.now) / 1000))
    if (counts.address >= 30 || counts.total >= 300) return limited(60)
    const valid = ["web", "extension"].includes(body.target) && typeof body.code === "string" &&
      /^\d{8}$/.test(body.code) && Object.keys(body).every(k => ["target", "code", "deviceName"].includes(k))
    const name = body.deviceName === undefined ? (extension ? "Chrome 插件" : "工作台") : label(body.deviceName, 80)
    const fingerprint = valid && !name.includes(body.code) && digest(ctx, body.code)
    const user = fingerprint && db.query(`SELECT u.* FROM users u JOIN device_codes c ON u.id=c.user_id
      WHERE c.digest=? AND c.target=? AND c.consumed_at IS NULL AND c.invalidated_at IS NULL
      AND c.expires_at>? AND u.disabled=0 AND u.role='user'`).get(fingerprint, body.target, ctx.now)
    if (!user) {
      // Commit failed attempts before propagating the error to the router.
      db.query("INSERT INTO device_failures VALUES(?,?,?,?)").run(source, device, ctx.now, Number(counts.attempts === 4))
      return Object.assign(new Error("绑定码无效，请重新获取"), { status: 422, code: "CODE_INVALID" })
    }
    const request = key ? hash(JSON.stringify([user.id, key])) : null
    if (request && db.query("SELECT 1 FROM device_codes WHERE request_hash=?").get(request))
      fail(409, "幂等键已使用")
    db.query("UPDATE device_codes SET consumed_at=?,request_hash=? WHERE digest=?").run(ctx.now, request, fingerprint)
    db.query("UPDATE device_failures SET device=NULL WHERE device=?").run(device)
    return issue(ctx, user, body.target, undefined, name)
  }).immediate()
  if (result instanceof Error) throw result
  return result
}
