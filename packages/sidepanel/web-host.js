;(() => {
  if (window !== top) return
  let port
  let host
  let frame
  let timer
  let measurement
  function remove() {
    clearInterval(measurement)
    host?.remove()
    host = frame = undefined
  }
  function mount(key) {
    remove()
    host = document.createElement("div")
    host.style.cssText =
      "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important"
    frame = document.createElement("iframe")
    frame.title = "Meme 雷达网页提醒"
    frame.tabIndex = -1
    frame.allow = "clipboard-write"
    frame.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;border:none;pointer-events:none;clip-path:inset(100%)"
    frame.src = chrome.runtime.getURL("web-frame.html")
    // Only the child receives this one-use key. Never publish it in a URL or attribute.
    const child = frame
    child.addEventListener(
      "load",
      () => {
        if (child === frame) child.contentWindow.postMessage({ type: "toast-bind", key }, new URL(child.src).origin)
      },
      { once: true },
    )
    host.attachShadow({ mode: "closed" }).append(frame)
    ;(document.fullscreenElement || document.documentElement).append(host)
    if (location.origin === "https://gmgn.ai" || location.origin === "https://debot.ai")
      measurement = observe(port)
  }
  // Explicit containers can also be positioned away from the top centre.
  const notifications = [
    "[data-native-toast]",
    "[data-sonner-toaster] [data-sonner-toast]:not([data-visible=false]):not([data-removed=true])",
    ".ant-notification .ant-notification-notice",
    ".Toastify__toast-container .Toastify__toast",
  ].join(",")
  const controls = [
    "[data-trade-panel]",
    "[data-trade-confirm]",
    '[data-testid="trade-panel"]',
    '[data-testid="trade-confirm"]',
    'dialog[open]',
    '[role="dialog"][aria-modal="true"]',
  ].join(",")

  function panelChain() {
    const pattern = location.hostname === "debot.ai"
      ? /^\/token\/([^/]+)\//
      : /^\/([^/]+)\/token\//
    const path = location.pathname.match(pattern)?.[1]
    const params = new URLSearchParams(location.search).getAll("chain")
    const values = path ? [path, ...params] : params
    const chains = values.map((value) => {
      switch (value.toLowerCase()) {
        case "bsc": return "bsc"
        case "eth":
        case "ethereum": return "ethereum"
        case "sol":
        case "solana": return "solana"
        default: return null
      }
    })
    return chains.length && chains.every((chain) => chain === chains[0]) ? chains[0] : null
  }

  // The embedded extension frame otherwise inherits the browser's appearance.
  function panelScheme() {
    if (!["gmgn.ai", "debot.ai"].includes(location.hostname)) return null
    const root = document.documentElement
    for (const node of [root, document.body]) {
      for (const scheme of ["dark", "light"]) {
        if (node?.dataset.theme === scheme || node?.classList.contains(scheme)) return scheme
      }
    }
    for (const node of [document.body, root]) {
      if (!node) continue
      const style = getComputedStyle(node)
      if (["dark", "light"].includes(style.colorScheme)) return style.colorScheme
      const rgb = style.backgroundColor.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
      if (rgb) return 0.2126 * rgb[1] + 0.7152 * rgb[2] + 0.0722 * rgb[3] < 128 ? "dark" : "light"
    }
    return null
  }

  function visible(node) {
    if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return
    const rect = node.getBoundingClientRect()
    const x = Math.max(0, rect.left)
    const y = Math.max(0, rect.top)
    const width = Math.min(innerWidth, rect.right) - x
    const height = Math.min(innerHeight, rect.bottom) - y
    if (width > 0 && height > 0) return { x, y, width, height }
  }

  // Probe the two sites' floating trade stacks without reading text, URLs
  // or account data. Exclude normal feed rows and generic status messages.
  function tradeStack(root) {
    const gmgn = location.hostname === "gmgn.ai"
    const middle = innerWidth / 2
    const nodes = new Set()
    for (const y of gmgn ? [45, 120, 200] : [65, 145, 225]) {
      for (const hit of document.elementsFromPoint(middle, y)) {
        if (hit === host || !root.contains(hit)) continue
        let card
        for (let node = hit; node && node !== document.body; node = node.parentElement) {
          const box = node.getBoundingClientRect()
          if (box.width >= 310 && box.width <= 410 && box.height >= 58 && box.height <= 96 &&
              Math.abs(box.left + box.width / 2 - middle) <= 8) card = node
          if (getComputedStyle(node).position !== "fixed") continue
          if (card && !card.closest(controls) && card.querySelector("img,picture,canvas") &&
              card.querySelector("button,[role=button],svg")) nodes.add(card)
          break
        }
      }
    }
    return nodes
  }

  function observe(current) {
    let layout
    let previous
    let candidate
    let anchor = null
    let bottom = false
    // Sample only while mounted. This also catches transform animations and
    // SPA navigation without observing every mutation in a live trade feed.
    function measure() {
      const root = document.fullscreenElement || document
      const avoid = Array.from(root.querySelectorAll(controls), visible).filter(Boolean)
      const chain = panelChain()
      const key = JSON.stringify([
        location.pathname, chain, innerWidth, innerHeight, devicePixelRatio, visualViewport?.scale, avoid,
      ])
      if (layout !== key) {
        layout = key
        candidate = undefined
        anchor = null
        bottom = false
      }
      const nodes = tradeStack(root)
      root.querySelectorAll(notifications).forEach(node => nodes.add(node))
      const cards = Array.from(nodes).flatMap((node) => {
        const rect = visible(node)
        if (!rect) return []
        const lower = node.closest(
          '[data-placement^="bottom"],[data-y-position="bottom"],.ant-notification-bottom,.ant-notification-bottomLeft,.ant-notification-bottomRight,[class*="Toastify__toast-container--bottom"]',
        )
        const upper = node.closest('[data-placement^="top"],[data-y-position="top"]')
        return [{ rect, bottom: !!lower || (!upper && rect.y + rect.height / 2 > innerHeight / 2) }]
      })
      avoid.push(...cards.map((card) => card.rect))
      const first = cards.sort((a, b) => {
        if (a.bottom !== b.bottom) return a.bottom ? 1 : -1
        if (a.bottom) return b.rect.y + b.rect.height - a.rect.y - a.rect.height
        return a.rect.y - b.rect.y
      })[0]
      // Reserve every visible rectangle immediately, but only remember a
      // stable card, never an intermediate frame of its entrance or exit.
      const next = JSON.stringify(first)
      if (!first) {
        anchor = null
        bottom = false
      } else if (candidate === next) {
        anchor = first.rect
        bottom = first.bottom
      }
      candidate = next
      const context = { chain, anchor, avoid, bottom }
      const scheme = panelScheme()
      if (scheme) context.scheme = scheme
      const encoded = JSON.stringify(context)
      if (encoded === previous) return
      previous = encoded
      current.postMessage({ type: "context", context })
    }
    measure()
    return setInterval(measure, 150)
  }

  function message(msg) {
    if (msg.type === "probe") return tick()
    if (msg.type === "remove") return remove()
    if (msg.type === "mount") return mount(msg.key)
    if (!frame || msg.type !== "bounds") return
    const path = msg.rects
      .filter((r) => r.every(Number.isFinite) && r[2] > 0 && r[3] > 0)
      .map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}Z`)
      .join("")
    frame.style.clipPath = path ? `path("${path}")` : "inset(100%)"
    frame.style.pointerEvents = path ? "auto" : "none"
    const child = frame
    if (path) requestAnimationFrame(() => {
      if (child === frame && host.isConnected && !document.hidden && child.checkVisibility({checkOpacity:true}))
        port.postMessage({ type: "applied", keyId: msg.keyId, sequence: msg.sequence })
    })
  }
  function stop() {
    clearTimeout(timer)
    port?.disconnect()
    port = undefined
    remove()
  }
  function tick() {
    clearTimeout(timer)
    if (!chrome.runtime?.id) return stop()
    if (!port) {
      const current = chrome.runtime.connect({ name: "toast-host" })
      port = current
      current.onMessage.addListener(message)
      current.onDisconnect.addListener(() => {
        if (current !== port) return
        stop()
        if (chrome.runtime?.id) timer = setTimeout(tick, 1000)
      })
    }
    port.postMessage({ visible: !document.hidden, type: host && !host.isConnected ? "lost" : "tick" })
    timer = setTimeout(tick, 1000)
  }
  window.addEventListener("focus", tick)
  window.addEventListener("pagehide", stop)
  window.addEventListener("pageshow", tick)
  document.addEventListener("visibilitychange", tick)
  document.addEventListener("fullscreenchange", () => {
    stop()
    tick()
  })
  tick()
})()
