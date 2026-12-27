import { expect, test } from "bun:test"
import { creationHash } from "./eth-index"

const ca = "0x" + "ab".repeat(20)
const tx = "0x" + "12".repeat(32)

test("Blockscout only locates a candidate transaction for the queried address", async () => {
  const lookup = (fields: Record<string, unknown>) =>
    creationHash(ca, async () =>
      Response.json({ hash: "0x" + "Ab".repeat(20), creation_transaction_hash: tx, ...fields }),
    )
  expect(await lookup({ creation_status: "success" })).toBe(tx)
  for (const fields of [
    { creation_transaction_hash: null },
    { creation_transaction_hash: ca },
    { hash: "0x" + "cd".repeat(20) },
    { creation_status: "failed" },
    { is_contract: false },
  ])
    expect(await lookup(fields)).toBeNull()
})

test("missing access or address degrades without an API key", async () => {
  for (const status of [401, 403, 404])
    expect(await creationHash(ca, async () => new Response(null, { status }))).toBeNull()
})
