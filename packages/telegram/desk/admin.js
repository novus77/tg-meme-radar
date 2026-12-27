import {
  $,
  accountIcon,
  act,
  block,
  btn,
  check,
  choices,
  clean,
  colors,
  defaults,
  empty,
  field,
  findBox,
  footer,
  icon,
  label,
  opt,
  options,
  segmented,
  since,
  sources,
  status,
  tabs,
  textInput,
  themeControl,
} from "./ui.js"

const ungrouped = "未分组"
const newCategory = "＋ 新建分组"
const roles = {
  creator: "群主",
  administrator: "管理员",
  member: "群成员",
  restricted: "受限成员",
  left: "已退出",
  kicked: "已移除",
  unknown: "待检查",
}
const unavailable = (g) => g.role === "left" || g.role === "kicked"
const received = (g) => g.active && g.last_seen >= g.enabled_at
const needsCheck = (g) =>
  !["member", "administrator", "creator"].includes(g.role) || (g.active && !received(g))
const syncTime = (data) =>
  data.lastSync
    ? new Date(data.lastSync).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
    : "暂无"
const storageKey = (bot) => "meme-radar.groups.v1." + bot

function readGroups(bot) {
  const initial = { categories: [], entries: {} }
  if (bot == null) return initial
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(bot)) || "null")
    if (!saved) return initial
    const categories = saved.categories.filter((name) => typeof name === "string" && name.trim())
    const entries = Object.fromEntries(
      Object.entries(saved.entries)
        .filter(([id, item]) => /^-?\d+$/.test(id) && typeof item?.alias === "string")
        .map(([id, item]) => [
          id,
          {
            alias: item.alias,
            category: categories.includes(item.category) ? item.category : ungrouped,
          },
        ]),
    )
    return { categories, entries }
  } catch {
    return { ...initial, warning: "无法读取本机群聊备注和分组，请检查浏览器存储设置。" }
  }
}

function phase(data) {
  if (data.phase !== "接收中") return data.phase || "读取中"
  // On a failed snapshot the shell keeps the previous data and updates its connection indicator first.
  if (data.error || $("#connection:not(:empty)")) return "接收中断"
  return data.lastSync > 0 ? "接收中" : "正在同步"
}

function groupStatus(g, state) {
  if (unavailable(g)) return status(roles[g.role], "red")
  if (g.role === "restricted") return status("权限受限", "coral")
  if (g.active && state !== "接收中") return status(state === "正在同步" ? "等待同步" : "接收中断", "coral")
  if (needsCheck(g)) return status(received(g) ? "待检查" : "待验证", "gold")
  return g.active ? status("正常接收", "mint") : status("已暂停", "muted")
}

function monitor(g, action, enabled = g.active) {
  if (unavailable(g)) return '<span class="muted">不可用</span>'
  return check(enabled, action, g.id, enabled ? "暂停监控" : "开启监控")
}

