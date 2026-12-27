import { expect, test } from "bun:test"
import { deploymentRpc, readDeployment, selectMoment } from "./eth-time"
import type { Transport } from "./rpc"
import type { Moment } from "./token-data"

const ca = "0x" + "ab".repeat(20)
const txHash = "0x" + "12".repeat(32)
const blockHash = "0x" + "cd".repeat(32)
const now = 1800000000000
const deployed: Moment = {
  kind: "deployed",
  atMs: 1700000000000,
  proof: "receipt",
  source: "rpc",
  finality: "finalized",
  blockNumber: 100,
  blockHash,
  txHash,
}
const receipt = {
  status: "0x1",
  transactionHash: txHash,
  contractAddress: ca,
  blockHash,
  blockNumber: "0x64",
}
const block = { number: "0x64", hash: blockHash, timestamp: "0x6553f100" }

function fixture(overrides: Record<string, unknown> = {}) {
  const results: Record<string, unknown> = {
    index: { hash: ca, creation_transaction_hash: txHash },
    eth_chainId: "0x1",
    eth_getTransactionReceipt: receipt,
    eth_getBlockByNumber: block,
    finalized: { number: "0x65" },
    trace_transaction: [],
    ...overrides,
  }
  const send: Transport = async (url, init) => {
    if (url !== deploymentRpc) {
      expect(url).toBe("https://eth.blockscout.com/api/v2/addresses/" + ca)
      return results.index instanceof Response ? results.index : Response.json(results.index)
    }
    const request = JSON.parse(String(init.body))
    const value = results[request.params[0] === "finalized" ? "finalized" : request.method]
    if (value instanceof Response) return value
    return Response.json({ result: value })
  }
  return send
}

test("mainnet proxy address requires its own successful receipt and canonical block", async () => {
  expect(await readDeployment(ca, fixture(), now)).toEqual({ moment: deployed, reason: null })
  for (const input of [
    { eth_chainId: "0x38" },
    { index: { hash: "0x" + "11".repeat(20), creation_transaction_hash: txHash } },
    { index: new Response(null, { status: 403 }) },
    { eth_getTransactionReceipt: { ...receipt, status: "0x0" } },
    { eth_getTransactionReceipt: { ...receipt, contractAddress: "0x" + "11".repeat(20) } },
    { eth_getTransactionReceipt: { ...receipt, transactionHash: blockHash } },
    { eth_getBlockByNumber: { ...block, number: "0x65" } },
    ...["0x18bcfe56800", "0xffffffff", "-1", "0xffffffffffffffff"].map((timestamp) => ({
      eth_getBlockByNumber: { ...block, timestamp },
    })),
  ])
    expect((await readDeployment(ca, fixture(input), now)).moment).toBeNull()
})

test("factory needs a successful creation trace for this child", async () => {
  const factory = { eth_getTransactionReceipt: { ...receipt, contractAddress: null } }
  const clue = await readDeployment(ca, fixture(factory), now)
  expect(clue.moment?.proof).toBe("index")
  expect(selectMoment([clue.moment!], now).primary).toBeNull()
  const trace = {
    type: "create",
    transactionHash: txHash,
    blockHash,
    result: { address: ca },
    traceAddress: [0],
  }
  const result = await readDeployment(ca, fixture({ ...factory, trace_transaction: [trace] }), now)
  expect(result.moment?.proof).toBe("receipt")
  const reverted = { ...trace, type: "call", traceAddress: [], error: "Reverted" }
  const rolledBack = await readDeployment(
    ca,
    fixture({ ...factory, trace_transaction: [reverted, trace] }),
    now,
  )
  expect(rolledBack.moment?.proof).toBe("index")
})

test("pending blocks are rechecked even without index and unsupported finality stays pending", async () => {
  const previous: Moment = { ...deployed, finality: "pending" }
  const unsupported = Response.json({ error: { code: -32602, message: "unsupported tag" } })
  expect((await readDeployment(ca, fixture({ finalized: unsupported }), now)).moment).toEqual(previous)
  expect((await readDeployment(ca, fixture({ index: null }), now, previous)).moment).toEqual(deployed)
  const changed = fixture({ eth_getBlockByNumber: { ...block, hash: txHash } })
  expect(await readDeployment(ca, changed, now, previous)).toEqual({ moment: null, reason: "reorg" })
  expect(await readDeployment(ca, changed, now)).toEqual({ moment: null, reason: "reorg" })
})

test("limits propagate including optional finality calls", async () => {
  for (const key of ["index", "eth_chainId", "finalized"]) {
    await expect(
      readDeployment(ca, fixture({ [key]: new Response(null, { status: 429 }) }), now),
    ).rejects.toThrow()
  }
  await expect(
    readDeployment(ca, fixture({ finalized: Response.json({ error: { code: -32005 } }) }), now),
  ).rejects.toThrow()
})

test("time semantics, proof precedence, same block precision and equal evidence disagreement", () => {
  const opened: Moment = {
    kind: "opened",
    atMs: now - 90000,
    source: "doppler",
    proof: "event",
    finality: "pending",
  }
  const scheduled: Moment = { ...opened, kind: "scheduled", atMs: now + 60000, proof: "contract" }
  const choose = (...values: Moment[]) => selectMoment(values, now)
  expect(choose(deployed, scheduled, opened)).toEqual({ primary: opened, conflict: false })
  expect(choose(deployed, scheduled).primary).toEqual(scheduled)
  expect(choose({ ...opened, atMs: now + 1 }, { ...deployed, atMs: 1700000000 }).primary).toBeNull()
  expect(choose(opened, { ...opened, atMs: now - 30000 }).conflict).toBe(false)
  expect(choose(opened, { ...opened, atMs: now })).toEqual({ primary: null, conflict: true })
  expect(choose({ ...opened, proof: "reference", atMs: now }, opened)).toEqual({
    primary: opened,
    conflict: true,
  })
  expect(choose(deployed, { ...deployed, atMs: deployed.atMs + 1 })).toEqual({
    primary: null,
    conflict: true,
  })
  expect(choose({ ...opened, poolId: "a" }, { ...opened, poolId: "b", atMs: now }).conflict).toBe(false)
})
