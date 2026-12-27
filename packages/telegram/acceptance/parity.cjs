// Run against isolated desk-fixture.ts instances only, never an installed receiver.
const assert = require("node:assert/strict")
async function verify(port, enabled) {
  const read = async (path, status = 200) => {
    const r = await fetch("http://127.0.0.1:" + port + path)
    assert.equal(r.status, status, path)
    return r.json()
  }
  const snapshot = await read("/desk/snapshot")
  assert.equal(snapshot.account.username, "local_fixture_bot")
  assert(!("detail" in snapshot))
  const status = await read("/sidepanel/status")
  assert.deepEqual(status.capabilities, { panelV2: true, tokenDetail: enabled })
  const old = await read("/sidepanel/snapshot?view=boards&chain=all&window=15")
  assert(!old.boards.hot.some((t) => t.chain === "ethereum"))
  const board = await read("/sidepanel/snapshot?view=boards&chain=all&window=15&panel=2")
  assert(board.boards.hot.some((t) => t.chain === "ethereum"))
  assert(!("detail" in board))
  const times = []
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 13]) {
    const chain = ["solana", "bsc", "ethereum"][i % 3]
    const ca =
      i % 3 === 0
        ? String.fromCharCode(65 + i).repeat(i >= 9 ? 42 : 43) + "B"
        : "0x" + (10 + i).toString(16).padStart(40, "0")
    const desk = "/desk/snapshot?window=15&chain=all&detailChain=" + chain + "&detailCa=" + ca
    const side = "/sidepanel/snapshot?view=token&window=15&chain=" + chain + "&ca=" + ca + "&panel=2&detail=1"
    const a = await read(desk)
    const b = await read(side)
    assert.deepEqual(a.detail, b.detail)
    if (enabled && i !== 13) {
      assert.equal(a.detail?.ca, ca)
      assert.equal(b.detail?.chain, chain)
      assert.deepEqual(Object.keys(a.detail.trades), ["m5", "h1"])
    } else assert.equal(a.detail, enabled ? null : undefined)
    if (i === 1) {
      await read(desk + "&detailCa=" + ca, 400)
      await read(side + "&panel=2", 400)
      const other = await read(side.replace("bsc", "ethereum"))
      assert(!other.token.quote && !other.detail)
      const legacy = await read(side.split("&panel=")[0])
      assert(!("detail" in legacy))
      for (let j = 0; j < 30; j++) {
        const begin = performance.now()
        await read(desk)
        times.push(performance.now() - begin)
      }
    }
  }
  console.log(
    "PASS 12 cases full JSON parity; enabled",
    enabled,
    "local HTTP warm P95 ms",
    times.sort((a, b) => a - b)[28].toFixed(2),
  )
}
verify(3782, true)
  .then(() => verify(3784, false))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
