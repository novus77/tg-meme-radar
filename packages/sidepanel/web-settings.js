import { mountCards } from "./web-cards.js"

const defaults = {
  enabled: false,
  sites: ["debot"],
  types: ["normal", "person", "joint"],
  size: "standard",
  position: "tr",
  safe: true,
  newest: "top",
  max: 3,
  seconds: 8,
  merge: true,
  sound: false,
}

const profile = { mode: "follow", side: "left", width: "compact", gap: 8, background: "panel" }
const docking = [
  ["mode", "显示方式", ["follow", "fixed"], ["跟随平台消息", "固定位置"]],
  ["background", "弹窗背景", ["panel", "token", "native"], ["跟随当前链", "跟随代币链", "平台原色"]],
  ["side", "吸附方向", ["left", "right", "auto"], ["左侧", "右侧", "自动"]],
  ["width", "吸附大小", ["compact", "match"], ["紧凑 268", "与平台同宽"]],
  ["gap", "间距", [4, 8, 12], ["4 px", "8 px", "12 px"]],
]

const groups = [
  ["sites", "启用网站", ["debot", "gmgn", "dex", "desk"], ["Debot", "GMGN", "DEX Screener", "工作台"]],
  ["types", "弹窗类型", defaults.types, ["普通讨论", "重点关注", "多人共提"]],
  ["size", "弹窗大小", ["compact", "standard", "large"], ["紧凑 298", "标准 356", "大号 420"]],
  ["position", "弹窗位置", ["tl", "tc", "tr", "bl", "bc", "br"], ["左上", "中上", "右上", "左下", "中下", "右下"]],
  ["newest", "新消息位置", ["top", "bottom"], ["最新在上", "最新在下"]],
  ["max", "最多同时显示", [1, 2, 3, 4], ["1 张", "2 张", "3 张", "4 张"]],
  ["seconds", "停留时间", [5, 8, 15, 0], ["5 秒", "8 秒", "15 秒", "手动关闭"]],
]

const css = `
:host {display:block;container-type:inline-size;min-width:0;max-width:100%; color:CanvasText; font:13px/1.5 system-ui,sans-serif; --tint:color-mix(in srgb,CanvasText 7%,transparent); --accent:light-dark(#0865ca,#74b7ff)}
* {box-sizing:border-box}
fieldset {border:0;margin:0;padding:0;min-width:0}
legend,strong {font-weight:600;padding:0}
section,fieldset fieldset {margin-bottom:12px}
.row,label {display:flex;align-items:center;gap:6px}
.row {flex-wrap:wrap;margin-top:6px}
label {padding:5px 0;cursor:pointer}
input {margin:0;accent-color:var(--accent);width:16px;height:16px}
p {margin:0 0 6px;opacity:.8;font-size:12px}
.grid {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin-top:5px}
.mode,.platform,.sites,.newest,.width {grid-template-columns:repeat(2,minmax(0,1fr))}
.max,.seconds {grid-template-columns:repeat(4,minmax(0,1fr))}
button,.grid label {font:inherit;font-size:12px;color:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;background:var(--tint);padding:7px 2px;justify-content:center;text-align:center}
.grid label:has(:checked) {color:var(--accent);border-color:currentColor;background:color-mix(in srgb,currentColor 9%,transparent)}
.grid input[type=radio] {position:absolute;opacity:0;width:1px;height:1px}
.grid label:focus-within {outline:2px solid var(--accent)}
.row button {flex:auto;padding:7px 5px}
button:hover {border-color:currentColor}
button:disabled {opacity:.5;cursor:default}
#save {background:#0764ce;color:white}
select {font:inherit;color:inherit;background:Canvas;border:1px solid var(--tint);border-radius:6px;padding:4px}
#native {position:absolute;display:grid;place-content:center;background:Canvas;border:1px solid var(--tint);border-radius:10px;font-size:16px}
#native[hidden] {display:none}
#viewport {overflow:hidden;contain:layout paint;background:var(--tint);border-radius:10px}
#stage {width:640px;height:440px;position:relative;contain:strict}
[data-preview] {position:absolute;inset:0}
[data-preview].safe {right:160px}
.safe::after {content:"预留操作区";position:absolute;left:100%;width:160px;height:100%;background:var(--tint);display:grid;place-items:center;font-size:18px}
#docking{border-block:1px solid var(--tint);padding-block:12px}
#restore{padding:5px 10px}
#simulation:not([hidden]){margin:12px 0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}
#simulation .row{margin:0}
#sample{min-width:0}
#sample strong{display:block;margin-bottom:6px}
@container (min-width:720px) {
  #split{display:grid;grid-template-columns:minmax(300px,39%) minmax(0,1fr);gap:26px;align-items:start}
  #sample{position:sticky;top:80px;border-left:1px solid var(--tint);padding-left:22px}
  #settings-list{max-height:calc(90dvh - 132px);padding-right:12px;overflow-y:auto;overscroll-behavior:contain}
  #sample section{margin-bottom:18px}
}
#status, [role=alert] {color:var(--accent);margin-top:8px;overflow-wrap:anywhere}
`

