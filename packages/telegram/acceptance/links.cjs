module.exports = async ({ p, url, assert, act, ac, nav, find, click, select, shown, esc }) => {
  const ca = "0x" + "c".padStart(40, "0")
  const open = async (dest) => {
    await p.goto(url + dest)
    await shown("#view:not([aria-busy])")
  }
  const post = async (data) => {
    const r = await p.request.post(url + "/desk/action", { headers: { Origin: url }, data })
    assert(r.ok(), String(r.status()))
  }
  const toggle = (enabled) => post({ type: "toggle", bot: 10001, id: -1, enabled })
  for (const [i, t] of ["people", "activity", "joint", "alerts"].entries()) {
    await open("/focus?tab=" + t)
    await shown(ac("focusTab", i) + ".on")
  }
  await open("/focus?tab=find&q=PANDU")
  await shown("#candidateSearch")
  assert.equal(await find("#candidateSearch").inputValue(), "PANDU")
  await esc()
  console.log("PASS old focus URLs and search")
  const panel = await (await p.request.get(url + "/radar/snapshot?chain=ethereum&window=60")).json()
  assert.equal(panel.chain, "ethereum")
  assert(panel.boards.hot.length)
  assert(panel.boards.hot.every((k) => k.startsWith("ethereum:")))
  const d = await (await p.request.get(url + "/desk/snapshot?window=60")).json()
  assert.equal(d.groups.find((g) => g.id === -6).today, undefined)
  const origins = new Set(d.events.filter((e) => e.ca === ca).map((e) => e.groupId))
  assert(origins.size > 1)
  await open("/focus?token=" + ca + "&group=-1")
  await shown(".tokenTitle")
  await act("origins", ca)
  const received = p.waitForResponse((r) => r.url().includes("/focus/token?"))
  await act("tokenHistory", ca)
  const history = await received
  assert.deepEqual(new URL(history.url()).searchParams.getAll("group"), ["-1"])
  assert((await history.json()).events.every((e) => e.groupId === -1))
  await shown("#pop [data-a=origins]")
  await esc()
  await esc()
  await open("/focus?token=" + ca + "&group=-6")
  await shown(".tokenTitle")
  await act("origins", ca)
  assert.equal(await p.locator("#pop [data-a=tokenHistory]").count(), 0)
  await esc()
  console.log("PASS scoped detail, history, disabled groups and legacy ETH snapshot")
  await open("/focus?token=" + ca + "&group=-1")
  await shown(".tokenTitle")
  try {
    const slow = url + "/desk/snapshot?window=5&group=-1&group=-6"
    const stale = p.request.get(slow)
    // The fixture holds each 5-minute result for 450 ms after taking its snapshot.
    await new Promise((resolve) => setTimeout(resolve, 100))
    const change = toggle(false)
    await new Promise((resolve) => setTimeout(resolve, 70))
    const during = await (await p.request.get(url + "/desk/snapshot?window=60")).json()
    assert.deepEqual(Object.keys(during.focus.groups).sort(), during.board.groupIds.map(String).sort())
    assert(!during.board.groupIds.includes(-1))
    await change
    assert.equal((await stale).status(), 503)
    const fresh = await (await p.request.get(url + "/desk/snapshot?window=15&group=-1&group=-6")).json()
    assert.deepEqual(fresh.board.groupIds, [])
    assert.equal(fresh.events.length, 0)
    await p.locator("#sheet").getByText("当前范围内暂无该代币的信号。").waitFor({ timeout: 5400 })
  } finally {
    await toggle(true)
  }
  await esc()
  await nav("groups")
  await act("editGroup", -1)
  await p.fill("#alias", "保留未提交的编辑")
  await p.waitForResponse((r) => r.url().includes("/desk/snapshot?"))
  assert.equal(await find("#alias").inputValue(), "保留未提交的编辑")
  try {
    await post({ type: "disconnect", bot: 10001 })
    await p.locator("#sheet").waitFor({ state: "hidden", timeout: 5000 })
    assert.equal(await p.locator("#alias").count(), 0)
    await nav("settings")
    await shown("#botToken")
  } finally {
    await post({ type: "connect", token: "999999:" + "z".repeat(25) })
  }
  console.log(
    "PASS delayed stats, consistent scope, live detail update, editing continuity and disconnect reset",
  )
}