export function createAdmin(ctx) {
  let bot
  let local
  let tab = 0
  let category = ""
  let search = ""
  let editor
  let draft = {}
  let writing = false

  function resetFilters() {
    tab = 0
    category = ""
    search = ""
  }

  function groups() {
    const current = ctx.data?.bot ?? null
    if (current !== bot) {
      bot = current
      local = readGroups(bot)
      editor = null
      resetFilters()
    }
    if (bot == null) return []
    return ctx.data.groups.map((g) => {
      const entry = local.entries[g.id]
      return {
        ...g,
        name: entry?.alias || g.title,
        category: entry?.category || ungrouped,
        active: g.enabled_at != null && !unavailable(g),
      }
    })
  }

  function saveLocal(categories, entries, toggled = false) {
    const next = { categories, entries }
    try {
      localStorage.setItem(storageKey(bot), JSON.stringify(next))
    } catch {
      throw new Error((toggled ? "监控开关已更新，" : "") + "群聊备注和分组未保存，请检查浏览器存储设置")
    }
    local = next
    if (category !== ungrouped && !categories.includes(category)) category = ""
    ctx.render()
  }

  function groupPage(list) {
    const state = phase(ctx.data)
    const filters = [() => true, (g) => g.active, needsCheck, (g) => !g.active && !needsCheck(g)]
    const counts = ["全部", "监控中", "待检查", "已暂停"].map(
      (name, i) => name + "  " + list.filter(filters[i]).length,
    )
    const query = search.trim().toLowerCase()
    const items = list
      .filter(filters[tab])
      .filter(
        (g) =>
          (!category || g.category === category) &&
          [g.title, g.name].some((name) => name.toLowerCase().includes(query)),
      )
    const buttons =
      bot == null
        ? btn("nav", "连接机器人", "bot", "settings", "primary")
        : btn("categories", "管理分组", "folder") + btn("join", "接入群聊", "plus", "", "primary")
    const noRows =
      bot == null
        ? empty("尚未连接机器人", "请先到系统设置查看接收状态。", btn("botCheck", "重新检查", "refresh"))
        : !list.length
          ? empty(
              "等待发现群聊",
              "邀请机器人入群，接收群内新事件后再刷新。",
              btn("addGroup", "刷新群聊", "refresh", bot),
            )
          : empty("没有符合条件的群聊", "可以更换分组、接收状态或搜索词。", btn("clearGroups", "清除筛选"))
    const rows = items
      .map((g) => {
        const color = colors[local.categories.indexOf(g.category) % colors.length] || "soft"
        return `<div class="row group clickable" data-a="editGroup" data-id="${g.id}" tabindex="0" role="button">
        <div class="person"><span class="user ${color}">${clean(Array.from(g.name)[0])}</span><strong class="clip" title="${clean(g.title)}">${clean(g.name)}</strong></div>
        <div>${label(g.category, color)}</div>${groupStatus(g, state)}
        <span>${g.today ?? "—"}</span><span>${g.unique ?? "—"}</span><span>${since(g.last_seen)}</span>
        ${monitor(g, "toggleGroup")}
        <div class="groupActs">${act("permission", "检查权限", g.id, needsCheck(g) ? "coral" : "")}<span class="line"></span>${act("editGroup", "管理", g.id, "mint")}</div>
      </div>`
      })
      .join("")
    return `<div class="tools groupTools"><div class="cluster"><h2>已接入 ${list.length} 个群聊</h2><span class="line"></span>
      <span class="muted">开启监控后，群内的 CA 信号才会计入雷达。</span></div><div class="cluster">${buttons}</div></div>
      ${local.warning ? `<p class="coral">${local.warning}</p>` : ""}
      <section class="card groups"><div class="bar">${tabs("groupTab", counts, tab)}
        <div class="cluster">${opt("category", category, { "": "全部分组", ...options([...local.categories, ungrouped]) }, "", "群聊分组")}
        ${findBox("findGroup", search, "搜索群名或备注")}</div></div>
      <div class="tableScroll"><div class="row group titles"><span>群聊名称</span><span>分组</span><span>接收状态</span>
        <span>今日提及</span><span>独立 CA</span><span>最近接收</span><span>监控</span><span>操作</span></div>
      ${rows || noRows}</div></section>`
  }

  function categoriesDialog() {
    const list = groups()
    const rows = local.categories
      .map(
        (name, i) => `<div class="memberLine"><b class="clip">${clean(name)}</b>
      <small>${list.filter((g) => g.category === name).length} 个群聊</small>
      ${act("renameCat", "改名", i, "mint")}${act("removeCat", "移除", i, "muted")}</div>`,
      )
      .join("")
    ctx.modal(
      "管理群聊分组",
      `<p>分组仅保存在本机浏览器。删除分组后，其中的群聊将归入未分组。</p>
      <div class="scrollList">${rows}</div><div class="newGroup">${textInput("newCategory", "", "新建群聊分组", 12)}
      ${btn("createCat", "新建", "plus", "", "primary")}</div>`,
    )
  }

  function categoryName(input) {
    const name = input.value.trim()
    if (!name || [...local.categories, "全部", "全部分组", newCategory, ungrouped].includes(name))
      throw new Error("请输入未使用的分组名称")
    return name
  }

  function changeCategory(action, index) {
    const old = local.categories[index]
    const name = action === "removeCat" ? ungrouped : categoryName($("#newCategory"))
    if (action === "createCat") {
      saveLocal([...local.categories, name], local.entries)
      return categoriesDialog()
    }
    const categories = local.categories.flatMap((c) => (c !== old ? [c] : name === ungrouped ? [] : [name]))
    const entries = Object.fromEntries(
      Object.entries(local.entries).map(([id, entry]) => [
        id,
        entry.category === old ? { ...entry, category: name } : entry,
      ]),
    )
    saveLocal(categories, entries)
    categoriesDialog()
  }

  function groupStats(g) {
    return `<div class="between"><h3>接收情况</h3>${g.active ? act("groupStream", "查看信号" + icon("right", 15), g.id, "mint") : ""}</div>
      <p class="between">机器人身份<b>${roles[g.role] || roles.unknown}</b></p>
      <p class="between">最近接收<b>${since(g.last_seen)}</b></p>
      <p class="between">今日有效提及<b>${g.today ?? "—"} 次，共 ${g.unique ?? "—"} 个 CA</b></p>`
  }

  function editGroup(g) {
    editor = { bot, id: g.id }
    const select = opt(
      "editCat",
      g.category,
      options([...local.categories, ungrouped, newCategory]),
      "",
      "群聊分组",
    )
    ctx.openSheet(
      "管理群聊",
      `<div class="sheetPerson"><div><h2>${clean(g.title)}</h2>
      <div id="groupStatus">${groupStatus(g, phase(ctx.data))}</div></div>${btn("permission", "检查权限", "", g.id)}</div>
      ${field("群聊备注", textInput("alias", g.name, "输入群聊备注"), "仅在本机显示。清空备注后使用 Telegram 群名。")}
      ${field("群聊分组", select + `<div class="addBox" id="newCat" hidden>${textInput("newCatName", "", "新建群聊分组", 12)}</div>`)}
      <div class="part"><div class="between"><h3>开启监控</h3><div id="groupSwitch">${monitor(g, "editToggle")}</div></div>
        <p>关闭后停止统计本群的新消息，保留已有记录。</p></div>
      <div class="score" id="groupStats">${groupStats(g)}</div>`,
      "group",
      "saveGroup",
      "保存修改",
    )
  }

  function group(id) {
    const g = groups().find((item) => item.id === Number(id))
    if (!g) throw new Error("群聊已不可用，请刷新群聊列表")
    return g
  }

  async function update(body) {
    if (writing) throw new Error("正在处理上一次操作，请稍候")
    writing = true
    try {
      const result = await ctx.post("/desk/action", body)
      if ((await ctx.refresh()) === false) return
      if (body.id != null && ctx.data.bot !== body.bot) throw new Error("机器人已切换，请重新检查群聊")
      return result
    } finally {
      writing = false
    }
  }

  async function permission(id) {
    const current = group(id)
    const result = await update({ type: "check", bot, id: current.id })
    if (!result) return
    const g = group(id)
    if (ctx.layer === "group" && editor?.id === g.id) {
      if (unavailable(g)) editor.enabled = undefined
      $("#groupStatus").innerHTML = groupStatus(g, phase(ctx.data))
      $("#groupSwitch").innerHTML = monitor(g, "editToggle", editor.enabled)
      $("#groupStats").innerHTML = groupStats(g)
    }
    const hint = unavailable(g)
      ? "机器人已不在群内，请重新邀请后检查权限。"
      : g.role === "restricted"
        ? "群内权限受限，请向管理员核实机器人能否读取群消息。"
        : result.message || "开启监控后，请根据最近接收时间确认能否收到群消息。"
    ctx.modal(
      "检查权限",
      `<h3 class="clip" title="${clean(g.name)}">${clean(g.name)}</h3><p>机器人身份　${roles[g.role] || roles.unknown}</p>
      ${groupStatus(g, phase(ctx.data))}<p>${clean(hint)}</p>${btn("closePop", "完成", "check", "", "primary")}`,
    )
  }

  async function toggle(g, enabled) {
    if (unavailable(g)) throw new Error("机器人已不在群内，请重新邀请后检查权限")
    const result = await update({ type: "toggle", bot, id: g.id, enabled })
    if (!result) return false
    if (group(g.id).active !== enabled) throw new Error("未确认监控状态，请刷新群聊列表")
    return true
  }

  async function saveGroup() {
    const edit = editor
    if (!edit || ctx.layer !== "group" || edit.bot !== ctx.data.bot) throw new Error("请重新打开群聊设置")
    const g = group(edit.id)
    const value = $("#alias").value.trim()
    const alias = value === g.title.trim() ? "" : value
    const selected = $('[data-select="editCat"]').value
    const name = selected === newCategory ? categoryName($("#newCatName")) : selected
    const toggled = edit.enabled != null && edit.enabled !== g.active
    if (toggled && !(await toggle(g, edit.enabled))) return
    if (name !== g.category || alias !== (local.entries[g.id]?.alias || "")) {
      const categories = selected === newCategory ? [...local.categories, name] : local.categories
      saveLocal(categories, { ...local.entries, [g.id]: { alias, category: name } }, toggled)
    }
    if (editor === edit && ctx.layer === "group") ctx.closeSheet()
    ctx.toast("群聊设置已保存")
  }

  function join() {
    const account = ctx.data.account
    if (bot == null) return ctx.navigate("settings")
    const name = account?.username ? "@" + clean(account.username) : "当前机器人"
    const invite =
      account?.can_join_groups === false
        ? "当前机器人不允许加入新群。请先在 BotFather 中检查群聊设置。"
        : "经群管理员同意后，在 Telegram 群内选择添加成员，搜索上方机器人并邀请入群。"
    ctx.modal(
      "接入群聊",
      `<div class="between">${accountIcon}<b class="clip">${name}</b>${phaseStatus(ctx.data)}</div>
      <h3>1　邀请机器人入群</h3><p>${invite}</p>
      <h3>2　发现新群</h3><p>收到入群事件或群内新消息后，群聊才会出现在列表中。机器人已在群内时，可请群成员发送 /start${account?.username ? name : ""}，再刷新群聊。</p>
      <h3>3　检查权限并手动开启监控</h3><p>找到新群后点击「检查权限」，核对群内角色和隐私模式。开启监控后，查看最近接收时间确认收信。</p>
      ${footer("addGroup", "刷新群聊", bot)}`,
    )
  }

  async function refreshGroups(id) {
    const before = new Set(groups().map((g) => g.id))
    if ((await ctx.refresh()) === false || String(ctx.data.bot) !== id) return
    const count = groups().filter((g) => !before.has(g.id)).length
    if (!count) return ctx.toast(ctx.data.error || "暂未发现新群，请确认入群事件或新消息已送达")
    resetFilters()
    ctx.closePop()
    ctx.render()
    ctx.toast("新发现 " + count + " 个群聊，请检查权限后开启监控")
  }

  async function connect() {
    const input = $("#botToken")
    const token = input.value.trim()
    input.value = ""
    if (!token) return ctx.toast("请输入机器人 Token")
    await update({ type: "connect", token }).catch((error) => {
      throw new Error(error.message.replaceAll(token, "••••"))
    })
  }

  async function disconnect(id) {
    if (ctx.data.bot == null || String(ctx.data.bot) !== id) throw new Error("机器人已切换，请重新检查连接")
    const result = await update({ type: "disconnect", bot: ctx.data.bot })
    if (!result) return
    if (ctx.data.bot != null || ctx.data.phase !== "未连接") throw new Error("未确认断开，请重新检查连接")
    ctx.closePop()
    ctx.toast("已断开连接")
  }

  async function savePrefs(reset) {
    const values = reset ? { ...defaults } : { ...ctx.prefs, ...draft }
    if ((await ctx.savePrefs(values)) === false) return ctx.toast("偏好未保存，请检查浏览器存储设置")
    draft = {}
    const themeSaved = !reset || (await ctx.setTheme("light")) !== false
    if ((await ctx.refresh()) === false) return
    if (!themeSaved) return ctx.toast("偏好已恢复，外观未保存")
    ctx.toast(reset ? "已恢复默认外观和看板偏好" : "偏好已保存并应用到看板")
  }

  function render() {
    if (ctx.route !== "groups" && ctx.route !== "settings") return ""
    const list = groups()
    if (ctx.route !== "settings" || ctx.tab !== 2) draft = {}
    if (ctx.route === "groups") return groupPage(list)
    const header = `<div class="settingTabs">${tabs("settings", ["机器人连接", "提醒规则", "看板偏好", "数据与隐私"], ctx.tab)}</div>`
    if (ctx.tab === 1) {
      const web = ctx.data.webToastV1
        ? `<section class="card settingsBody toastPrefs"><div class="pref"><div><h3>网页弹窗</h3><p>设置工作台和行情网页的讨论提醒、位置与大小</p></div>${btn("webToastSettings", "设置弹窗", "bell")}</div></section>`
        : ""
      return header + web + ctx.rules()
    }
    const body =
      ctx.tab === 2
        ? preferences({ ...ctx.prefs, ...draft })
        : ctx.tab === 3
          ? privacy()
          : connection(ctx.data, list)
    return header + `<div class="settingsGrid">${body}</div>`
  }

  async function action(a, id) {
    switch (a) {
      case "groupTab":
        tab = Number(id)
        return ctx.render()
      case "clearGroups":
        resetFilters()
        return ctx.render()
      case "join":
        return join()
      case "addGroup":
        return refreshGroups(id)
      case "permission":
        return permission(id)
      case "editGroup":
        return editGroup(group(id))
      case "saveGroup":
        return saveGroup()
      case "toggleGroup": {
        const g = group(id)
        if (await toggle(g, !g.active)) ctx.toast(g.active ? "已暂停监控" : "监控已开启，请确认收信")
        return
      }
      case "editToggle": {
        const g = group(id)
        if (editor?.id !== g.id || unavailable(g)) return
        editor.enabled = !(editor.enabled ?? g.active)
        $("#groupSwitch .switch").classList.toggle("on", editor.enabled)
        const button = $("#groupSwitch button")
        button.title = editor.enabled ? "暂停监控" : "开启监控"
        button.setAttribute("aria-label", button.title)
        return
      }
      case "groupStream": {
        const g = group(id)
        if (!g.active) return ctx.toast("该群未开启监控")
        Object.assign(ctx.stream, { groups: [g.id], chain: "all", source: 0, n: 30 })
        return ctx.navigate("stream")
      }
      case "categories":
        return categoriesDialog()
      case "renameCat":
        return ctx.modal(
          "修改分组名称",
          textInput("newCategory", local.categories[Number(id)], "新名称", 12) +
            footer("saveCat", "保存", id),
        )
      case "createCat":
      case "saveCat":
      case "removeCat":
        return changeCategory(a, Number(id))
      case "connect":
        return connect()
      case "botCheck":
        if ((await ctx.refresh()) === false) return
        return ctx.toast(ctx.data.error || ctx.data.phase + " · 最近同步 " + syncTime(ctx.data))
      case "disconnect":
        return ctx.modal(
          "断开机器人",
          `<p>确定断开 ${clean(ctx.data.account?.username ? "@" + ctx.data.account.username : "当前机器人")} 吗？所有群聊将停止接收，历史记录和监控开关会保留。</p>` +
            footer("stopBot", "断开连接", ctx.data.bot),
        )
      case "stopBot":
        return disconnect(id)
      case "pref-period":
      case "pref-mode":
      case "pref-order":
        draft[a.slice(5)] = a === "pref-period" ? Number(id) : id
        return ctx.render()
      case "savePref":
        return savePrefs(false)
      case "resetPref":
        return savePrefs(true)
    }
  }

  function change(key, value) {
    switch (key) {
      case "editCat":
        $("#newCat").hidden = value !== newCategory
        if (value === newCategory) $("#newCatName").focus()
        return
      case "category":
        category = value
        break
      case "prefChain":
        draft.chain = value
        break
      case "prefSource":
        draft.source = Number(value)
        break
      default:
        return
    }
    ctx.render()
  }

  function input(el) {
    if (el.id !== "findGroup") return
    search = el.value
    ctx.render()
  }

  return { groups, render, action, change, input }
}

