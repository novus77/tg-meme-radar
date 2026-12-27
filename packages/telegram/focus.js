import { usd } from "./numbers.js"
const el = (id) => document.getElementById(id)
const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
const clock = (t) => new Date(t * 1000).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
const short = (ca) => ca.slice(0, 5) + "…" + ca.slice(-5)
const params = new URLSearchParams(location.search)
const tokenCA = params.get("token")
const person = params.get("person")
const tab = tokenCA ? "token" : person ? "person" : params.get("tab") || "people"
const page = Math.max(0, parseInt(params.get("page")) || 0)
const category = params.get("category")
const notice = params.get("notice")
const edit = params.has("edit")
const find = tab === "find"
const link = (key) => "/focus?person=" + encodeURIComponent(key)
const go = (view, extra = {}) => location.assign("/focus?" + new URLSearchParams({ tab: view, ...extra }))
const button = (title, key, value, cls = "outline") =>
  `<button class="${cls}" data-${key}="${esc(value)}">${title}</button>`
const empty = (title, hint, action = "") =>
  `<div class="blank"><svg viewBox="0 0 24 24"><path d="m12 2 3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1Z"/></svg><b>${title}</b>${hint}${action}</div>`
let data,
  extra,
  serial = 0,
  paused = false,
  opened = false
