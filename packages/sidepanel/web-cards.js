const kinds = ["normal", "person", "joint"]
const labels = ["普通讨论", "重点关注", "多人共提"]
const chains = { solana: "SOL", ethereum: "ETH", bsc: "BSC", xlayer: "X Layer" }
const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
})
const money = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 })

function key(e) {
  if (!e.chain) return "pending:" + e.eventId
  return e.chain + ":" + (e.chain === "solana" ? e.ca : e.ca.toLowerCase())
}

function priority(e, prefs) {
  return kinds.findLastIndex(kind => prefs.types.includes(kind) && e.eligible.includes(kind))
}

function busy(card) {
  return card.hover || card.focus || card.expanded
}

function refresh(card, prefs) {
  card.events.sort((a, b) => b.receivedAtMs - a.receivedAtMs)
  card.latest = card.events[0]
  card.rank = Math.max(...card.events.map(e => priority(e, prefs)))
}

// Keep revision tombstones separate from visible cards so a quote cannot reopen a dismissed event.
export function cardState() {
  const seen = new Map()
  const cards = []
  let session
  let folded = 0
  function dismiss(card) {
    const index = cards.indexOf(card)
    if (index >= 0) cards.splice(index, 1)
    if (!cards.length) folded = 0
  }

  function update(batch, now = Date.now()) {
    const prefs = batch.prefs
    if (session !== batch.session || batch.reset || !prefs.enabled) {
      cards.length = 0
      seen.clear()
      folded = 0
      session = batch.session
    }
    if (batch.reset || !prefs.enabled) return
    const patches = new Map(batch.quotes?.map(patch => [patch.eventId, patch]))
    for (const card of cards.slice()) {
      if (patches.size) card.events = card.events.map(event => {
        const patch = patches.get(event.eventId)
        return patch?.revision === event.revision ? { ...event, quote: patch.quote } : event
      })
      card.events = card.events.filter(e => priority(e, prefs) >= 0)
      if (!card.events.length) {
        dismiss(card)
        continue
      }
      refresh(card, prefs)
      if (card.seconds !== prefs.seconds) {
        card.seconds = prefs.seconds
        card.left = prefs.seconds * 1000
      }
    }
    for (const e of batch.events) {
      const prior = seen.get(e.eventId)
      if (prior && prior.revision >= e.revision) continue
      const old = cards.find(c => c.events.some(item => item.eventId === e.eventId))
      const active = e.operation === "upsert" && priority(e, prefs) >= 0
      seen.set(e.eventId, { revision: e.revision, shown: prior?.shown || active || e.operation === "retract", at: now })
      if (old) {
        if (active && key(old.latest) === key(e)) {
          const rank = old.rank
          old.events = old.events.map(item => item.eventId === e.eventId ? e : item)
          refresh(old, prefs)
          if (old.rank > rank) old.ring = true
          continue
        }
        old.events = old.events.filter(item => item.eventId !== e.eventId)
        if (!old.events.length) dismiss(old)
        if (old.events.length) refresh(old, prefs)
      }
      if (!active || (!old && (prior?.shown || (!prior && now - e.receivedAtMs > (batch.catchUp ? 30000 : 8000))))) continue
      const match = prefs.merge && cards.find(c =>
        key(c.latest) === key(e) && Math.abs(e.receivedAtMs - c.latest.receivedAtMs) <= 30000)
      const card = match || (old && !old.events.length ? old : { events: [], ring: true })
      if (!match) cards.unshift(card)
      if (priority(e, prefs) > card.rank) card.ring = true
      if (!old || (!match && card !== old)) {
        card.seconds = prefs.seconds
        card.left = prefs.seconds * 1000
      }
      card.events.unshift(e)
      refresh(card, prefs)
      // The full counts come from the projection. Retain only recent sources for the detail pane.
      card.events.length = Math.min(card.events.length, 100)
    }
    cards.sort((a, b) => b.latest.receivedAtMs - a.latest.receivedAtMs)
    while (cards.length > prefs.max) {
      const free = cards.filter(c => !busy(c))
      const victim = (free.length ? free : cards).toSorted((a, b) => b.rank - a.rank).at(-1)
      if (batch.context || (free.length && cards.length - free.length >= prefs.max)) folded++
      dismiss(victim)
    }
    if (!cards.length || cards.length < prefs.max) folded = 0
    for (const [id, entry] of seen) {
      if (now - entry.at > 120000 && !cards.some(c => c.events.some(e => e.eventId === id))) seen.delete(id)
    }
  }
  return { cards, update, dismiss, clearFolded() { folded = 0 }, get folded() { return folded } }
}