function phaseStatus(data) {
  const value = phase(data)
  const color =
    value === "接收中"
      ? "mint"
      : data.error || value === "接收中断"
        ? "red"
        : value === "未连接"
          ? "muted"
          : "gold"
  return status(value, color)
}

function guide(ic, name, rows) {
  return `<section class="card">${block(ic, name, "sky")}${rows
    .map(
      ([title, text], i) =>
        `<div class="note"><span class="badge sky">${i + 1}</span><div><h3>${title}</h3><p>${text}</p></div></div>`,
    )
    .join("")}</section>`
}

function info(ic, title, color, text) {
  return `<section class="card infoBox">${block(ic, title, color)}<p>${text}</p></section>`
}

function connection(data, list) {
  const account = data.account
  const connected = data.bot != null
  const name = account?.username
    ? "@" + clean(account.username)
    : connected
      ? "Telegram 机器人"
      : "连接 Telegram 机器人"
  const summary = connected
    ? `已接入 ${list.length} 个群聊，已开启监控 ${list.filter((g) => g.active).length} 个`
    : "请使用专用机器人，避免接收冲突。"
  const controls = connected
    ? connectionDetails(data)
    : data.phase === "正在验证"
      ? `<div class="pad"><p>正在核对机器人身份和 Webhook 配置，请稍候。</p>${btn("botCheck", "检查连接", "refresh")}</div>`
      : `<div class="pad"><div class="field"><label for="botToken">机器人 Token</label>
        <input id="botToken" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="输入 BotFather 提供的 Token">
        <p>只在本机输入。提交后清空输入框，工作台不会将 Token 写入浏览器存储。</p></div>
        <div class="cluster">${btn("connect", "验证并连接", "link", "", "primary")}${btn("botCheck", "检查连接", "refresh")}</div></div>`
  const next = connected
    ? `<section class="card infoBox">${block("alert", "断开机器人", "coral")}<div class="between">
       <p>断开后，所有群聊停止接收新消息。<br>重新连接同一机器人后，沿用上次的监控开关。</p>
       ${btn("disconnect", "断开连接", "", "", "red")}</div></section>`
    : info(
        "people",
        "接入后的下一步",
        "mint",
        "连接后前往群聊管理，邀请机器人入群并检查权限，再手动开启新群监控。",
      )
  return `<div class="stack"><section class="card"><div class="botHeader">${accountIcon}
      <div class="clip"><h2><span class="clip">${name}</span></h2><p>${summary}</p></div>${phaseStatus(data)}</div>
      ${data.error ? `<div class="warning" role="alert">${icon("alert")} ${clean(data.error)}</div>` : ""}
      ${controls}</section>${next}</div>
    <div class="stack">${guide("bot", "接入步骤", [
      ["创建机器人", "在 @BotFather 用 /newbot 创建机器人，获取 Token。"],
      ["检查群聊隐私模式", "核对群内角色和隐私设置，确认可接收普通消息。"],
      ["邀请进群并验证", "开启监控后，根据最近接收时间确认收信。"],
    ])}${info("shield", "接收方式", "mint", "接收器使用长轮询读取新事件，无法回查群聊历史。检测到已有 Webhook 时会停止连接，保留原配置。")}</div>`
}