let timer
const search = el("search")
search.value = params.get("q") || ""
const toast = (text) => {
  el("toast").textContent = text
  clearTimeout(timer)
  timer = setTimeout(() => (el("toast").textContent = ""), 2200)
}
function token(e) {
  return `<strong title="${esc(e.ca)}">${esc(e.symbol || short(e.ca))}</strong><small>${e.chain === "bsc" ? "BSC" : "SOL"} · ${short(e.ca)}${e.confirmed ? "" : " · 待确认"}</small>`
}
function event(e, full = false) {
  return `<div class="event"><a href="${link(e.personKey)}"><b class="gold">${esc(e.name)}</b><small>${esc(e.group)}</small></a>
 <a href="/focus?token=${e.ca}" title="查看代币来源">${token(e)}</a>
 <time>${clock(e.at)}${full ? "<small>当前市值 " + usd(e.cap) + "</small>" : ""}</time>
 ${full ? button("复制 CA", "copy", e.ca) : ""}</div>`
}
function personRow(p) {
  const w = p.watch
  return `<div class="entry"><a href="${link(p.personKey)}" class="person"><span class="mark">${w?.level === "重点" ? "★" : esc(p.name[0])}</span><span><strong>${esc(p.name)}</strong><small>${esc(w ? w.category + " · " + { off: "静音", first: "首次提醒", all: "每次提醒" }[w.alertMode] : "未关注")}</small></span></a>
 <span>${p.today} <small>今日 CA</small></span><span>${p.sources} 群<small>${esc(p.last?.group || "暂无来源")}</small></span>
 <span>${p.last ? token(p.last) + `<small>${clock(p.last.at)}</small>` : "—"}</span>
 ${button(w ? "编辑" : "＋ 关注", "edit", p.personKey, w ? "outline" : "primary")}</div>`
}
function details(item) {
  const joint = item.count != null
  return `<details data-entry="${item.id ?? item.ca}" ${notice === String(item.id) ? "open" : ""}><summary><strong>${joint ? item.count + " 人共同提及" : item.kind === "joint" ? "共同提及" : "个人提醒"}</strong>${esc(item.symbol || short(item.ca))}
 <small>${esc([...new Set((item.members || item.origins).map((e) => e.name))].join("、"))} · ${joint ? "跨度 " + Math.floor(item.span / 60) + " 分 " + (item.span % 60) + " 秒 · " : ""}${clock(item.last ?? item.at)}</small></summary>
 <code>${item.ca}</code>${item.origins.map((e) => event(e)).join("")}</details>`
}
function render() {
  const counts = [
    ["关注人员", data.people.length, "people"],
    ["重点等级", data.people.filter((p) => p.watch.level === "重点").length, "people"],
    ["共同提及", data.joint.length, "joint"],
    ["近期提醒", data.alerts.length, "alerts"],
  ]
  const rule = data.rule
  el("subtitle").textContent =
    Object.keys(data.groups).length +
    " 个启用群 · " +
    rule.minutes +
    " 分钟内至少 " +
    rule.min +
    " 人共同提及"
  el("summary").innerHTML = counts
    .map(
      ([title, n, v], i) =>
        `<button data-tab="${v}" ${i === 1 ? "data-priority='1'" : ""}>${title}<strong>${n}</strong></button>`,
    )
    .join("")
  document
    .querySelectorAll("#views button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)))
  const q = search.value.trim().toLowerCase()
  const match = (e) =>
    [e.name, e.group, e.symbol, e.ca, e.code, e.watch?.category].some((s) => s?.toLowerCase().includes(q))
  const list = el("list")
  const filters = el("filters")
  filters.innerHTML = ""
  const tabs = (items) => items.map((e) => event(e, true)).join("")
  if (find) {
    filters.innerHTML = '<a class="green" href="/focus">‹ 返回</a>　已观察成员 · ' + extra.total + " 人"
    list.innerHTML =
      extra.people.map(personRow).join("") || empty("暂无匹配成员", "仅列出启用群中发送过有效 CA 的成员。")
  } else if (tokenCA) {
    filters.innerHTML = '<a class="green" href="/focus">‹ 重点追踪</a>　代币来源 · ' + extra.total + " 条"
    list.innerHTML =
      `<div class="profile"><code>${esc(tokenCA)}</code><small>${params.get("from") === "radar" ? "当前窗口未上榜 · " : ""}本机有效提及 · 包含关注前记录</small></div>` +
      (tabs(extra.events) || empty("暂无来源", "当前范围没有有效提及。"))
  } else if (person) {
    const p = extra.person
    filters.innerHTML = '<a class="green" href="/focus">‹ 关注人员</a>'
    list.innerHTML =
      `<div class="profile"><div class="bar"><h2>${esc(p.name)}</h2>${button(p.watch ? "编辑关注" : "加入重点关注", "edit", p.personKey, "primary")}</div>
   <p>${p.code} · ${esc(p.watch?.category || "未关注")} · ${esc(p.watch?.level)} ${p.watch ? " · " + clock(p.watch.followedAt) + " 起追踪" : ""}</p>
   <p>今日 ${p.today} 个 CA　 本周 ${p.week} 个 CA　 来源 ${p.sources} 群</p>
   <small>最近活跃 ${p.last ? clock(p.last.at) : "—"} · 包含关注前记录，按已确认代币去重</small></div>` +
      (tabs(extra.events) || empty("暂无可见记录", "请检查监控群聊范围。"))
  } else if (tab === "joint" || tab === "alerts") {
    filters.textContent =
      tab === "joint" ? "全部监控范围 · 点击展开来源和时间线" : "全部监控范围 · 最近 50 条面板提醒"
    list.innerHTML =
      (tab === "joint" ? data.joint : data.alerts)
        .filter((m) => match(m) || m.origins.some(match))
        .map(details)
        .join("") ||
      empty(
        tab === "joint" ? "暂无共同提及" : "暂无提醒",
        tab === "joint" ? "同一个人跨群提及同一 CA 只计一位。" : "关注生效后收到的新提及才会触发提醒。",
      )
  } else if (tab === "activity") {
    list.innerHTML = tabs(extra.activity) || empty("暂无动态", "关注对象只发一次 CA 也会在这里显示。")
  } else {
    const cats = [...new Set(data.people.map((p) => p.watch.category))]
    filters.innerHTML = [null, ...cats]
      .map((c) =>
        button(
          esc(c ?? "全部") + " " + data.people.filter((p) => !c || p.watch.category === c).length,
          "category",
          c ?? "",
          category === c ? "primary" : "outline",
        ),
      )
      .join("")
    const rows = data.people.filter(
      (p) =>
        (!category || p.watch.category === category) &&
        (!params.has("priority") || p.watch.level === "重点") &&
        (!q || p.matches || match(p) || match(p.last || {})),
    )
    list.innerHTML =
      rows.map(personRow).join("") ||
      (data.people.length
        ? empty(
            "暂无匹配的关注对象",
            "搜索已观察到的成员可使用群名和 CA。",
            button("搜索成员", "tab", "find"),
          )
        : empty(
            "从一条信号开始关注",
            "从已收到的 CA 记录辨认成员，添加备注和监控范围。",
            button("选择已观察成员", "tab", "find", "primary"),
          ))
  }
  if (extra?.total > 30)
    list.insertAdjacentHTML(
      "beforeend",
      `<div class="pager">${page ? button("上一页", "page", page - 1) : ""} 第 ${page + 1} 页 · 共 ${extra.total} 条 ${(page + 1) * 30 < extra.total ? button("下一页", "page", page + 1) : ""}</div>`,
    )
  el("live").innerHTML =
    `<section><div class="bar"><h2>重点人员动态</h2><a href="/focus?tab=activity">查看全部 ›</a></div>${
      data.activity
        .slice(0, 5)
        .map((e) => event(e))
        .join("") || empty("等待新的提及", "只显示关注生效后的有效信号。")
    }</section>
 <section><div class="bar"><h2>面板提醒</h2><a href="/focus?tab=alerts">查看全部 ›</a></div>${data.alerts.slice(0, 3).map(details).join("") || `<small>共同提醒${rule.enabled ? "已开启 · 同币冷却 5 分钟" : "已关闭"}</small>`}</section>`
}
const editor = el("editor")
function form(p) {
  const w = p?.watch
  const select = (title, name, items, value) =>
    `<label>${title}<select name="${name}">${items.map(([k, v]) => `<option value="${k}" ${k === value ? "selected" : ""}>${v}</option>`).join("")}</select></label>`
  const choices = (values) => values.map((v) => [v, v])
  const choicesByGroup = { ...data.groups }
  for (const id of w?.groupIds ?? []) if (!(id in choicesByGroup)) choicesByGroup[id] = "已停用 · 保留原选择"
  const r = data.rule
  editor.innerHTML = `<form><div class="bar"><h2>${p ? (w ? "编辑关注" : "加入重点关注") : "共同提及设置"}</h2><button type="button" id="cancel">取消</button></div>
 ${
   p
     ? `<p>${p.code} · ${esc(p.last?.group || "暂无来源")} · ${p.last ? clock(p.last.at) : "—"}</p>
 <label>备注名称<input name="alias" placeholder="${p.code}" maxlength="36" value="${esc(w?.alias)}"></label>
 <label>所属分组<input name="category" list="categories" required maxlength="24" value="${esc(w?.category || "其他")}"></label>
 <datalist id="categories">${[...new Set(["群主", "KOL", "信号源", "其他", ...data.people.map((p) => p.watch.category)])].map((c) => `<option value="${esc(c)}"></option>`).join("")}</datalist>
 ${select("关注等级", "level", choices(["普通", "重点"]), w?.level || "普通")}
 ${select(
   "个人面板提醒",
   "alertMode",
   [
     ["first", "仅首次提及每个 CA"],
     ["all", "每次有效提及"],
     ["off", "关闭"],
   ],
   w?.alertMode || "first",
 )}
 <fieldset><legend>监控群聊范围</legend><label><input type="checkbox" name="all" ${w?.groupIds ? "" : "checked"}> 全部启用群（含新增群）</label>
 <div id="groups" ${w?.groupIds ? "" : "hidden"}>${Object.entries(choicesByGroup)
   .map(
     ([id, title]) =>
       `<label><input type="checkbox" value="${id}" name="group" ${w?.groupIds?.includes(+id) ? "checked" : ""}> ${esc(title)} · ${id}</label>`,
   )
   .join("")}</div></fieldset>`
     : `<label><input name="enabled" type="checkbox" ${r.enabled ? "checked" : ""}> 开启共同提及面板提醒</label>
 ${select("统计窗口（分钟）", "minutes", choices([5, 15, 60]), r.minutes)}
 ${select("最少关注人数", "min", choices([2, 3, 4, 5, 6, 7, 8, 9, 10]), r.min)}
 <small>规则同时用于共同提及榜。同币冷却 5 分钟，修改规则不补发旧提醒。</small>`
 }
 <p class="down" role="alert"></p><div class="actions">${w ? '<button class="down" type="button" id="remove">取消关注</button>' : ""}<button type="submit" class="primary">保存</button></div></form>`
  const f = editor.querySelector("form")
  const bot = data.bot
  el("cancel").onclick = () => editor.close()
  if (p) f.elements.namedItem("all").onchange = (e) => (el("groups").hidden = e.target.checked)
  async function save(action, body) {
    const response = await fetch("/focus/" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bot, ...body }),
    })
      .then((r) => r.json())
      .catch(() => null)
    if (!response?.ok) {
      f.querySelector("[role=alert]").textContent = response?.error || "保存失败"
      return
    }
    editor.close()
    if (action === "unwatch" || edit) location.replace("/focus")
    else {
      toast("设置已保存")
      paused = false
      void refresh()
    }
  }
  if (w)
    el("remove").onclick = () => {
      if (confirm("取消关注并移除本地关注设置？原始提及记录会保留。"))
        void save("unwatch", { personKey: p.personKey })
    }
  f.onsubmit = (e) => {
    e.preventDefault()
    const v = new FormData(f)
    if (!p) return save("rule", { enabled: v.has("enabled"), minutes: +v.get("minutes"), min: +v.get("min") })
    const groupIds = v.has("all") ? null : v.getAll("group").map(Number)
    if (!groupIds?.length && groupIds !== null) {
      f.querySelector("[role=alert]").textContent = "请至少选择一个群"
      return
    }
    return save("watch", {
      personKey: p.personKey,
      alias: v.get("alias"),
      category: v.get("category"),
      level: v.get("level"),
      alertMode: v.get("alertMode"),
      groupIds,
    })
  }
  editor.showModal()
}
let last = "",
  poll