function cap(e) {
  const info = market(e.quote)
  return e.chain && info.startsWith("市值约 ") ? info.split(" · ")[0].slice(2) : ""
}

function market(q) {
  if (!q) return ""
  if (q.reason) return /流动性|liquid/i.test(q.reason) ? "暂停报价" : "暂无有效报价"
  if (!q.observedAtMs || Date.now() - q.observedAtMs > 45000) return "暂无有效报价"
  const cap = q.cap > 0 ? "市值约 $" + money.format(q.cap) : ""
  const change = Number.isFinite(q.change) ? "5分 " + (q.change > 0 ? "+" : "") + q.change + "%" : ""
  return [cap, q.progress ? "内盘 " + q.progress : change].filter(Boolean).join(" · ")
}

// Coordinates are local to the preview or iframe. The host owns anchor history and invalidation.
// Both trading sites use bottom controls even when no trade-panel marker exists.
function usableHeight(height, site) {
  return height - (site === "gmgn" || site === "debot" ? 96 : 0)
}

export function cardLayout(width, height, prefs, context, expanded = false) {
  height = usableHeight(height, context.site)
  const profile = prefs.docking?.[context.site]
  const follow = profile?.mode === "follow"
  const anchor = context.anchor
  const avoid = anchor ? [...context.avoid, anchor] : [...context.avoid]
  // Leave the native centre stack free even during its entrance animation.
  if (follow && !anchor && ["gmgn", "debot"].includes(context.site)) {
    const half = 205 + profile.gap
    avoid.push({ x: width / 2 - half, y: 0, width: half * 2, height: 320 })
  }
  const unit = Math.max(56, Math.min(76, anchor?.height ?? 70))
  const reserve = prefs.safe ? Math.min(width * .32, 360) : 0

  function column(x, edge, w, bottom) {
    if (x < 0 || x + w > width || edge < 0 || edge > height) return
    const obstacles = avoid.filter(r => x < r.x + r.width && x + w > r.x)
    const room = bottom
      ? edge - Math.max(0, ...obstacles.filter(r => r.y < edge).map(r => r.y + r.height))
      : Math.min(height, ...obstacles.filter(r => r.y + r.height > edge).map(r => r.y)) - edge
    return { x, edge, width: w, bottom, room }
  }

  if (follow && anchor && !expanded) {
    const left = anchor.x - profile.gap
    const right = anchor.x + anchor.width + profile.gap
    const edge = context.bottom ? Math.min(height, anchor.y + anchor.height) : anchor.y
    const band = context.bottom ? edge - unit : edge
    const nearby = context.avoid.filter(r => r.y < band + unit && r.y + r.height > band)
    const before = left - Math.max(0, ...nearby.filter(r => r.x < left).map(r => r.x + r.width))
    const after = Math.min(width, ...nearby.filter(r => r.x + r.width > right).map(r => r.x)) - right
    const first = profile.side === "auto" ? before >= after : profile.side === "left"
    const widths = profile.width === "match" && anchor.width >= 268 ? [anchor.width, 268] : [268]
    for (const w of widths) {
      for (const onLeft of [first, !first]) {
        const slot = column(onLeft ? left - w : right, edge, w, context.bottom)
        if (slot?.room >= unit) return { ...slot, unit, match: widths.length > 1 && w === anchor.width }
      }
    }
  }

  function fixed(w, min) {
    const space = width - reserve
    if (space < w + 24) return
    const xs = { l: 12, c: (space - w) / 2, r: space - w - 12 }
    const bottom = prefs.position[0] === "b"
    for (const up of [bottom, !bottom]) {
      for (const x of [xs[prefs.position[1]], xs.l, xs.r, xs.c]) {
        const slot = column(x, up ? height - 12 : 12, w, up)
        if (slot?.room >= min) return slot
      }
    }
  }
  if (!follow || !anchor || expanded) {
    const w = follow ? 268 : { compact: 298, standard: 356, large: 420 }[prefs.size]
    const slot = fixed(Math.min(w, width - reserve - 24), follow ? unit : 120)
    if (slot && slot.width >= (follow ? 268 : 280)) return { ...slot, unit: follow ? unit : 0 }
  }
  const pill = fixed(124, 32)
  return pill && { ...pill, pill: true }
}

