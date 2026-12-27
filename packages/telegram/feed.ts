import { createToastApi } from "./web-toast-api"
import { createToastSource } from "./web-toast-source"
import { launchOptions } from "./launch-registry"
import { ethereumOptions } from "./eth-detail"
import { marketRoute, type Lookup } from "./market-lookup"
import { createMarketDemand } from "./market-demand"
import { createTokenDetails } from "./token-detail"
import { parseDetail, type Asset, type TokenDetail } from "./token-data"
import { parsePanel, parsePool, projectPanel, resolvePair } from "./sidepanel"
import { focusApi } from "./focus-api"
import type { z } from "zod"
import { Ticker, dispatch } from "./ticker"
import { baselines } from "./baseline"
import { legacy } from "./legacy"
import { options } from "./stats"
import type { Stats } from "./stats"
import { rank, type Quote } from "./ranking"

import { deskAction, deskData, receiverState, writeAllowed } from "./desk-api"

export function serveFeed(
  port = 3766,
  receiverPort = 3765,
  folder = import.meta.dir + "/../../.radar",
  tick: (items: Ticker[], time: number) => void = dispatch,
  fixture?: (asset: Asset) => TokenDetail | null,
  lookup?: Lookup,
) {
  const origin = "http://127.0.0.1:" + port
  const upstream = "http://127.0.0.1:" + receiverPort
  let desk: ReturnType<typeof deskData> | undefined
  const cache = new Map<string, Quote>()
  const tickers = new Map<string, Ticker>()
  const enabled = process.env.RADAR_TOKEN_DETAILS !== "0"
  const eth = ethereumOptions()
  const adapters = launchOptions()
  const extensionId = process.env.RADAR_EXTENSION_ID ?? "paedgfgpobanknkkgoeblaaefpnlnclk"
  const alerts = process.env.RADAR_WEB_TOAST === "1" ? createToastApi(folder, origin, extensionId) : undefined
  const alertCaps = alerts ? { webToastV1: true } : {}
  let source: ReturnType<typeof createToastSource> | undefined
  let scope = ""
  function clearAlerts() {
    source?.close()
    source = undefined
    scope = ""
    alerts?.reset()
  }
  function projectAlerts(data: Stats | undefined) {
    if (!alerts) return
    if (!data || !latest.bot || latest.phase !== "接收中" || !alerts.enabled()) {
      if (source) clearAlerts()
      return
    }
    const key = JSON.stringify([latest.bot.id, latest.groups.filter(g => g.enabled_at != null)
      .map(g => [g.id, g.enabled_at]).sort((a,b) => Number(a[0])-Number(b[0]))])
    if (scope && scope !== key) clearAlerts()
    scope = key
    source ??= createToastSource(folder + "/" + latest.bot.id + ".sqlite", bridge?.mirror)
    alerts.publish(source.read(data, cache, focus, Date.now()))
  }
  const capabilities = {
    ...(eth.time || eth.sale ? { ethereumLaunchV1: true } : {}),
    ...(adapters.solana || adapters.bsc || adapters.ethereum ? {launchProgressV1:true} : {}),
  }
  const details = enabled && !fixture ? createTokenDetails(fetch, eth, adapters) : undefined
  const independent = process.env.RADAR_MARKET_LOOKUP === "1"
  const demand = independent && !lookup && !fixture ? createMarketDemand({ details }) : undefined
  const market = marketRoute(
    origin,
    extensionId,
    enabled,
    independent ? lookup ?? demand?.lookup : undefined,
    capabilities,
  )
  function expanded(asset?: Asset | null) {
    if (!asset || !enabled) return {}
    const now = Date.now()
    const q = tickers.get(asset.ca)?.current(now)
    if (!available || latest.phase !== "接收中" || !q?.ok || q.chain !== asset.chain) return { detail: null }
    const target = { chain: asset.chain, ca: asset.ca }
    return { detail: fixture ? fixture(target) : details?.read(target, q, now) }
  }
  let history: ReturnType<typeof baselines> | undefined
  let latest: z.infer<typeof receiverState> = { phase: "读取中", signals: [], error: "", groups: [] }

  let focus: ReturnType<typeof focusApi> | undefined
  let focusFailed = false
  function disableFocus() {
    focusFailed = true
    focus?.close()
    focus = undefined
    console.error("重点追踪暂不可用，原有榜单继续运行")
  }
  let bridge: ReturnType<typeof legacy> | undefined
  let available = false
  let revision = 0
  let syncKey = ""
  let session = crypto.randomUUID()
  const snapshots = new Map<string, Stats>()
  async function read(search: string) {
    const known = snapshots.get(search)
    if (known) return known
    const query = options(new URL(upstream + "/stats" + search))!
    if (bridge) {
      const data = bridge.stats(query)
      snapshots.set(search, data)
      return data
    }
    const version = revision
    const response = await fetch(upstream + "/stats" + search, { signal: AbortSignal.timeout(3000) })
    if (!response.ok) throw Error("统计读取失败")
    const data: Stats & { bot: number } = await response.json()
    if (version !== revision || !data.bot || data.bot !== latest.bot?.id) throw Error("接收范围已更新")
    const enabled = latest.groups.filter((g) => g.enabled_at != null)
    if (
      enabled.length !== Object.keys(data.groupNames).length ||
      enabled.some((g) => !Object.hasOwn(data.groupNames, g.id))
    )
      throw Error("监控范围已更新")
    snapshots.set(search, data)
    return data
  }

  async function sync() {
    const state = receiverState.parse(
      await fetch(upstream + "/state", { signal: AbortSignal.timeout(3000) }).then((r) => r.json()),
    )
    const key = JSON.stringify([state.bot?.id, state.statsVersion, state.phase, state.lastSync, state.groups])
    if (key !== syncKey) {
      syncKey = key
      revision++
    }
    if (state.bot?.id !== latest.bot?.id || state.statsVersion !== latest.statsVersion) {
      clearAlerts()
      focus?.close()
      focus = undefined
      focusFailed = false
      cache.clear()
      desk?.close()
      desk = undefined
      bridge?.close()
      bridge = undefined
      tickers.clear()
      if (!demand) details?.reset()
      history?.close()
      history = undefined
      if (state.bot) {
        const bot = state.bot.id
        history = await Promise.resolve()
          .then(() => baselines(bot, folder + "/" + bot + ".market.sqlite"))
          .catch(() => {
            console.error("首见库不可用，行情继续刷新")
            return undefined
          })
      }
      session = crypto.randomUUID()
    }
    if (state.bot && (state.statsVersion ?? 0) < 2) {
      bridge ??= legacy(state.bot.id, folder + "/" + state.bot.id + ".sqlite")
      bridge.update(Math.floor((state.lastSync ?? 0) / 1000), state.phase)
    }
    if (state.bot) desk ??= deskData(folder + "/" + state.bot.id, bridge?.mirror)
    latest = state
    snapshots.clear()
    const hour = state.bot ? await read("?window=60") : undefined
    const active = hour?.rows.filter((r) => r.mentions) ?? []
    const hot = state.bot ? rank(await read("?window=15"), "all", cache).boards.hot.slice(0, 10) : []
    if (state.bot && !focusFailed) {
      try {
        focus ??= focusApi(state.bot.id, folder + "/" + state.bot.id, bridge?.mirror)
        focus.sync(await read("?window=60"), cache, state.phase === "接收中", bridge?.version())
      } catch {
        disableFocus()
      }
    }
    const byCa = new Map(active.map((row) => [row.ca, row]))
    const targets = new Set([
      ...(focus?.cards() ?? latest.signals).flatMap((s) => s.addresses.split(" ")),
      ...byCa.keys(),
    ])
    for (const ca of tickers.keys()) if (!targets.has(ca)) tickers.delete(ca)
    for (const ca of targets) {
      const t = tickers.get(ca) ?? new Ticker(ca)
      t.events = history ? (byCa.get(ca)?.firsts ?? []) : []
      t.tier = hot.includes(t.current(Date.now()).chain + ":" + ca)
        ? "hot"
        : byCa.has(ca)
          ? "normal"
          : "recent"
      tickers.set(ca, t)
    }
    if (fixture) {
      const time = Date.now()
      tick([...tickers.values()], time)
      for (const [ca, t] of tickers) cache.set(ca, t.current(time))
    }
    if (alerts) {
      try {
        projectAlerts(hour)
      } catch {
        clearAlerts()
        console.error("讨论弹窗暂不可用，原有榜单继续运行")
      }
    }
    available = true
  }
  let syncing = Promise.resolve()
  function synchronize() {
    syncing = syncing.then(sync).catch(() => {
      clearAlerts()
      focus?.interrupt()
      available = false
    })
    return syncing
  }
  async function update() {
    await synchronize()
    setTimeout(update, 650)
  }

  function poll() {
    const now = Date.now()
    cache.clear()
    for (const [ca, t] of tickers) {
      const quote = t.current(now)
      cache.set(ca, details?.visibleQuote(ca, quote, now) ?? quote)
      if (!history) t.events = []
      if (history && available) {
        try {
          t.persist(history, now)
        } catch {
          console.error("首见报价保存失败，已暂停对比")
          history.close()
          history = undefined
        }
      }
    }
    if (demand) {
      void demand.poll(available ? [...tickers.values()] : [], now)
      return
    }
    if (available) tick([...tickers.values()], now)
    details?.prune(new Map([...cache].map(([ca, q]) => [q.chain + ":" + ca, q])))
    if (available && latest.phase === "接收中") void details?.poll(now)
  }

  function snapshot(data: Stats, chain: string) {
    const recent = desk?.latest(data, chain, cache) ?? data.recent
    const board = rank({ ...data, recent }, chain, cache, history)
    const tracking = focus?.radar(data, chain, board.boards.hot)
    if (tracking) for (const key of board.boards.hot) Object.assign(board.tokens[key], tracking.people[key])
    return { ...board, focus: tracking?.summary }
  }
  const files = new Map([
    ["/", "desk/index.html"],
    ["/radar", "desk/index.html"],
    ["/focus", "desk/index.html"],
    ["/stream", "desk/index.html"],
    ["/groups", "desk/index.html"],
    ["/settings", "desk/index.html"],
    ["/classic/focus", "focus.html"],
    ...["app.js", "ui.js", "style.css", "boards.js", "admin.js", "tracking.js", "token.js"].map(
      (name): [string, string] => ["/desk/" + name, "desk/" + name],
    ),
    ["/focus.js", "focus.js"],
    ["/focus.css", "focus.css"],
    ["/classic/radar", "radar.html"],
    ["/radar.js", "radar.js"],
    ["/radar.css", "radar.css"],
    ["/classic/feed", "feed.html"],
    ["/feed.js", "feed.js"],
    ["/numbers.js", "numbers.js"],
    ["/style.css", "style.css"],
  ])
  if (alerts) {
    files.set("/desk/web-alerts.js", "desk/web-alerts.js")
    files.set("/desk/web-cards.js", "../sidepanel/web-cards.js")
    files.set("/desk/web-settings.js", "../sidepanel/web-settings.js")
  }
  const headers = {
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'none'; img-src 'self' data: https://cdn.dexscreener.com; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "no-referrer",
  }
  Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 8192,
    development: false,
    async fetch(req) {
      if (req.headers.get("host") !== "127.0.0.1:" + port) return new Response(null, { status: 403 })
      const path = new URL(req.url).pathname
      if (path.startsWith("/market/")) return market(req)
      // A snapshot must not combine the next group list with the previous focus projection.
      if (!files.has(path)) await syncing
      if (path.startsWith("/alerts/") && alerts) return alerts.route(req)
      if (path === "/desk/action") {
        const send = (value: unknown, status = 200) => Response.json(value, { status, headers })
        if (!writeAllowed(req, origin)) return send({ error: "仅接受本机页面操作" }, 403)
        const body = await req.json().catch(() => null)
        const item = deskAction(body, latest.bot?.id ?? null)
        if (!available || !item) return send({ error: "状态已变化，请刷新后重试" }, 409)
        const response = await fetch(upstream + "/action", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: upstream },
          body: JSON.stringify(item),
          redirect: "error",
          signal: AbortSignal.timeout(12500),
        }).catch(() => null)
        if (!response?.ok) return send({ error: "接收服务未能处理操作，请检查连接" }, 502)
        const result = await response.json()
        if (result.error) return send({ error: result.error }, 400)
        await synchronize()
        return send({ ok: true, message: result.message })
      }
      if (path === "/desk/snapshot" && req.method === "GET") {
        const send = (value: unknown, status = 200) => Response.json(value, { status, headers })
        const url = new URL(req.url)
        let asset: Asset | null
        try {
          asset = parseDetail(url.searchParams)
        } catch {
          return send({ error: "代币详情参数无效" }, 400)
        }
        url.searchParams.delete("detailChain")
        url.searchParams.delete("detailCa")
        const query = options(url)
        if (!query) return send({ error: "筛选参数无效" }, 400)
        if (!available) return send({ error: "接收服务中断，请检查本机接收进程" }, 503)
        const base = {
          phase: latest.phase,
          error: latest.error,
          lastSync: latest.lastSync ?? 0,
          bot: latest.bot?.id ?? null,
          account: latest.bot ?? null,
          ...(alerts ? { ...alertCaps, webToastDesk: alerts.deskEnabled() } : {}),
        }
        if (!base.bot)
          return send({
            ...base,
            ...expanded(asset),
            groups: [],
            board: null,
            focus: null,
            quotes: {},
            events: [],
          })
        // An older receiver cannot determine the EVM network. Filter only after market identification.
        url.searchParams.delete("chain")
        const prior = revision
        const data = await read(url.search).catch(() => null)
        if (!data || prior !== revision || !desk) return send({ error: "正在重新同步" }, 503)
        const board = snapshot(data, query.chain)
        const rows = desk.read(data, query.chain, cache, focus?.identity)
        return send({
          ...base,
          ...expanded(asset),
          groups: latest.groups.map((g) => ({
            ...g,
            ...(rows.daily[g.id] ??
              (data.asOf && g.enabled_at != null && g.enabled_at <= data.asOf
                ? { today: 0, unique: 0 }
                : {})),
          })),
          board: { ...board, summary: { ...board.summary, accounts: rows.accounts } },
          quotes: Object.fromEntries(cache),
          events: rows.events,
          focus: focus?.get("snapshot", new URLSearchParams()) ?? null,
        })
      }
      if (path.startsWith("/focus/")) {
        const action = path.slice(7)
        const respond = (body: unknown, status = 200) => Response.json(body, { headers, status })
        const f = focus
        if (!available || !f)
          return respond({ error: latest.bot ? "重点追踪暂不可用" : "请先连接机器人" }, 503)
        if (req.method === "GET") {
          const data = f.get(action, new URL(req.url).searchParams)
          return data ? respond(data) : respond({ error: "记录不存在" }, 404)
        }
        if (!writeAllowed(req, origin)) return new Response(null, { status: 403 })
        const body = await req.json().catch(() => null)
        if (f !== focus || !available || latest.phase !== "接收中")
          return respond({ error: "连接已变化，请刷新" }, 409)
        try {
          if (!f.mutate(action, body, Math.floor(Date.now() / 1000)))
            return respond({ error: "成员或监控范围已变化，请核对设置" }, 400)
          clearAlerts()
          return respond({ ok: true })
        } catch {
          return respond({ error: "无法保存关注配置" }, 503)
        }
      }
      if (req.method !== "GET") return new Response(null, { status: 405 })
      if (path.startsWith("/sidepanel/")) {
        const send = (body: unknown, status = 200) => Response.json(body, { headers, status })
        const params = new URL(req.url).searchParams
        if (path === "/sidepanel/resolve") {
          const target = parsePool(params)
          if (!target) return send({ error: "地址无效" }, 400)
          const ca = await resolvePair(target.chain, target.pair).catch(() => null)
          if (ca === null) return send({ error: "交易池查询失败，请重试" }, 502)
          return ca ? send({ ...target, ca }) : send({ error: "无法确认基础币，请手动输入 CA" }, 404)
        }
        if (path === "/sidepanel/status" && !params.size)
          return send(
            {
              version: 1,
              capabilities: { panelV2: true, tokenDetail: enabled, ...capabilities, ...alertCaps },
              session,
              phase: latest.phase,
              connected: !!latest.bot,
              asOf: Math.floor((latest.lastSync ?? 0) / 1000),
            },
            available ? 200 : 503,
          )
        const query = parsePanel(params)
        if (path !== "/sidepanel/snapshot" || !query) return send({ error: "筛选参数无效" }, 400)
        const base = { version: 1, session, phase: latest.phase }
        if (!available) return send({ ...base, error: "接收服务中断" }, 503)
        if (!latest.bot) return send({ ...base, connected: false })
        const prior = revision
        const width = query.view === "activity" ? 60 : query.window
        const data = await read("?window=" + width).catch(() => null)
        if (!data || prior !== revision) return send({ session, error: "正在重新同步" }, 503)
        const status = {
          ...base,
          connected: true,
          asOf: data.asOf,
          groupCount: data.groupIds.length,
          coverage: data.coverage.state,
        }
        if (query.view === "activity")
          return send({ ...status, tracking: focus?.panel(data.asOf, undefined, query.panel) ?? null })
        const board = rank(data, query.chain, cache, history)
        return send({
          ...status,
          ...projectPanel(data, board, cache, query, focus),
          ...expanded(query.view === "token" && query.detail ? query : null),
        })
      }
      if (path === "/feed")
        return Response.json(
          {
            lastSync: latest.lastSync,
            statsVersion: latest.statsVersion,
            bot: latest.bot ? { id: latest.bot.id } : latest.bot,
            signals: focus?.cards() ?? latest.signals,
            phase: available ? latest.phase : "接收服务不可用",
            quotes: Object.fromEntries(cache),
          },
          { headers },
        )
      if (path === "/radar/snapshot") {
        const url = new URL(req.url)
        const input = options(url)
        if (!input) return Response.json({ error: "筛选参数无效" }, { status: 400, headers })
        const failure = () => Response.json({ error: "同步中断" }, { status: 503, headers })
        if (!available) return failure()
        if (!latest.bot)
          return Response.json(
            { phase: latest.phase, bot: null, coverage: { state: "disconnected" } },
            { headers },
          )
        url.searchParams.delete("chain")
        const prior = revision
        const data = await read(url.search).catch(() => null)
        if (!data || prior !== revision || !latest.bot) return failure()
        return Response.json(
          { bot: latest.bot.id, phase: latest.phase, ...snapshot(data, input.chain) },
          { headers },
        )
      }
      const file = files.get(path)
      if (file) return new Response(Bun.file(import.meta.dir + "/" + file), { headers })
      return new Response(null, { status: 404 })
    },
  })
  void update()
  setInterval(poll, 200)
  console.log("Meme 雷达 · " + origin + "/")
}

if (import.meta.main) serveFeed()
