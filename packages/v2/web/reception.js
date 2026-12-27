const states = {
  connecting:["waiting", "正在连接 Telegram", "等待首次收信检查"],
  online:["good", "Telegram 收信正常"],
  retrying:["warn", "Telegram 正在重试", "新信号可能延迟"],
  interrupted:["bad", "Telegram 收信中断", "正在自动重连，群信号可能延迟"],
  delayed:["warn", "Telegram 收信延迟", "超过 35 秒未完成检查，请留意新信号延迟"],
  recovered:["good", "Telegram 收信已恢复", "可在实时信号中核对断线期间的提及"],
  stopped:["bad", "Telegram 收信已停止", "请联系管理员处理"],
  paused:["warn", "机器人已暂停", "暂停期间不采集新信号"],
  webhook:["waiting", "Webhook 模式", "无轮询心跳"],
  unknown:["waiting", "Telegram 状态待确认"],
  service:["bad", "雷达服务连接中断", "无法确认 Telegram 状态，正在重试"],
  unavailable:["bad", "雷达服务暂不可用", "无法确认 Telegram 状态，正在重试"],
  demo:["waiting", "模拟信号"],
}
const date = new Intl.DateTimeFormat("zh-CN", {month:"numeric",day:"numeric"})
const clock = new Intl.DateTimeFormat("zh-CN", {hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"})

// Only the heading is live. Repeated polls update the counters without repeating an announcement.
export function showReception(node, value, operator = false) {
  const state = Object.hasOwn(states, value?.state) ? value.state : "unknown"
  const [tone, title, help] = states[state]
  if (!node.childElementCount) {
    const label = document.createElement("span")
    label.setAttribute("role","status")
    label.setAttribute("aria-atomic","true")
    node.append(label, document.createElement("span"), document.createElement("time"))
  }
  const [label, detail, checked] = node.children
  node.hidden = false
  if (node.dataset.state !== state) {
    node.dataset.state = state
    node.dataset.tone = tone
    label.textContent = title
  }
  const hint = operator && state === "stopped"
    ? value.reason === "conflict" ? "请排查重复轮询或 Webhook 冲突，处理后重启接收器" : "请核对机器人凭据，处理后重启接收器"
    : value?.reason === "rate_limit" ? "Telegram 限流，稍后自动重试" : help
  const text = [hint, value?.failures && (operator || state === "retrying" || state === "interrupted" || state === "stopped") ? "连续失败 " + value.failures + " 次" : ""].filter(Boolean).join(" · ")
  if (detail.textContent !== text) detail.textContent = text
  const at = value?.lastSuccess
  const day = at && new Date(at).toDateString() !== new Date().toDateString() ? date.format(at) + " " : ""
  const last = at ? "上次检查成功 " + day + clock.format(at) : ""
  if (checked.textContent !== last) checked.textContent = last
}

// Separate the personal group lifecycle from the shared Telegram transport.
export function showMonitoring(node, value, sources = []) {
  const paused = value?.paused || 0
  const retrying = value?.retrying || 0
  node.hidden = !paused && !retrying
  const item = sources.find(s=>s.visibility==="private" && (paused ? s.pauseReason && !s.enabled : s.retry?.attempts>=2))
  const key = JSON.stringify([paused,retrying,item?.id,item?.name,item?.pauseReason,item?.allowed])
  if (node.dataset.counts === key) return
  node.dataset.counts = key
  node.dataset.tone = paused ? "bad" : "warn"
  const title = [paused && paused + " 个群监控中断", retrying && retrying + " 个群正在续验"].filter(Boolean)
  node.querySelector("strong").textContent = title.join(" · ")
  const cause = {
    MEMBER_REQUIRED:"成员验证已失效，请重新验证后开启监控。",
    SOURCE_UNAVAILABLE:"来源已暂停，请检查机器人和群聊接入状态。",
    QUOTA_FULL:"监控额度不足，请先释放名额。",
  }
  const tip = !paused ? "正在自动重试，凭证到期前仍可收信。" :
    item?.allowed && item.pauseReason!=="QUOTA_FULL" ? "可以重新开启监控，暂停期间不补发。" :
    cause[item?.pauseReason] || "请检查群成员身份和监控开关。"
  const prefix = item ? "「"+item.name+"」"+((paused || retrying)>1?"等":"")+" · " : ""
  node.querySelector("small").textContent = prefix + tip
}