const css = `
:host{pointer-events:none;color-scheme:light dark}
*{box-sizing:border-box}
[hidden]{display:none!important}
section{position:fixed;inset:12px;z-index:2147483647;display:flex;flex-direction:column;gap:10px;pointer-events:none;
font:12px/1.5 system-ui,sans-serif;color:light-dark(#182333,#f3f6fc);--panel:light-dark(#fff,#1d212b);--muted:light-dark(#596677,#abb5c7);
--tone:light-dark(#165dc3,#86bbff)}
section.safe{right:calc(12px + var(--toast-reserve,min(32vw,360px)))}
section.inline{position:absolute;right:12px}
article,button{pointer-events:auto;border:0;color:inherit;font:inherit}
article,.fold{background:var(--panel);box-shadow:0 6px 20px #0002;border:1px solid color-mix(in srgb,var(--tone) 25%,transparent);
border-radius:14px;max-width:100%;flex:none;overflow:hidden}
article{width:356px;padding:12px 14px;position:relative;outline-offset:-3px}
.person{--tone:light-dark(#915700,#ffcc65)}
.joint{--tone:light-dark(#007552,#54dfad)}
header,.line,footer,.meta{display:flex;align-items:center;gap:7px}
.grow,b,.source,.quote{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.grow{flex:1}
.avatar,.badge,.detail,.jump{color:var(--tone);background:color-mix(in srgb,var(--tone) 11%,transparent);border-radius:7px}
.avatar{width:40px;line-height:40px;border-radius:50%;text-align:center;font-size:18px;font-weight:600}
b{font-size:16px}
.badge,.chain,strong,button{flex:none;white-space:nowrap}
.badge{padding:2px 6px}
.source{margin-top:2px}
.chain,time,.quote,.history{color:var(--muted)}
.meta{justify-content:space-between;margin:10px 0;flex-wrap:wrap;row-gap:2px}
button{cursor:pointer;background:none;padding:4px 6px;border-radius:7px}
button:hover{background:color-mix(in srgb,var(--tone) 18%,transparent)}
button:disabled{opacity:.6;cursor:default}
.close{font-size:19px;line-height:20px;margin-left:auto}
.copy{padding-left:0;font-family:ui-monospace,monospace}
.detail{margin-left:auto}
aside{margin-top:8px;overflow:auto;overscroll-behavior:contain;max-height:min(32vh,210px);overflow-wrap:anywhere}
code{display:block;user-select:all;margin:6px 0}
.jump{margin:6px 0}
.bar{position:absolute;bottom:0;left:0;width:100%;height:3px;background:var(--tone);transform-origin:left}
.compact article{width:298px;padding:8px 10px}
.compact .avatar{width:32px;line-height:32px}
.compact .meta{font-size:11px;margin:6px 0}
.compact time,.narrow time{display:none}
.large article{width:420px;padding:16px 18px}
.large .avatar{width:50px;line-height:50px}
.large .meta,.large .source{font-size:14px}
.large b{font-size:18px}
.fold{padding:5px 10px;color:var(--tone);text-overflow:ellipsis}
section.placed{inset:0}
.placed>article,.placed>.fold{position:absolute;overflow-y:auto}
[data-color=bsc]{--panel:linear-gradient(105deg,light-dark(#fff5d9,#423416),light-dark(#fffaf0,#2d281b));--tone:light-dark(#784800,#ffda68);--edge:light-dark(#cfa746,#b38c2e)}
[data-color=solana]{--panel:linear-gradient(112deg,light-dark(#f3ebff,#392451),light-dark(#edf4fa,#28233c) 54%,light-dark(#e1faf4,#133a36));--tone:light-dark(#005f52,#78f2ce);--edge:light-dark(#af94dd,#8f73d0)}
[data-color=xlayer]{--panel:linear-gradient(105deg,light-dark(#edf0f5,#292d34),light-dark(#fafafa,#18191d));--tone:light-dark(#374151,#e5e7eb);--edge:light-dark(#94a3b8,#64748b)}
[data-color=ethereum]{--panel:linear-gradient(105deg,light-dark(#eaf0ff,#25345b),light-dark(#f4f6ff,#21243c));--tone:light-dark(#344ba0,#a6beff);--edge:light-dark(#91aaf0,#678ae6)}
[data-color]{--muted:light-dark(#424e61,#cccdd3);border-color:var(--edge)}
.dock article{padding:0 10px;border-radius:11px;border:0;box-shadow:0 5px 16px #0002;overflow:hidden auto;color:light-dark(#151821,#f8f8fb)}
.dock article:before{content:"";position:absolute;inset:0;pointer-events:none;border-radius:inherit;box-shadow:inset 0 0 0 .5px var(--edge,var(--tone))}
.dock header{height:var(--unit);gap:9px}
.dock .avatar{flex:none;width:35px;height:35px;line-height:35px;font-size:15px;position:relative;color:var(--tone);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 24%,transparent);
background:linear-gradient(145deg,color-mix(in srgb,var(--tone) 26%,transparent),color-mix(in srgb,var(--tone) 6%,transparent))}
.avatar img{position:absolute;inset:0;width:100%;height:100%;border-radius:50%;object-fit:cover}
.dock .chain{position:absolute;bottom:-5px;left:50%;transform:translateX(-50%);font:600 8px/11px system-ui;background:#141821;padding:0 5px;border-radius:9px;
color:#ddd;border:.5px solid color-mix(in srgb,currentColor 60%,transparent)}
.chain[data-chain=bsc]{color:#f9cb46}.chain[data-chain=solana]{color:#64ecc8}.chain[data-chain=ethereum]{color:#9cb6ff}
.dock .grow{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;font-family:-apple-system,"PingFang SC",system-ui,sans-serif}
.dock .line,.dock footer{height:21px;gap:5px;min-width:0}
.dock .source,.dock b{flex:0 1 auto;margin:0;font-size:12px;line-height:16px;font-weight:570}
.dock .source{max-width:26%;margin-left:-1px;flex-shrink:0;font-weight:460}
.dock .badge{font-size:11px;line-height:16px;font-weight:550;padding:0;background:none}
.dock button{padding:0;border-radius:6px}
.dock .close{color:var(--muted);font:300 18px/20px system-ui;width:20px;height:21px}
.dock strong{color:var(--tone);font-size:12px;font-weight:600;max-width:52px;overflow:hidden;text-overflow:ellipsis}
.dock .copy{display:flex;align-items:center;gap:4px;min-width:0;height:21px;font:450 11px/14px ui-monospace,monospace;color:var(--muted)}
.dock .copy:after{content:"";width:7px;height:7px;border:1px solid currentColor;border-radius:2px;box-shadow:-2px -2px 0 -1px var(--panel),-2px -2px 0 0 currentColor;margin:2px 0 0 2px}
.dock .copy[data-copied]:after{display:none}
.dock .detail{min-width:42px;height:23px;font-size:11px;font-weight:600}
.dock .quote,.dock .fallback{font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dock .fallback{font-size:0;width:6px;height:6px;border-radius:50%;background:var(--tone);opacity:.55;flex:none;margin-left:2px}
.dock .bar{height:2px;opacity:.45}
.dock button:focus-visible{outline:2px solid var(--tone);outline-offset:1px}
.dock aside{border-top:1px solid color-mix(in srgb,var(--tone) 18%,transparent);padding-top:7px}
.dock code{padding:5px;border-radius:5px;background:color-mix(in srgb,var(--tone) 7%,transparent)}
.dock aside{margin:0 0 8px}
.dock .jump{padding:4px 6px}
.telegram{flex:none;width:14px;height:14px;background:#299dde;border-radius:50%}
.telegram:after{content:"";display:block;background:white;width:100%;height:100%;clip-path:polygon(14% 48%,80% 24%,69% 79%,46% 61%,35% 68%,38% 54%,68% 36%,32% 53%)}
@media(prefers-reduced-motion:reduce){.bar{display:none}}
`

