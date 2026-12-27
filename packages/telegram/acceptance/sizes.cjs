module.exports = async ({ p, url, assert, act, ac, nav, shot, find, click, select, shown, esc }) => {
  const issues = []
  const verify = async (id) => {
    const status = await p.evaluate(() => {
      const bad = [
        ...document.querySelectorAll(
          ".seg,.tools,.pref,.metric,.select,.fields,.streamMode,.card,.utilities,.settingTabs,.ruleLine,#choices,.event,.row.clickable,.checkLine,.hTitle,header,nav,.tokenTitle",
        ),
      ]
        .filter((node) => {
          if (!node.offsetWidth || node.closest(".wideTable")) return false
          const box = node.getBoundingClientRect()
          return (
            box.x < -1 ||
            box.right > innerWidth + 1 ||
            (node.scrollWidth > node.clientWidth + 3 && getComputedStyle(node).overflowX === "visible")
          )
        })
        .map((el) => [el.className || el.tagName, el.clientWidth, el.scrollWidth])
      return { size: document.documentElement.scrollWidth - innerWidth, bad: bad.slice(0, 3) }
    })
    if (status.bad.length || status.size > 1) issues.push([id, status])
  }
  for (const width of [1560, 1280, 1020, 940, 820, 390, 360]) {
    await p.setViewportSize({ width, height: width < 500 ? 844 : 955 })
    for (const theme of ["light", "dark"]) {
      await act("appearance", theme)
      const screen = async (name) => {
        if ([1560, 1020, 390].includes(width)) await shot(name + "-" + theme + width)
        await verify(name + "-" + theme + width)
      }
      for (const route of ["home", "stream", "groups", "focus", "settings"]) {
        await nav(route)
        await screen(route)
        if (route === "stream") {
          await click("[data-select=streamChain]")
          await screen("menu")
          await esc()
          await click(".event.clickable .tail")
          await screen("details")
          await esc()
        }
        if (route === "settings") {
          await act("settings", 1)
          await shown("[data-select=ruleNum]")
          await click("[data-select=ruleNum]")
          await screen("rule")
          await esc()
          await act("settings", 2)
          await shown("[data-select=prefChain]")
          await screen("prefs")
        }
      }
    }
  }
  console.log(
    "findings",
    issues.length,
    JSON.stringify(issues.filter(([id]) => id.includes("light"))).slice(0, 1200),
  )
  assert(!issues.length)
}
