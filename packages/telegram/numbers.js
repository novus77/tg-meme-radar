export function usd(value) {
  if (value == null) return "—"
  const n = Number(value)
  if (n > 0 && n < 1e-8) return "$" + n.toExponential(3)
  return (
    "$" +
    n.toLocaleString("en-US", {
      maximumSignificantDigits: 4,
      notation: n >= 10000 ? "compact" : "standard",
    })
  )
}
export const changeText = (n) => (n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(2) + "%")
export function quoteTime(q, now) {
  if (!q.quoteAtMs) return q.market
  const date = new Date(q.quoteAtMs)
  const time =
    date.toDateString() === new Date(now).toDateString()
      ? date.toLocaleTimeString("zh-CN", { hour12: false })
      : date.toLocaleString("zh-CN", { hour12: false })
  const age = Math.max(0, Math.floor((now - q.quoteAtMs) / 1000))
  return (
    q.market +
    " · 本机获取 " +
    time +
    " · " +
    (age < 60 ? age + " 秒" : Math.floor(age / 60) + " 分钟") +
    "前"
  )
}
export function figures(q) {
  return [
    ["市值", q.cap],
    ["流动性", q.liquidity],
    ["5 分钟成交额", q.volume],
    ["1 小时成交额", q.hour],
    ["FDV", q.fdv],
    ["5 分钟买入", q.buys5m, "笔"],
    ["5 分钟卖出", q.sells5m, "笔"],
    ["池龄", q.created, "age"],
  ].map(([label, value, unit]) => {
    const minutes = Math.floor((q.quoteAtMs - value) / 60000)
    const age =
      minutes < 0
        ? "—"
        : minutes < 60
          ? minutes + " 分钟"
          : minutes < 1440
            ? Math.floor(minutes / 60) + " 小时"
            : Math.floor(minutes / 1440) + " 天"
    return [
      label,
      value == null ? "—" : unit === "age" ? age : unit ? value + " " + unit : usd(value),
      unit === "age" && value ? new Date(value).toLocaleString("zh-CN") : (value ?? ""),
    ]
  })
}

export function curveFigures(q) {
  const c = q.curve
  if (!c) return []
  const unit = c.currency.length > 12 ? c.currency.slice(0, 6) + "…" + c.currency.slice(-4) : c.currency
  const quantity = value => value.toLocaleString("en-US", { maximumSignificantDigits: 5 }) + " " + unit
  return [
    [c.platform === "Pump.fun" ? "实际储备" : "实际募集", quantity(c.reserve), c.currency],
    ["储备折算", usd(c.reserveUsd), c.reserveUsd],
    ...(c.target == null ? [] : [["募集目标", quantity(c.target), c.currency]]),
    ...(c.nativePrice == null ? [] : [[c.platform === "Pump.fun" ? "曲线单价" : "最近成交价", quantity(c.nativePrice), c.currency]]),
  ]
}