let lastSound = -Infinity
function chime(context) {
  if (!window.AudioContext || performance.now() - lastSound < 3000) return context
  lastSound = performance.now()
  try {
    const audio = context || new AudioContext()
    if (audio.state !== "running") return audio
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = 740
    volume.gain.setValueAtTime(0.05, audio.currentTime)
    volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.17)
    tone.connect(volume).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + 0.18)
    return audio
  } catch {
    // Audio may be unavailable inside a cross-origin extension frame.
    return context
  }
}

export function mountCards(root, open, onDismiss) {
  const host = document.createElement("div")
  const original = root.style.pointerEvents
  root.style.pointerEvents = "none"
  root.append(host)
  const shadow = host.attachShadow({ mode: "open" })
  function add(parent, tag, name, text) {
    const el = document.createElement(tag)
    el.className = name
    if (tag === "button") el.type = "button"
    if (text) el.textContent = text
    parent.append(el)
    return el
  }
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  shadow.adoptedStyleSheets = [sheet]
  const stack = add(shadow, "section", "")
  stack.setAttribute("aria-live", "polite")
  stack.setAttribute("aria-label", "讨论提醒")
  const fold = add(stack, "button", "fold")
  fold.hidden = true
  fold.style.order = "10"
  const state = cardState()
  const views = new Map()
  const inline = root.hasAttribute("data-preview")
  let preview = inline
  let context
  let prefs
  let expanded = false
  let timer
  let audio
  let last = performance.now()
  let previous
  let destroyed = false

  function report(rects) {
    if (preview) return
    const signature = JSON.stringify(rects)
    if (previous === signature) return
    previous = signature
    window.dispatchEvent(new CustomEvent("toast-bounds", { detail: rects }))
  }

  function create(card) {
    const el = add(stack, "article", "")
    const header = add(el, "header", "")
    const avatar = add(header, "span", "avatar")
    const initial = add(avatar, "span", "")
    const image = document.createElement("img")
    image.alt = ""
    image.hidden = true
    image.referrerPolicy = "no-referrer"
    image.onload = () => { image.hidden = false; initial.hidden = true }
    image.onerror = () => { image.hidden = true }
    const body = add(header, "div", "grow")
    const line = add(body, "div", "line")
    const telegram = add(line, "span", "telegram")
    telegram.setAttribute("aria-label", "Telegram")
    const symbol = add(line, "b", "")
    const chain = add(line, "span", "chain")
    const badge = add(line, "span", "badge")
    const close = add(line, "button", "close", "×")
    close.setAttribute("aria-label", "关闭")
    const source = add(body, "div", "source")
    const meta = add(el, "div", "meta")
    const count = add(meta, "strong", "")
    const quote = add(meta, "span", "quote")
    const footer = add(el, "footer", "")
    const copy = add(footer, "button", "copy")
    copy.setAttribute("aria-label", "复制完整 CA")
    const time = add(footer, "time", "")
    const fallback = add(footer, "span", "fallback", "备用位")
    fallback.title = "暂未识别平台通知，使用备用位置"
    const detail = add(footer, "button", "detail")
    const aside = add(el, "aside", "")
    const summary = add(aside, "div", "")
    const status = add(aside, "div", "")
    const address = add(aside, "code", "")
    const jump = add(aside, "button", "jump", "在新标签打开 Debot ↗")
    const history = add(aside, "div", "history")
    const bar = add(el, "div", "bar")

    close.onclick = () => {
      onDismiss?.(card.events)
      state.dismiss(card)
      render()
    }
    copy.onclick = async () => {
      if (preview) return detail.click()
      const ca = card.latest.ca
      try {
        await navigator.clipboard.writeText(ca)
        if (ca === card.latest.ca) {
          copy.textContent = "已复制 ✓"
          copy.dataset.copied = ""
        }
      } catch {
        if (ca !== card.latest.ca || !el.isConnected) return
        status.textContent = "复制失败，请手动选择下方地址"
        card.expanded = true
        render()
      }
    }
    detail.onclick = () => {
      card.expanded = !card.expanded
      render()
    }
    jump.onclick = () => {
      const e = card.latest
      if (!preview && e.chain) open(e.chain, e.ca)
    }
    el.onmouseenter = () => { card.hover = true }
    el.onmouseleave = () => {
      card.hover = false
      if (context && !busy(card)) layout()
    }
    el.addEventListener("focusin", () => { card.focus = true })
    el.addEventListener("focusout", event => {
      card.focus = el.contains(event.relatedTarget)
      if (context && !busy(card)) queueMicrotask(layout)
    })
    el.onkeydown = event => {
      if (event.key !== "Escape") return
      event.stopPropagation()
      event.preventDefault()
      if (!card.expanded) return close.click()
      detail.focus({ preventScroll: true })
      detail.click()
    }
    let dock
    function paint() {
      const profile = prefs.docking?.[context?.site]
      const next = profile?.mode === "follow"
      if (dock !== next) {
        dock = next
        telegram.hidden = !dock
        meta.hidden = dock
        quote.hidden = false
        time.hidden = dock
        summary.hidden = !dock
        if (dock) {
          line.append(source, badge, symbol, close)
          body.append(footer)
          footer.prepend(count, quote)
        } else {
          line.append(symbol, chain, badge, close)
          body.append(source)
          meta.append(count, quote)
          el.insertBefore(footer, aside)
        }
      }
      fallback.hidden = !dock || !!context.anchor
      const e = card.latest
      const short = e.ca.slice(0, dock ? 4 : 5) + "…" + e.ca.slice(-4)
      el.className = kinds[card.rank]
      const name = e.quote?.symbol
      const known = name && !name.includes("…") && name !== e.ca.slice(0,6)
      symbol.textContent = dock && !known ? "新提及" : name || short
      symbol.title = known ? name : e.ca
      const color = profile?.background === "panel" ? context.chain : profile?.background === "token" ? e.chain : null
      if (color) el.dataset.color = color
      else delete el.dataset.color
      initial.textContent = dock && !known ? "#" : Array.from(symbol.textContent)[0]
      const icon = dock && e.quote?.icon?.startsWith("https://cdn.dexscreener.com/") ? e.quote.icon : null
      if (image.getAttribute("src") !== icon) {
        image.hidden = true
        initial.hidden = false
        if (icon) {
          avatar.insertBefore(image, initial.nextSibling)
          image.src = icon
        } else {
          image.remove()
          image.removeAttribute("src")
        }
      }
      if (dock && chain.parentNode !== avatar) avatar.append(chain)
      if (chains[e.chain]) chain.dataset.chain = e.chain
      else delete chain.dataset.chain
      chain.textContent = chains[e.chain] || "链待确认"
      badge.textContent = (preview && !dock ? "演示 · " : "") + (dock && card.rank === 2 ? "共同提及" : labels[card.rank])
      source.textContent = dock ? e.actor : e.actor + " 在 " + e.group + " 提及"
      source.title = source.textContent
      const counts = e.counts
      const full = (counts.people ?? "未知") + " 人 · " + counts.groups + " 群 · " + counts.mentions + " 次"
      count.textContent = !dock ? full : counts.people == null ? counts.mentions + " 次" : counts.people + " 人"
      summary.textContent = [symbol.textContent, full, market(e.quote)].filter(Boolean).join(" · ")
      quote.textContent = dock ? cap(e) : market(e.quote)
      if (copy.title !== e.ca || copy.dataset.layout !== String(dock)) {
        copy.dataset.layout = String(dock)
        delete copy.dataset.copied
        copy.textContent = dock ? short : short + " ⧉"
        copy.title = e.ca
        status.textContent = ""
      }
      time.textContent = clock.format(e.sentAtMs)
      detail.textContent = dock ? card.expanded ? "收起" : "详情" : card.expanded ? "收起详情" : "查看详情"
      detail.setAttribute("aria-expanded", String(!!card.expanded))
      aside.hidden = !card.expanded
      address.textContent = e.ca
      jump.textContent = e.chain === "xlayer" ? "在工作台查看 X Layer ↗" : "在新标签打开 Debot ↗"
      jump.disabled = preview || !e.chain
      history.innerText = card.expanded ? card.events.map(item =>
        clock.format(item.sentAtMs) + "　" + item.actor + " · " + item.group).join("\n") : ""
      bar.hidden = !card.seconds
      bar.style.transform = "scaleX(" + (card.seconds ? card.left / (card.seconds * 1000) : 1) + ")"
    }
    observer.observe(el)
    function hide() {
      el.hidden = true
      if (!card.expanded) return
      card.expanded = false
      paint()
    }
    return { el, paint, bar, quote, hide }
  }

  function place() {
    const width = stack.clientWidth
    const height = stack.clientHeight
    const slot = cardLayout(width, height, prefs, context, expanded)
    const obstacles = context.anchor ? [...context.avoid, context.anchor] : context.avoid
    const visible = []
    const occupied = []
    fold.hidden = true

    function fits(r) {
      return r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= usableHeight(height, context.site) &&
        ![...obstacles, ...occupied].some(o => r.x < o.x + o.width && r.x + r.width > o.x &&
          r.y < o.y + o.height && r.y + r.height > o.y)
    }
    function position(el, rect) {
      el.style.left = rect.x + "px"
      el.style.top = rect.y + "px"
      el.style.width = rect.width + "px"
      el.hidden = false
      occupied.push(rect)
    }
    const order = state.cards.slice()
    if (expanded && !order.some(busy)) order.reverse()
    if (slot?.bottom === (prefs.newest === "top")) order.reverse()
    const gap = slot?.unit ? 6 : 10
    let edge = slot?.edge
    // Reserve interactive cards before placing any incoming messages.
    for (const card of order.toSorted((a, b) => Number(busy(b)) - Number(busy(a)))) {
      const view = views.get(card)
      const el = view.el
      const lock = busy(card) && !el.hidden && view.rect
      if (!slot || slot.pill) {
        view.hide()
        continue
      }
      const w = lock ? lock.width : slot.width
      el.style.width = w + "px"
      el.style.setProperty("--unit", (lock ? lock.unit : slot.unit) + "px")
      view.quote.hidden = !!slot.unit && (!slot.match || !view.quote.textContent)
      el.style.maxHeight = Math.min(height, slot.room) + "px"
      el.hidden = false
      const size = el.offsetHeight
      const rect = {
        x: lock ? lock.x : slot.x, width: w, height: size, unit: lock ? lock.unit : slot.unit,
        y: lock ? lock.y : edge - (slot.bottom ? size : 0),
      }
      if (lock && rect.y + size > height) rect.y = height - size
      if (!lock) {
        for (const other of occupied.toSorted((a, b) => slot.bottom ? b.y - a.y : a.y - b.y)) {
          if (rect.y < other.y + other.height + gap && rect.y + size + gap > other.y) {
            rect.y = slot.bottom ? other.y - size - gap : other.y + other.height + gap
          }
        }
      }
      if (!fits(rect)) {
        view.hide()
        continue
      }
      position(el, rect)
      view.rect = rect
      visible.push(card)
      if (!lock) edge = slot.bottom ? rect.y - gap : rect.y + size + gap
    }
    const extra = state.cards.length - visible.length + state.folded
    if (slot && (extra || expanded)) {
      fold.textContent = expanded ? "返回" : slot.pill ? "◎ " + extra + " 条讨论" : "另有 " + extra + " 条"
      for (const other of occupied) {
        edge = slot.bottom ? Math.min(edge, other.y - gap) : Math.max(edge, other.y + other.height + gap)
      }
      const rect = { x: slot.x, y: edge - (slot.bottom ? 32 : 0), width: 124, height: 32 }
      if (fits(rect)) position(fold, rect)
    }
    publish(visible)
  }

  function layout() {
    if (!prefs || destroyed) return
    if (!state.cards.length) return
    if (context) return place()
    const width = stack.clientWidth
    const height = stack.clientHeight
    stack.classList.toggle("narrow", width < 330)
    const small = width < 280
    const cards = state.cards
    const ordered = cards.toSorted((a, b) => Number(busy(b)) - Number(busy(a)) || b.rank - a.rank)
    if (!small && expanded && !ordered.some(busy)) ordered.reverse()
    const visible = []
    let remaining = height
    fold.hidden = true
    for (const card of ordered) {
      const el = views.get(card).el
      el.hidden = small && !expanded
      el.style.maxHeight = height + "px"
      el.style.overflowY = "auto"
      if (el.hidden) continue
      const size = el.offsetHeight
      if (remaining < size || (small && visible.length)) {
        el.hidden = true
        continue
      }
      remaining -= size + 10
      visible.push(card)
    }
    const extra = cards.length - visible.length + state.folded
    if (cards.length && (extra || small) && width && height) {
      fold.textContent = expanded ? "返回" : extra + " 条提醒" + (small ? "" : "已折叠")
      fold.hidden = false
      fold.disabled = false
      if (remaining < fold.offsetHeight && visible.length) {
        const el = views.get(visible.at(-1)).el
        const limit = el.offsetHeight + remaining - fold.offsetHeight
        if (limit >= 64) el.style.maxHeight = limit + "px"
        else fold.hidden = true
      }
    }
    publish(visible)
  }

  function publish(visible) {
    const rects = [...stack.children].filter(el => !el.hidden).map(el => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    })
    report(rects)
    if (prefs.sound && !preview && visible.some(c => c.ring)) audio = chime(audio)
    for (const card of state.cards) card.ring = false
  }

  function render() {
    if (destroyed) return
    for (const [card, view] of views) {
      if (state.cards.includes(card)) continue
      observer.unobserve(view.el)
      view.el.remove()
      views.delete(card)
    }
    if (!state.cards.length) {
      clearInterval(timer)
      fold.hidden = true
      expanded = false
      report([])
      return
    }
    stack.className = [prefs.size, inline ? "inline" : prefs.safe ? "safe" : ""].join(" ")
    stack.classList.toggle("placed", !!context)
    stack.classList.toggle("dock", prefs.docking?.[context?.site]?.mode === "follow")
    stack.style.alignItems = { l: "flex-start", c: "center", r: "flex-end" }[prefs.position[1]]
    stack.style.justifyContent = prefs.position[0] === "t" ? "flex-start" : "flex-end"
    state.cards.forEach((card, index) => {
      if (!views.has(card)) views.set(card, create(card))
      const view = views.get(card)
      if (!context) view.el.style.cssText = ""
      view.el.style.order = String(prefs.newest === "top" ? index : -index)
      view.paint()
    })
    layout()
    clearInterval(timer)
    if (views.size) timer = setInterval(tick, 100)
  }

  function tick() {
    const now = performance.now()
    const elapsed = now - last
    last = now
    let changed = false
    for (const [card, view] of views) {
      const dock = stack.classList.contains("dock")
      const info = dock ? cap(card.latest) : market(card.latest.quote)
      if (info !== view.quote.textContent) {
        view.quote.textContent = info
        changed = true
      }
      if (!card.seconds || busy(card)) continue
      card.left -= elapsed
      if (card.left <= 0) {
        state.dismiss(card)
        changed = true
        continue
      }
      view.bar.style.transform = "scaleX(" + card.left / (card.seconds * 1000) + ")"
    }
    if (changed) render()
  }

  fold.onclick = () => {
    if (stack.clientWidth >= 280 && state.folded && (!context || state.cards.every(card => !views.get(card).el.hidden))) {
      state.clearFolded()
      layout()
      return
    }
    expanded = !expanded
    layout()
  }
  const observer = new ResizeObserver(layout)
  observer.observe(stack)
  window.addEventListener("resize", layout)
  return {
    visibleEvents() {
      return state.cards.filter(card => views.get(card)?.el.hidden === false).flatMap(card => card.events)
    },
    update(batch) {
      if (destroyed) return
      if (batch.reset || !batch.prefs?.enabled) {
        state.update({ ...batch, reset: true })
        render()
        return
      }
      if (views.size) tick()
      last = performance.now()
      preview = inline || batch.preview === true || batch.session === "local-preview"
      const same = JSON.stringify(prefs) === JSON.stringify(batch.prefs) &&
        JSON.stringify(context) === JSON.stringify(batch.context)
      if (context?.site !== batch.context?.site || prefs?.docking?.[context?.site]?.mode !== batch.prefs.docking?.[batch.context?.site]?.mode) {
        expanded = false
        fold.style.cssText = "order:10"
        for (const view of views.values()) view.rect = null
      }
      const scheme = batch.context?.scheme
      if (context?.scheme !== scheme) host.style.colorScheme = scheme === "dark" || scheme === "light" ? scheme : ""
      context = batch.context
      prefs = batch.prefs
      state.update(batch)
      if (!batch.reset && same && !batch.events.length && !batch.quotes?.length && views.size === state.cards.length) return
      render()
    },
    destroy() {
      destroyed = true
      clearInterval(timer)
      observer.disconnect()
      window.removeEventListener("resize", layout)
      audio?.close()
      host.remove()
      root.style.pointerEvents = original
      report([])
    },
  }
}