async function refresh() {
  clearTimeout(poll)
  const id = ++serial
  const get = (url) =>
    fetch(url, { signal: AbortSignal.timeout(4000) })
      .then((r) => r.json())
      .catch(() => null)
  const q = new URLSearchParams({ q: search.value, page: String(page), key: person || "", ca: tokenCA || "" })
  for (const id of params.getAll("group")) q.append("group", id)
  const route = tokenCA ? "token" : person ? "person" : find ? "people" : tab === "activity" ? "activity" : ""
  const [d, x] = await Promise.all([
    get("/focus/snapshot?" + q),
    route ? get("/focus/" + route + "?" + q) : null,
  ])
  if (id !== serial) return
  poll = setTimeout(refresh, 1500)
  if (!d?.bot || (data && data.bot !== d.bot) || (route && x?.bot !== d.bot)) {
    editor.close()
    data = extra = null
    last = ""
    paused = false
    for (const k of ["summary", "filters", "live", "list"]) el(k).replaceChildren()
    el("sync").textContent = "暂停同步"
    el("warning").textContent = d?.error || x?.error || "连接已变化，正在重新同步"
    el("list").innerHTML =
      '<div class="blank"><a class="green" href="/focus">返回重点追踪</a><a href="http://127.0.0.1:3765/">打开机器人管理</a></div>'
    return
  }
  el("sync").textContent = d.online ? (paused ? "已暂停" : "接收中") : "同步中断"
  el("sync").className = d.online && !paused ? "ok" : ""
  el("pause").textContent = paused ? "恢复刷新" : "暂停刷新"
  el("warning").textContent = !d.online
    ? "接收中断，当前数据可能不完整"
    : d.incomplete
      ? "观察时间不足或存在采集缺口，共同提及仅统计已收到的信号。"
      : ""
  if (paused || editor.open) return
  data = d
  extra = x
  const key = JSON.stringify([search.value, d, x], (k, v) => (k === "asOf" ? undefined : v))
  if (last !== key) {
    const expanded = [...document.querySelectorAll("details[open]")].map((node) => node.dataset.entry)
    render()
    for (const node of document.querySelectorAll("details"))
      if (expanded.includes(node.dataset.entry)) node.open = true
    last = key
  }
  if (edit && !opened && x?.person) {
    opened = true
    form(x.person)
  }
}
el("add").onclick = () => go("find")
el("settings").onclick = () => {
  if (data) form()
}
el("pause").onclick = () => {
  paused = !paused
  void refresh()
}
search.oninput = () => {
  if (page || person || tokenCA) return
  void refresh()
}
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !editor.open && e.target !== search) {
    e.preventDefault()
    search.focus()
  }
})
search.onkeydown = (e) => {
  if (e.key === "Enter") go(person || tokenCA ? "find" : tab, { q: search.value })
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button")
  if (!b || !data) return
  const d = b.dataset
  if (d.tab) return go(d.tab, d.priority ? { priority: "1" } : d.tab === "find" ? { q: search.value } : {})
  if (d.category != null) return go("people", d.category ? { category: d.category } : {})
  if (d.edit) {
    const found = [...(extra?.people || []), ...data.people, extra?.person].find(
      (p) => p?.personKey === d.edit,
    )
    if (found) form(found)
  }
  if (d.page)
    return location.assign(
      "?" + new URLSearchParams({ ...Object.fromEntries(params), page: d.page, q: search.value }),
    )
  if (d.copy)
    navigator.clipboard.writeText(d.copy).then(
      () => toast("CA 已复制"),
      () => toast("复制失败"),
    )
})
void refresh()
