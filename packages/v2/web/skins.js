export const skinNames = {
  auto: "跟随官网",
  cat: "雷达猫",
  blue: "科技蓝",
  scope: "暗色雷达",
  light: "经典浅色",
  dark: "经典深色",
}

export function siteSkin(url) {
  const page = /^\/site\/(cat|blue|scope)\.html$/.exec(url.pathname)
  if (page) return page[1]
  if (url.pathname !== "/" && url.pathname !== "/admin") return
  const skin = url.searchParams.get("skin")
  if (["cat", "blue", "scope"].includes(skin)) return skin
}

export function entrySkin() {
  // The entry is a display hint for this tab. A URL never writes account preferences.
  const url = new URL(location.href)
  const current = siteSkin(url)
  // A Telegram sign-in returns to a clean route without the original query string.
  try {
    const pending = sessionStorage.getItem("radar.login.skin")
    sessionStorage.removeItem("radar.login.skin")
    if (!current && ["blue", "scope"].includes(pending)) {
      url.searchParams.set("skin", pending)
      history.replaceState(history.state, "", url)
      return pending
    }
  } catch { /* Optional browser storage. */ }
  return current || "cat"
}

export function rememberLoginSkin(entry) {
  try { sessionStorage.setItem("radar.login.skin", entry) } catch { /* Optional browser storage. */ }
}

export function applySkin(preference, entry, target = document.body) {
  const skin = preference !== "auto" && Object.hasOwn(skinNames, preference) ? preference : entry
  document.documentElement.dataset.skin = skin
  const dark = skin === "scope" || skin === "dark"
  target.classList.toggle("dark", dark)
  return dark
}

export function skinPicker(preference, entry) {
  const active = preference !== "auto" && Object.hasOwn(skinNames, preference) ? preference : entry
  const options = Object.entries(skinNames).map(([id, label]) =>
    `<button type="button" data-skin-choice="${id}" aria-pressed="${preference === id}">
      <i class="swatch swatch-${id}"></i>${label}${id === "auto" ? " · " + skinNames[entry] : ""}
    </button>`).join("")
  return `<details class="skin-picker">
    <summary aria-label="选择皮肤，当前${skinNames[active]}" title="选择皮肤">
      <i class="swatch swatch-${active}"></i><b>${skinNames[active]}</b>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
    </summary>
    <div class="skin-list" role="group" aria-label="界面皮肤">${options}</div>
  </details>`
}

export function listenForSkin(select) {
  document.addEventListener("click", event => {
    const picker = document.querySelector(".skin-picker[open]")
    if (!picker) return
    const choice = event.target.closest("[data-skin-choice]")
    if (!picker.contains(event.target)) picker.open = false
    if (!choice || !picker.contains(choice)) return
    picker.open = false
    picker.querySelector("summary").focus()
    select(choice.dataset.skinChoice)
  })
  document.addEventListener("keydown", event => {
    const picker = document.querySelector(".skin-picker[open]")
    if (!picker || event.key !== "Escape") return
    picker.open = false
    picker.querySelector("summary").focus()
  })
}