export function previewBatch(prefs, start, action, latest = 1, context) {
  const events = Array.from({ length: action === "context" ? 0 : action === "burst" ? 5 : 1 }, (_, index) => {
    const id = start + index + 1
    const token = action === "again" ? latest : id
    const chain = ["ethereum", "bsc", "solana", "bsc", "solana", "ethereum"][(token - 1) % 6]
    const now = Date.now()
    return {
      eventId: "demo-" + id, revision: 1, operation: "upsert",
      receivedAtMs: now, sentAtMs: now, chain,
      ca: chain === "solana" ? "1".repeat(31) + "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[token % 32] : "0x" + token.toString(16).padStart(40, "0"),
      eligible: [prefs.types[(id - 1) % prefs.types.length]],
      actor: "演示成员 " + id, group: "示例讨论群",
      counts: { people: 3, groups: 2, mentions: id + 3 },
      quote: { symbol: "DEMO" + token, cap: 126000, change: 4.2, observedAtMs: now },
    }
  })
  return {
    ...(context && { context }),
    session: "local-preview", cursor: start + events.length, hasMore: false, reset: false,
    version: 1, prefs: { ...prefs, enabled: true }, events,
  }
}

export function mountSettings(root, api) {
  const host = document.createElement("div")
  root.replaceChildren(host)
  const view = host.attachShadow({ mode: "open" })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  view.adoptedStyleSheets = [sheet]
  const toggle = (name, title) => `<label><input type="checkbox" id="${name}" name="${name}">${title}</label>`
  // Only static UI strings are interpolated. Service responses never enter markup.
  const options = ([key, title, values, labels]) => `
    <fieldset><legend>${title}</legend><div class="grid ${key}">
      ${values.map((value, index) => `<label><input type="${Array.isArray(defaults[key]) ? "checkbox" : "radio"}"
        name="${key}" value="${value}">${labels[index]}</label>`).join("")}
    </div><div role="alert" hidden></div></fieldset>`
  view.innerHTML = `
    <fieldset id="fields"><div id="split"><div id="settings-list">
      <section>
        <p>开启后，群名和成员名会显示在所选网页上，分享屏幕时也可能被看到。</p>
        ${toggle("enabled", "启用网页弹窗")}
      </section>
      ${groups.slice(0, 2).map(options).join("")}
      <section id="docking" hidden>
        ${options(["platform", "设置与预览平台", ["gmgn", "debot"], ["GMGN", "Debot"]])}
        <p>切换平台不会启用网站。工作台和 DEX Screener 始终使用固定位置。</p>
        ${docking.slice(0, 2).map(options).join("")}
        <div id="follow">${docking.slice(2).map(options).join("")}</div>
        <button id="restore">恢复本平台默认</button>
      </section>
      <p id="fallback" hidden>下方大小用于固定模式。未识别平台通知时，吸附卡片使用下方备用位置。</p>
      ${groups.slice(2).map(options).join("")}
      ${toggle("safe", "避开右侧操作区")}
      ${toggle("merge", "合并 30 秒内的同币讨论")}
      ${toggle("sound", "提示音")}
      </div><div id="sample"><section>
        <strong>本地预览 · 演示数据</strong>
        <p>切换模拟链查看背景变化。卡片链标始终跟随代币，预览不会打开交易页面。</p>
        <div id="simulation" hidden>
          <label>模拟当前链<select id="chain">
            <option value="bsc">BSC</option><option value="solana">Solana</option>
            <option value="ethereum">Ethereum</option><option value="">未知</option>
          </select></label>
          <div class="row">${toggle("missing", "原生消息消失")}${toggle("narrow", "窄屏")}</div>
        </div>
        <div id="viewport"><div id="stage"></div></div>
        <div class="row"><button id="show">重新预览一条</button><button id="again">同币提及 +1</button><button id="burst">模拟连发</button></div>
      </section>
      <div id="status" role="status"></div>
      <div class="row"><button id="reset">恢复默认</button><button id="reload">重新载入</button><button id="cancel">取消</button><button id="save">保存偏好</button></div></div></div>
    </fieldset>`
  const get = (id) => view.getElementById(id)
  const stage = get("stage")
  function scale() {
    stage.style.zoom = String(get("viewport").clientWidth / stage.offsetWidth || 1)
  }
  const observer = new ResizeObserver(scale)
  observer.observe(get("viewport"))
  let platform = "gmgn"
  let saved
  let draft = defaults
  let cards
  let latest = 1
  let cursor = 0
  let disposed = false
  let conflict = false

  function preview(action = "show") {
    const supported = saved?.dockingV1 === true
    const narrow = get("narrow").checked
    const width = !supported ? 640 : narrow ? 480 : 1080
    const anchor = { x: Math.floor((width - 329) / 2), y: 32, width: 329, height: 70 }
    if (action === "show") {
      stage.style.width = width + "px"
      scale()
      cards?.destroy()
      const container = document.createElement("div")
      container.dataset.preview = ""
      container.classList.toggle("safe", !supported && draft.safe)
      stage.replaceChildren(container)
      if (supported) {
        const native = document.createElement("div")
        native.id = "native"
        native.textContent = (platform === "gmgn" ? "GMGN" : "Debot") + " · 模拟平台消息"
        Object.assign(native.style, {
          left: anchor.x + "px", top: anchor.y + "px", width: anchor.width + "px", height: anchor.height + "px",
        })
        stage.prepend(native)
      }
      cards = mountCards(container, () => {})
      cursor = 0
    }
    // A disappearing notification leaves its last measured bounds in place.
    if (supported) get("native").hidden = get("missing").checked
    const context = supported ? { site: platform, chain: get("chain").value || null, anchor, avoid: [], bottom: false } : undefined
    const batch = previewBatch(draft, cursor, action, latest, context)
    cursor = batch.cursor
    if (batch.events.length && action !== "again") latest = cursor
    cards.update(batch)
  }

  function display(prefs, message) {
    const supported = saved?.dockingV1 === true
    draft = { ...prefs }
    if (!supported) delete draft.docking
    if (supported && !draft.docking) draft.docking = { gmgn: profile, debot: profile }
    for (const id of ["docking", "simulation", "fallback"]) get(id).hidden = !supported
    get("follow").hidden = draft.docking?.[platform].mode === "fixed"
    const values = { ...draft, ...draft.docking?.[platform], platform }
    for (const alert of view.querySelectorAll("[role=alert]")) alert.hidden = true
    for (const input of view.querySelectorAll("input")) {
      if (!(input.name in values)) continue
      const value = values[input.name]
      input.checked = Array.isArray(value) ? value.includes(input.value)
        : input.type === "radio" ? String(value) === input.value : value
    }
    get("save").disabled = !saved || conflict
    get("status").textContent = conflict ? "设置已在其他窗口更改，请重新载入后再编辑。"
      : !saved ? "服务未连接或暂不支持网页弹窗，仅可本地预览。" : message
    preview()
  }

  function changeProfile(value) {
    display({ ...draft, docking: { ...draft.docking, [platform]: value } }, "尚未保存")
  }
  get("restore").onclick = () => changeProfile(profile)
  get("fields").onchange = (event) => {
    const input = event.target
    if (input === get("chain") || input === get("missing")) return preview("context")
    if (input === get("narrow")) return preview()
    if (!(input instanceof HTMLInputElement)) return
    const key = input.name
    if (key === "platform") {
      platform = input.value
      return display(draft, get("status").textContent)
    }
    if (key in profile) {
      return changeProfile({ ...draft.docking[platform], [key]: key === "gap" ? Number(input.value) : input.value })
    }
    if (!(key in defaults)) return
    const value = Array.isArray(defaults[key])
      ? [...view.querySelectorAll(`input[name="${key}"]:checked`)].map((item) => item.value)
      : input.type === "checkbox" ? input.checked
      : typeof defaults[key] === "number" ? Number(input.value) : input.value
    if (Array.isArray(value) && !value.length) {
      input.checked = true
      const alert = input.closest("fieldset").querySelector("[role=alert]")
      alert.hidden = false
      alert.textContent = "至少保留一个" + (key === "types" ? "弹窗类型" : "网站") + "，如需停用请关闭总开关。"
      return
    }
    display({ ...draft, [key]: value }, "尚未保存")
  }

  async function sync(save) {
    get("fields").disabled = true
    get("status").textContent = save ? "正在保存…" : "正在载入…"
    const result = await Promise.resolve().then(() => save
      ? api.save({ version: saved.version, prefs: draft })
      : api.load()).catch((error) => ({ error }))
    if (disposed) return
    get("fields").disabled = false
    if (result?.prefs && Number.isInteger(result.version)) {
      saved = result
      conflict = false
      display(saved.prefs, save ? "已保存" : "已载入，修改后保存生效。")
      return
    }
    if (!save) {
      saved = null
      conflict = false
      display(draft)
      return
    }
    conflict = /409|conflict|版本|冲突|已更改|已更新/i.test(String(result?.error))
    display(draft, "未能保存，草稿已保留。请检查服务或重新载入最新版本。")
  }
  get("reload").onclick = () => sync(false)
  get("save").onclick = () => sync(true)
  get("reset").onclick = () => display(saved?.dockingV1 === true ? { ...defaults, max: 2 } : defaults, "已恢复默认，保存后生效。")
  get("cancel").onclick = () => display(saved?.prefs ?? defaults, "已取消修改")
  for (const action of ["show", "again", "burst"]) get(action).onclick = () => preview(action)
  display(defaults)
  void sync(false)
  return {
    destroy() {
      disposed = true
      observer.disconnect()
      cards?.destroy()
      host.remove()
    },
  }
}