function connectionDetails(data) {
  const read = data.account?.can_read_all_group_messages
  const join = data.account?.can_join_groups
  const line = (name, value, note) =>
    `<div class="settingLine"><span>${name}</span>${value}<span class="muted">${note}</span></div>`
  const flag = (v, yes, no) =>
    v == null
      ? status("未知", "muted")
      : `<b class="${v ? "mint" : "gold"}">${icon(v ? "check" : "info", 16)} ${v ? yes : no}</b>`
  return (
    line("连接状态", phaseStatus(data), "最近同步 " + syncTime(data)) +
    line(
      "群聊隐私模式",
      flag(read, "已关闭", "已开启"),
      read ? "请在群内确认实际收信情况" : "普通群消息可能不可见",
    ) +
    line(
      "允许加入群聊",
      flag(join, "已允许", "未允许"),
      join ? "可邀请机器人加入新群" : "请核对 BotFather 设置",
    ) +
    `<div class="bar inset">${btn("botCheck", "检查连接", "refresh")}${act("nav", "前往群聊管理" + icon("right", 15), "groups", "mint")}</div>`
  )
}

function preferences(values) {
  const lines = [
    ["首页时间范围", "打开雷达首页时使用", "period"],
    ["默认链", "适用于首页和实时信号", "chain"],
    ["实时信号排列", "可将同一 CA 的消息合并", "mode"],
    ["时间排序", "按消息接收时间排列", "order"],
    ["信号来源", "临时筛选不会影响接收", "source"],
  ]
  const rows = lines
    .map(([title, note, key]) => {
      const control =
        key === "chain"
          ? opt("prefChain", values.chain, choices.chain, "", title)
          : key === "source"
            ? opt("prefSource", values.source, sources, "", title)
            : segmented("pref-" + key, choices[key], values[key])
      return `<div class="pref"><div><h3>${title}</h3><p>${note}</p></div>${control}</div>`
    })
    .join("")
  return `<section class="card settingsBody">${block("home", "看板偏好", "sky")}
      <div class="pref"><div><h3>外观</h3><p>切换后立即生效并保存</p></div>${themeControl(true)}</div>
      ${rows}<div class="bar inset">${act("resetPref", "恢复默认", "", "muted")}${btn("savePref", "保存偏好", "check", "", "primary")}</div></section>
    <div class="stack">${guide("info", "设置的作用范围", [
      ["当前浏览器", "保存后立即应用，重新打开时沿用这些偏好。恢复默认只会重置外观和本页偏好。"],
      ["临时筛选", "在首页调整群聊和时间只影响当前视图。"],
      ["监控范围", "要开始或停止统计具体群聊，请到群聊管理调整开关。"],
    ])}${info("pause", "暂停刷新", "sky", "暂停时保留当前阅读位置，接收器继续工作。恢复后读取最新数据。")}</div>`
}

