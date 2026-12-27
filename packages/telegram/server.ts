import { mkdirSync } from "node:fs"
import { z } from "zod"
import { options } from "./stats"
import { openStore, updates } from "./store"

const host = "127.0.0.1"
const port = 3765
const origin = "http://" + host + ":" + port
const folder = import.meta.dir + "/../../.radar"
const action = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("connect"),
    token: z
      .string()
      .trim()
      .regex(/^\d+:[\w-]{20,}$/),
  }),
  z.object({ type: z.literal("disconnect") }),
  z.object({ type: z.literal("toggle"), id: z.int(), enabled: z.boolean(), bot: z.int() }),
  z.object({ type: z.literal("check"), id: z.int(), bot: z.int() }),
])
const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown(),
  error_code: z.number().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
})
const me = z.object({
  id: z.int(),
  username: z.string(),
  can_read_all_group_messages: z.boolean().optional(),
  can_join_groups: z.boolean().optional(),
})

class Failure extends Error {
  constructor(
    message: string,
    readonly delay = 5,
    readonly stop = false,
  ) {
    super(message)
  }
}

function client(token: string) {
  const cancel = new AbortController()
  async function call(method: string, body = {}) {
    const res = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(method === "getUpdates" ? 30000 : 10000)]),
    })
    const data = envelope.parse(await res.json())
    if (data.ok) return data.result
    if (data.error_code === 401 || data.error_code === 404)
      throw new Failure("Token 无效或已撤销，请重新连接", 0, true)
    if (data.error_code === 409) throw new Failure("接收冲突，请检查 Webhook 或其他轮询程序", 0, true)
    if (data.error_code === 429) throw new Failure("Telegram 限流", data.parameters?.retry_after ?? 30)
    throw new Failure("Telegram 请求失败，请检查机器人权限和网络")
  }
  return { call, cancel }
}

function connection(token: string) {
  const api = client(token)
  const state = {
    phase: "正在验证",
    error: "",
    lastSync: 0,
    gapSince: 0,
    bot: null as z.infer<typeof me> | null,
  }
  return { api, state, store: null as ReturnType<typeof openStore> | null }
}
let current: ReturnType<typeof connection> | undefined

async function receive(session: ReturnType<typeof connection>) {
  const state = session.state
  const call = session.api.call
  const bot = me.parse(await call("getMe"))
  const hook = z.object({ url: z.string() }).parse(await call("getWebhookInfo"))
  if (hook.url) throw new Failure("已配置 Webhook，未更改原配置。请使用专用机器人。")
  if (session !== current) return
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const store = openStore(folder + "/" + bot.id + ".sqlite")
  session.store = store
  state.bot = bot
  state.phase = "正在同步"
  while (session === current) {
    try {
      const batch = updates.parse(
        await call("getUpdates", {
          offset: store.offset(),
          timeout: state.lastSync ? 15 : 0,
          allowed_updates: ["my_chat_member", "message", "edited_message"],
        }),
      )
      if (session !== current) return
      store.ingest(batch)
      state.lastSync = Date.now()
      state.phase = "接收中"
      state.error = ""
    } catch (err) {
      if (session !== current) return
      const failure = err instanceof Failure ? err : new Failure("同步失败，请检查网络或本机存储")
      store.interrupt("接收中断")
      state.gapSince ||= state.lastSync || Date.now()
      state.error = failure.message
      state.phase = failure.stop ? "已停止" : failure.delay + " 秒后重试"
      if (failure.stop) return
      await Bun.sleep(failure.delay * 1000)
    }
  }
}

const files = new Map([
  ["/", "index.html"],
  ["/ui.js", "ui.js"],
  ["/style.css", "style.css"],
])
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}
Bun.serve({
  hostname: host,
  port,
  maxRequestBodySize: 2048,
  development: false,
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (req.headers.get("host") !== host + ":" + port) return new Response(null, { status: 403 })
    const file = files.get(path)
    if (file && req.method === "GET") return new Response(Bun.file(import.meta.dir + "/" + file), { headers })
    const json = (value: unknown) => Response.json(value, { headers })
    if (path === "/state" && req.method === "GET")
      return json({
        statsVersion: 2,
        phase: "未连接",
        error: lastError,
        groups: [],
        signals: [],
        ...current?.state,
        ...current?.store?.snapshot(),
      })
    if (path === "/stats" && req.method === "GET") {
      const query = options(new URL(req.url))
      if (!query) return Response.json({ error: "筛选参数无效" }, { status: 400, headers })
      if (!current?.store) return json({ bot: null, rows: [], coverage: { state: "disconnected" } })
      return json({ bot: current.state.bot?.id, ...current.store.stats(query) })
    }
    if (
      path !== "/action" ||
      req.method !== "POST" ||
      req.headers.get("origin") !== origin ||
      req.headers.get("content-type") !== "application/json"
    )
      return new Response(null, { status: 403 })
    const input = action.safeParse(await req.json().catch(() => null))
    if (!input.success) return json({ error: "请检查 Token 或操作参数" })
    const item = input.data
    if (item.type === "disconnect") {
      current?.api.cancel.abort()
      current?.store?.close()
      current = undefined
      return json({})
    }
    if (item.type === "connect") {
      if (current) return json({ error: "请先断开现有连接" })
      const session = connection(item.token)
      current = session
      void receive(session).catch((err) => {
        session.state.phase = "连接失败"
        session.state.error = err instanceof Failure ? err.message : "无法完成连接，请检查网络和本机存储"
        if (session !== current) return
        current = undefined
        lastError = session.state.error
      })
      lastError = ""
      return json({})
    }
    const session = current
    if (!session?.store || session.state.bot?.id !== item.bot) return json({ error: "请刷新连接状态" })
    if (item.type === "toggle")
      return json(session.store.toggle(item.id, item.enabled) ? {} : { error: "群聊不可用" })
    const result = await session.api
      .call("getChatMember", { chat_id: item.id, user_id: item.bot })
      .catch(() => null)
    const member = z.object({ status: z.string(), is_member: z.boolean().optional() }).safeParse(result)
    if (!member.success || current !== session) return json({ error: "权限查询失败，请检查网络及群内成员状态" })
    session.store.role(item.id, member.data.is_member === false ? "left" : member.data.status)
    return json({ message: "已更新群内角色，实际收消息能力待群内发言验证" })
  },
  error: () => new Response("本地服务处理失败", { status: 500 }),
})
let lastError = ""
console.log("Meme 雷达 · " + origin)
