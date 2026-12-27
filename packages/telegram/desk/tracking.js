import {
  $,
  $$,
  act,
  block,
  btn,
  check,
  choices,
  clean,
  clock,
  coin,
  colors,
  distinct,
  empty,
  field,
  findBox,
  footer,
  icon,
  label,
  metrics,
  opt,
  options,
  range,
  segmented,
  short,
  since,
  tabs,
  textInput,
  usd,
} from "./ui.js"

const views = ["关注人员", "人员动态", "共同提及", "面板提醒"]
const levels = ["普通", "重点"]
const reminders = { off: "关闭", first: "首次提及", all: "每次提及" }
const categories = ["群主", "研究员", "信号源", "其他"]
const addCategory = "＋ 新建分组"
const thresholds = Object.fromEntries(range(9).map((n) => [n + 2, n + 2 + " 人"]))
const pageSize = 30
const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
  hour12: false,
})
const time = (at) => date.format(at * 1000)
const symbol = (event) => clean(event.symbol || short(event.ca)) + (event.confirmed ? "" : " · 待验证")
const alertChain = (event) => choices.chain[event.chain] || "链待确认"
const startOfDay = (at) => Math.floor((at + 28800) / 86400) * 86400 - 28800
const scope = (data) => JSON.stringify([data.bot, Object.keys(data.groups)])

function face(person) {
  const color = colors[person.personKey.charCodeAt(0) % colors.length]
  return `<span class="user ${color}">${clean(Array.from(person.name).at(-1))}</span>`
}

function personName(person) {
  const star = person.watch?.level === "重点" ? icon("star", 14, "gold") : ""
  return `<span class="person">${face(person)}<strong class="clip" title="${clean(person.name)}">${clean(person.name)}</strong>${star}</span>`
}

function members(item) {
  return [...new Map((item.members ?? item.origins).map((e) => [e.personKey, e.name])).values()]
}

function pager(action, page, total) {
  if (!page && total <= pageSize) return ""
  return `<div class="between">${page ? btn(action, "上一页", "", page - 1) : "<span></span>"}
    <small>第 ${page + 1} 页 · 共 ${total} 条</small>
    ${(page + 1) * pageSize < total ? btn(action, "下一页", "", page + 1) : "<span></span>"}</div>`
}