function privacy() {
  const rows = [
    [
      "群聊与提及记录",
      "按机器人保存群名、角色、监控开关、消息编号、时间、来源、可辨认的发送者编号和候选地址，不保存消息原文。",
      "本机数据库",
    ],
    ["关注与提醒", "按机器人保存关注对象、规则和面板提醒。工作台不会向 Telegram 发送消息。", "本机数据库"],
    ["看板偏好和群聊显示", "主题和偏好按浏览器保存。群聊备注与分组按机器人和群聊区分。", "本机浏览器"],
    ["机器人 Token", "接收器在连接期间使用，不写入浏览器存储或本机数据库。", "进程内存"],
  ]
  return `<div class="stack"><section class="card settingsBody">${block("shield", "本机保存的内容", "mint")}
      ${rows.map(([title, text, tag]) => `<div class="pref"><div><h3>${title}</h3><p>${text}</p></div>${label(tag, "sky")}</div>`).join("")}</section>
      ${info("alert", "记录保留", "coral", "本机数据库未加密。暂停监控、断开连接或恢复看板默认设置后，已有记录仍然保留。")}</div>
    <div class="stack">${guide("info", "统计说明", [
      [
        "有效提及",
        "同一群聊中，同一账号在 60 秒内重复提及同一 CA 只计一次。机器人播报、匿名和待验证信号不计入主榜。",
      ],
      ["首次发现", "以所选群聊范围内该 CA 的首条有效提及为准，与发行时间无关。"],
      ["缺失数据", "统计或行情暂缺时显示横线。接收中断期间可能存在数据缺口。"],
    ])}${info("link", "外部联动", "gold", "行情服务使用公开地址查询价格与链上信息，不附带群名、发送者或消息原文。打开代币外链时会访问第三方网站。")}</div>`
}