export function createFocus(ctx) {
  const filters = { role: "", level: "", query: "" }
  let bot, draft, editor, history, searchTimer
  let shown = pageSize
  let writing = false

  function current() {
    if (bot !== ctx.data?.bot) {
      bot = ctx.data?.bot
      draft = editor = history = undefined
      shown = pageSize
      Object.assign(filters, { role: "", level: "", query: "" })
      clearTimeout(searchTimer)
    }
    const data = ctx.data?.focus
    if (bot != null && data?.bot === bot) return data
    history = undefined
  }

  function unavailable() {
    const connect = btn("settings", "机器人连接", "link", 0)
    return `<section class="card">${empty(
      bot == null ? "尚未连接机器人" : "重点追踪暂不可用",
      "连接恢复后可查看关注人员和提醒。",
      connect + btn("retryFocus", "重新读取", "refresh"),
    )}</section>`
  }

  function warning(data) {
    if (!data.online)
      return `<div class="hint">${icon("alert")}接收中断，当前记录可能不完整，暂时无法保存。${btn("retryFocus", "重试", "refresh")}</div>`
    if (!Object.keys(data.groups).length)
      return `<div class="hint">${icon("info")}暂无监控中的群聊。${btn("nav", "管理群聊", "people", "groups")}</div>`
    if (data.incomplete)
      return `<div class="hint">${icon("info")}观察时间不足或存在采集缺口，共同提及仅统计已收到的信号。</div>`
    return ""
  }

  function render() {
    const data = current()
    if (!data) return unavailable()
    const day = startOfDay(data.asOf)
    const key = JSON.stringify([
      scope(data),
      day,
      data.online,
      ctx.data.board?.coverage,
      data.people.map((p) => [p.watch, p.today]),
      data.activity.map((e) => [e.at, e.personKey, e.groupId, e.ca, e.confirmed]),
    ])
    if (history?.key !== key || data.asOf < history.asOf) {
      const rows = data.activity.slice()
      history = { key, day, asOf: data.asOf, rows, total: rows.length < pageSize ? rows.length : Infinity }
    }
    const list = history
    list.asOf = data.asOf
    if (!list.pending && !list.error && needPage(list)) void supplement(list, data)

    // The first 30 rows are only a preview. Counts cover confirmed mentions since following.
    const ready = data.asOf > 0 && (list.rows.length >= list.total || list.rows.at(-1)?.at < day)
    const today = list.rows.filter((e) => e.at >= day && e.confirmed)
    const people = Map.groupBy(today, (e) => e.personKey)
    list.today = ready ? people : null
    const count = data.people.length
    const roles = distinct(data.people.map((p) => p.watch.category))
    const period = choices.period[data.rule.minutes]
    const percentage = count ? "占比 " + Math.round((100 * people.size) / count) + "%" : "无关注"
    const waiting = list.pending ? "统计中" : "暂缺"
    const top = metrics([
      ["关注人员", count, "focus", "gold", roles.length + " 个分组", "focusTab", 0],
      ["今日活跃", ready ? people.size : "—", "people", "mint", ready ? percentage : waiting, "focusTab", 1],
      [
        "今日提及代币",
        ready ? distinct(today.map((e) => e.ca)).length : "—",
        "cube",
        "violet",
        ready ? "去重统计" : waiting,
        "focusTab",
        1,
      ],
      ["共同提及", data.joint.length, "msg", "sky", "近 " + period, "focusTab", 2],
    ])
    const rule = `<div class="ruleLine">${period}内至少 ${data.rule.min} 位关注人员提及同一 CA ${act("settings", "规则", 1, "mint")}</div>`
    const alerts = `<div class="ruleLine">共同提及提醒${data.rule.enabled ? "已开启" : "已关闭"} · 全部监控范围 ${act("settings", "调整规则", 1, "mint")}</div>`
    const contents = [
      () => roster(data, roles),
      () =>
        activity(data.activity.concat(list.rows.slice(pageSize, shown))) +
        (shown < list.total && !list.error
          ? act("moreActivity", list.pending ? "读取中…" : "加载更多动态" + icon("down", 16), "", "load")
          : ""),
      () => rule + together(data.joint),
      () => alerts + notices(data.alerts),
    ]
    const side =
      ctx.tab === 2
        ? block("bell", "面板提醒", "gold", "全部", "focusTab", 3) + notices(data.alerts.slice(0, 4))
        : block("people", "共同提及", "gold", "查看全部", "focusTab", 2) +
          rule +
          together(data.joint.slice(0, 2))
    const retry = list.error
      ? `<div class="hint">${clean(list.error)}${btn("retryActivity", "重试", "refresh")}</div>`
      : ""
    return `${top}${warning(data)}${retry}<div class="focusGrid">
      <section class="card"><div class="bar">${tabs("focusTab", views, ctx.tab)}${btn("addPerson", "添加关注", "plus", "", "primary")}</div>
        ${contents[ctx.tab]()}</section>
      <div class="stack"><section class="card">${side}</section>
        <section class="card">${block("pulse", "人员动态", "mint", "查看全部", "focusTab", 1)}${activity(data.activity.slice(0, 4))}</section>
      </div></div>`
  }

  function needPage(list) {
    return (
      list.rows.length < list.total &&
      (list.rows.at(-1).at >= list.day || (ctx.tab === 1 && list.rows.length < shown))
    )
  }

  async function supplement(list, data) {
    list.pending = true
    while (needPage(list)) {
      const page = list.rows.length / pageSize
      const result = await ctx.get("/focus/activity?page=" + page).catch(() => null)
      const latest = current()
      if (list !== history || ctx.route !== "focus" || !latest || scope(latest) !== scope(data)) {
        list.pending = false
        return
      }
      if (
        !result ||
        scope(result) !== scope(data) ||
        result.asOf < data.asOf ||
        result.activity[0]?.at > list.rows.at(-1).at ||
        result.total < list.rows.length
      ) {
        list.error = "人员动态未能完整读取"
        break
      }
      list.rows.push(...result.activity)
      list.total = result.total
    }
    list.pending = false
    ctx.render()
  }

  function roster(data, roles) {
    if (!roles.includes(filters.role)) filters.role = ""
    return `<div class="lineTools">
        ${opt("role", filters.role, { "": "全部分组", ...options(roles) }, "", "人员分组")}
        ${opt("level", filters.level, { "": "关注等级", vip: "重点", normal: "普通" }, "", "关注等级")}
        ${findBox("findPerson", filters.query, "搜索人员或备注")}</div>
      <div class="tableScroll"><div class="row watched titles"><span>关注人员</span><span>分组</span><span>今日代币</span><span>最近提及</span><span>个人提醒</span><span>操作</span></div>
        <div id="watchRows">${watchRows(data)}</div></div>`
  }

  function watchRows(data) {
    const query = filters.query.trim().toLowerCase()
    const items = data.people.filter(
      (p) =>
        (!filters.role || filters.role === p.watch.category) &&
        (!filters.level || (filters.level === "vip") === (p.watch.level === "重点")) &&
        [p.name, p.code, p.watch.category].some((text) => text.toLowerCase().includes(query)),
    )
    const rows = items
      .map((p) => {
        const w = p.watch
        const last = p.last?.at >= w.followedAt ? p.last : null
        const mode = w.alertMode
        const count = history.today
          ? distinct((history.today.get(p.personKey) ?? []).map((e) => e.ca)).length
          : "—"
        const recent = last
          ? `<b>${symbol(last)}</b><small class="clip">${clean(ctx.groupName(last.groupId))} · ${since(last.at)}</small>`
          : "—"
        return `<div class="row watched clickable" data-a="profile" data-id="${clean(p.personKey)}" role="button" tabindex="0">
        ${personName(p)}<div>${label(w.category, ["sky", "violet", "cyan"][categories.indexOf(w.category)] || "mint")}</div>
        <b>${count}</b><span class="clip">${recent}</span>
        ${act("editPerson", icon(mode === "off" ? "mute" : "bell", 16) + reminders[mode], p.personKey, mode === "off" ? "muted" : "")}
        ${act("editPerson", "编辑", p.personKey, "mint")}</div>`
      })
      .join("")
    if (rows) return rows
    return data.people.length
      ? empty("没有匹配的关注人员", "试着更改分组、等级或搜索词。", btn("resetRoster", "清除筛选", "refresh"))
      : empty("暂无关注人员", "从已收到的有效 CA 提及中选择成员。", btn("addPerson", "添加关注", "plus"))
  }

  function activity(rows) {
    if (!rows.length)
      return empty(
        "暂无人员动态",
        "仅显示关注生效后的有效提及。",
        act("nav", "查看实时信号", "stream", "mint"),
      )
    return rows
      .map((e) => {
        const group = ctx.groupName(e.groupId)
        return act(
          "token",
          `${face(e)}<div class="clip">
        <strong>${clean(e.name)}</strong>　<span class="muted">提及</span>　<b class="mint">${symbol(e)}</b>
        <small class="clip">${clean(group)}</small></div><small>${since(e.at)}</small>`,
          e.ca,
          "activity",
          `${time(e.at)} · ${e.name} · ${group} · ${e.ca}${e.confirmed ? "" : " · 待验证"}`,
        )
      })
      .join("")
  }

  function together(items) {
    return (
      items
        .map((item) => {
          const names = members(item)
          return act(
            "jointSources",
            `<div>${coin(item.ca, true)}${label(names.length + " 人", "gold")}<small>${since(item.last)}</small></div>
        <span class="clip">${clean(names.join("、"))}</span>`,
            item.ca,
            "together",
          )
        })
        .join("") || empty("暂无共同提及", "同一人跨群提及同一 CA 只算一位。")
    )
  }

  function notices(items) {
    return (
      items
        .map((item) =>
          act(
            "noticeSources",
            `${icon("bell", 19, "gold")}<div class="clip">
        <strong>${item.kind === "joint" ? "共同提及" : "个人提醒"} · ${symbol(item)} · ${alertChain(item)}</strong>
        <small class="clip">${clean(members(item).join("、"))}</small></div><small>${since(item.at)}</small>`,
            item.id,
            "activity",
          ),
        )
        .join("") || empty("暂无提醒", "关注生效后收到的新提及才会触发面板提醒。")
    )
  }

  function origins(item) {
    if (!item) return ctx.toast("记录已更新，请重新选择")
    const joint = item.kind !== "person"
    const detail = item.kind
      ? "提醒时间 " + time(item.at)
      : `跨度 ${Math.floor(item.span / 60)} 分 ${item.span % 60} 秒`
    const rows = item.origins
      .map(
        (event) => `<div class="memberLine">
      ${act("profile", personName(event), event.personKey)}
      <span class="clip">${clean(ctx.groupName(event.groupId))}</span><small>${time(event.at)}</small></div>`,
      )
      .join("")
    // A historical notice must not open a different network's current quote.
    const historical =
      item.kind &&
      item.ca.startsWith("0x") &&
      (item.chain === "evm" || item.chain !== ctx.data.quotes[item.ca]?.chain)
    const title = historical
      ? `<strong>${symbol(item)}</strong>${label(alertChain(item), "muted")}`
      : coin(item.ca, true) + btn("token", "代币详情", "right", item.ca)
    ctx.modal(
      joint ? "共同提及" : "个人提醒",
      `<div class="between">${title}</div>
      <div class="memberLine"><span class="mono">${clean(item.ca)}</span>${btn("copy", "复制 CA", "copy", item.ca)}</div>
      <p>全部监控范围 · ${members(item).length} 位关注人员 · ${detail}</p>
      <div class="scrollList">${rows}</div>`,
    )
  }

  async function lookup(page, key = "", edit = false) {
    const data = current()
    const target = key ? $("#personHistory") : $("#candidates")
    if (!target) return
    const query = key ? { key } : { q: $("#candidateSearch").value.trim() }
    const retry = btn(key ? "personPage" : "candidatePage", "重试", "refresh", page)
    const failed = (message) => {
      target.innerHTML = empty("暂时无法读取成员", clean(message), retry)
    }
    if (!data) return failed("请检查机器人连接后重试。")
    target.innerHTML = '<p role="status">正在读取…</p>'
    const loading = target.firstChild
    const path = key ? "person" : "people"
    const params = new URLSearchParams({ ...query, page: String(page) })
    const result = await ctx.get("/focus/" + path + "?" + params).catch((error) => {
      if (loading.isConnected) failed(error.message)
    })
    if (!loading.isConnected || !result) return
    const latest = current()
    if (!latest || scope(latest) !== scope(data) || scope(result) !== scope(data) || result.asOf < data.asOf)
      return failed("机器人或监控范围已变化，请重新读取。")
    if (!key) {
      const items = result.people
        .map((p) => {
          const last = p.last
            ? `${clean(ctx.groupName(p.last.groupId))} · ${symbol(p.last)} · ${since(p.last.at)}`
            : "暂无来源"
          return `<div class="memberLine"><div class="clip">
          ${act("profile", personName(p), p.personKey)}<div class="clip"><small>${last}</small></div></div>
          ${btn("editPerson", p.watch ? "编辑关注" : "关注", p.watch ? "" : "plus", p.personKey, p.watch ? "muted" : "mint")}</div>`
        })
        .join("")
      target.innerHTML = `<div class="scrollList">${items || empty("未找到匹配成员", "仅列出监控群内提及过 CA 的可识别成员。")}</div>
        ${pager("candidatePage", page, result.total)}`
      return
    }
    const person = result.person
    if (person.personKey !== key) return failed("成员已变化，请重新选择。")
    if (edit) return editPerson(person, latest)
    const w = person.watch
    const info = w
      ? `${clean(w.category)} · ${clean(w.level)} · ${reminders[w.alertMode]} · ${time(w.followedAt)} 起追踪`
      : "未关注"
    const rows = result.events
      .map((e) =>
        act(
          "token",
          `<div class="clip">
      <strong>${symbol(e)}</strong> ${e.symbol ? `<small class="mono">${clean(short(e.ca))}</small>` : ""}
      <div class="clip">${clean(ctx.groupName(e.groupId))}</div></div>
      <div><small>${startOfDay(e.at) === startOfDay(result.asOf) ? clock(e.at) : time(e.at)}</small>
      <div>当前市值 ${usd(e.confirmed ? e.cap : null)}</div></div>`,
          e.ca,
          "memberLine",
          time(e.at) + " · " + e.ca,
        ),
      )
      .join("")
    target.innerHTML = `<div class="between">${personName(person)}${btn("editPerson", w ? "编辑关注" : "添加关注", "focus", key, "primary")}</div>
      <p>${clean(person.code)} · ${info}</p>
      <div class="chips"><div><span>今日代币</span><b>${person.today}</b></div>
        <div><span>本周代币</span><b>${person.week}</b></div><div><span>来源群聊</span><b>${person.sources}</b></div></div>
      <div class="part"><div class="between"><h3>最近提及</h3><small>${person.last ? time(person.last.at) : "—"}</small></div>
        <p>按上海时间统计已确认的不同 CA，含追踪范围内关注前的记录。</p>
        ${pager("personPage", page, result.total)}
        <div class="scrollList">${rows || empty("暂时没有提及", "请检查成员的追踪范围。")}</div></div>`
  }

  function editPerson(person, data) {
    const watch = person.watch
    const roles = distinct([...categories, ...data.people.map((p) => p.watch.category), addCategory])
    const selected = watch?.groupIds
    const ids = distinct([...Object.keys(data.groups).map(Number), ...(selected ?? [])])
    const groups = ids
      .map((id) => {
        const active = Object.hasOwn(data.groups, id)
        const name = active ? ctx.groupName(id) : "已停用 · " + ctx.groupName(id)
        return `<label class="checkLine">
        <input name="scope" type="checkbox" value="${id}" ${selected?.includes(id) ? "checked" : ""}>
        <span class="clip">${clean(name)}</span><small>${id}</small></label>`
      })
      .join("")
    const scopes = `<label class="checkLine"><input type="checkbox" id="allScopes" ${selected ? "" : "checked"}> 全部监控群聊</label>
      <div id="scopes" ${selected ? "" : "hidden"}>${groups || "<p>暂无正在监控的群聊。</p>"}</div>`
    const role = opt("editRole", watch?.category ?? "其他", options(roles), "", "人员分组")
    editor = { bot: data.bot, personKey: person.personKey, name: person.name }
    ctx.openSheet(
      watch ? "编辑关注对象" : "添加关注",
      `
      <div class="sheetPerson">${personName(person)}<small>${clean(person.code)}</small></div>
      ${field("备注名", textInput("alias", watch?.alias ?? "", "输入成员备注", 36))}
      ${field("人员分组", role + `<div class="addBox" id="newRole" hidden>${textInput("newRoleName", "", "新建人员分组", 24)}</div>`)}
      ${field("关注等级", segmented("vip", levels, Number(watch?.level === "重点")))}
      ${field("追踪范围", scopes)}
      ${field(
        "个人提醒",
        segmented(
          "remind",
          Object.values(reminders),
          Object.keys(reminders).indexOf(watch?.alertMode ?? "first"),
        ),
        "首次提及按每个 CA 计算。共同提及的提醒规则在系统设置中调整。",
      )}
      ${watch ? act("removeWatch", "取消关注", person.personKey, "red dangerLink") : ""}`,
      "person",
      "saveWatch",
      watch ? "保存修改" : "确认关注",
    )
  }

  function saveWatch() {
    const groupIds = $("#allScopes").checked
      ? null
      : $$('#scopes input[name="scope"]:checked').map((input) => Number(input.value))
    if (groupIds?.length === 0) return ctx.toast("请至少选择一个群聊")
    const category = $("#newRole").hidden
      ? $('[data-select="editRole"]').value
      : $("#newRoleName").value.trim()
    if (!category || category === addCategory) return ctx.toast("请填写分组名称")
    const alias = $("#sheet #alias").value.trim()
    if (category.length > 24 || alias.length > 36) return ctx.toast("备注名最多 36 字，分组名称最多 24 字")
    return save("watch", {
      personKey: editor.personKey,
      groupIds,
      category,
      alias,
      level: levels[$('#sheet .on[data-a="vip"]').dataset.id],
      alertMode: Object.keys(reminders)[$('#sheet .on[data-a="remind"]').dataset.id],
    })
  }

  function rules() {
    const data = current()
    if (!data) return `<div class="settingsGrid">${unavailable()}</div>`
    const rule = draft ?? data.rule
    const hint = rule.enabled
      ? `${choices.period[rule.minutes]}内至少 ${rule.min} 位关注人员提及同一 CA 时提醒。`
      : "关闭共同提及提醒后，仍可按此规则查看共同提及列表。"
    const guide = [
      ["第一位关注人员提及代币", "只统计已确认的 CA，同一人跨群重复提及只算一位。"],
      [`累计达到 ${rule.min} 位关注人员`, "开启提醒后，首次达标时提醒一次，同一 CA 冷却 5 分钟。"],
      ["查看提醒记录", "在重点追踪的「面板提醒」里查看触发成员、来源群和时间。"],
    ]
    return `<div class="settingsGrid"><div class="stack">
      <section class="card settingsBody">
        <div class="bar">${block("bell", "共同提及提醒", "gold")}${check(rule.enabled, "ruleToggle", "", "开关共同提及提醒")}</div>
        <div class="pad"><p>有多位关注人员提到同一 CA 时，在面板内提醒我。</p>
          ${data.online ? "" : warning(data)}
          <div class="fields"><div>统计时间${segmented("ruleTime", choices.period, rule.minutes)}</div>
            <div>至少几人${opt("ruleNum", rule.min, thresholds, "", "共同提及人数")}</div></div>
          <div class="hint">${icon("info")}${hint}</div>
          <div class="end">${btn("saveRule", "保存规则", "check", "", "primary")}</div>
        </div></section>
      <section class="card infoBox">${block("person", "个人提醒", "sky")}
        <div class="between"><p>按成员选择首次提及、每次提及或关闭提醒。<br>可限定每位成员的追踪群聊范围。</p>
          ${btn("nav", "管理关注人员", "focus", "focus")}</div></section></div>
      <div class="stack"><section class="card">${block("info", "触发说明", "sky")}
        ${guide.map(([title, text], i) => `<div class="note"><span class="badge sky">${i + 1}</span><div><h3>${title}</h3><p>${text}</p></div></div>`).join("")}</section>
        <section class="card infoBox">${block("msg", "提醒位置", "mint")}
          <p>仅在本机面板展示，不会向外发送消息。修改规则不会补发旧提醒。</p></section>
      </div></div>`
  }

  function updateRule(change) {
    const data = current()
    if (!data) return ctx.toast("重点追踪暂不可用")
    draft = { ...(draft ?? data.rule), ...change }
    ctx.render()
  }

  async function save(path, body) {
    if (writing) return
    const data = current()
    if (!data?.online) return ctx.toast("接收中断，请恢复连接后再保存")
    const form = editor
    writing = true
    try {
      const result = await ctx.post("/focus/" + path, { bot: data.bot, ...body })
      if (!result?.ok) throw Error(result?.error || "保存失败，请重试")
      if (current()?.bot !== data.bot) return
      if (path === "rule" && draft === body) draft = undefined
      if (path !== "rule" && editor === form && ctx.layer === "person") {
        if (path === "unwatch") ctx.closePop()
        ctx.closeSheet()
        editor = undefined
      }
      history = undefined
      if ((await ctx.refresh()) === false || current()?.bot !== data.bot) return
      ctx.toast({ rule: "已保存共同提及规则", watch: "关注设置已保存", unwatch: "已取消关注" }[path])
    } finally {
      writing = false
    }
  }

  function action(a, id, b) {
    if (a === "retryFocus") return ctx.refresh()
    const data = current()
    if (a === "profile" || a === "editPerson") {
      if (!data) return ctx.toast("重点追踪暂不可用，请检查机器人连接")
      if (!id) return ctx.toast("仅可关注能识别身份的群成员")
      const person = data.people.find((p) => p.personKey === id)
      if (a === "editPerson" && person) return editPerson(person, data)
      ctx.modal(
        "成员详情",
        `<div id="personHistory" data-key="${clean(id)}" data-edit="${a === "editPerson"}"></div>`,
      )
      return lookup(0, id, a === "editPerson")
    }
    if (a === "addPerson") {
      ctx.modal(
        "添加关注",
        `${findBox("candidateSearch", "", "搜索成员编号、备注、群名或 CA")}
        <p>仅显示已收到有效提及的成员，机器人和匿名来源无法关注。</p><div id="candidates"></div>`,
      )
      return lookup(0)
    }
    if (a === "candidatePage") return lookup(Number(id))
    if (a === "personPage") {
      const target = $("#personHistory").dataset
      return lookup(Number(id), target.key, target.edit === "true")
    }
    if (a === "jointSources") return origins(data?.joint.find((item) => item.ca === id))
    if (a === "noticeSources") return origins(data?.alerts.find((item) => String(item.id) === id))
    if (a === "moreActivity" && history && !history.pending) {
      shown += pageSize
      return ctx.render()
    }
    if (a === "retryActivity") {
      history = undefined
      return ctx.refresh()
    }
    if (a === "resetRoster") {
      Object.assign(filters, { role: "", level: "", query: "" })
      return ctx.render()
    }
    if (a === "ruleToggle" && data) return updateRule({ enabled: !(draft ?? data.rule).enabled })
    if (a === "ruleTime" && Object.hasOwn(choices.period, id)) return updateRule({ minutes: Number(id) })
    if (a === "saveRule" && data) return save("rule", draft ?? data.rule)
    if (!editor || ctx.layer !== "person" || editor.bot !== data?.bot) return
    if (a === "vip" || a === "remind") {
      b.parentElement
        .querySelectorAll("button")
        .forEach((button) => button.classList.toggle("on", button === b))
      return
    }
    if (a === "saveWatch") return saveWatch()
    if (id !== editor.personKey) return
    if (a === "removeWatch")
      return ctx.modal(
        "取消关注",
        `<p>停止追踪 ${clean(editor.name)} 的新提及？本地关注设置会移除，原始提及记录会保留。</p>
        ${footer("confirmRemove", "取消关注", id, "继续关注")}`,
      )
    if (a === "confirmRemove") return save("unwatch", { personKey: id })
  }

  function change(key, value) {
    if (key === "ruleNum" && Object.hasOwn(thresholds, value)) return updateRule({ min: Number(value) })
    if (key === "role" || key === "level") {
      filters[key] = value
      return ctx.render()
    }
    if (key === "editRole" && ctx.layer === "person") {
      $("#newRole").hidden = value !== addCategory
      if (value === addCategory) $("#newRoleName").focus()
    }
  }

  function input(el) {
    if (el.id === "allScopes") $("#scopes").hidden = el.checked
    if (el.id === "findPerson") {
      filters.query = el.value
      // Keep the input node alive during Chinese IME composition.
      const data = current()
      if (data && history) $("#watchRows").innerHTML = watchRows(data)
    }
    if (el.id === "candidateSearch") {
      clearTimeout(searchTimer)
      $("#candidates").innerHTML = '<p role="status">正在查找…</p>'
      searchTimer = setTimeout(() => {
        if (el.isConnected) void lookup(0)
      }, 180)
    }
  }

  return { render, rules, action, change, input }
}
