import { expect, test } from "bun:test"
import { dopplerLive, identifyDoppler, replayDoppler } from "./eth-registry"

const asset = "0xfb5d11f4485361c19917118fc27fd5d44f8a4601"
const instance = "0xb5681bad5eeddd328c91a036ff27ada50f1f38e0"
const initializer = "0x53b4c21a6cb61d64f636abbfa6e8e90e6558e8ad"
const word = (address: string) => address.slice(2).padStart(64, "0")
const zero = "0".repeat(64)
const sample = {
  chainId: "0x1",
  blockNumber: 25723837,
  blockHash: "0x3f031c673187f1e0c075accd19cddb62f75f7fe83c60cfa964574509f987346e",
  airlockHash: "ff69f05ee58a713143300e36369a2957826a07381a3ec6a0e3509eeca0a6d709",
  initializerHash: "0e6a8030b5c83de5e22a369ae45b49efdb302459bae9de90b51ca58fdae5c715",
  hookHash: "46605737d86fa0b7edf6899307cafd64e77792d7ef104c03247013765afc9c58",
  registration: "0x" + zero.repeat(4) + word(initializer) + word(instance) + zero.repeat(4),
  poolKey: "0x" + zero + word(asset) + zero.repeat(2) + word(instance),
}
const token = { chain: "ethereum", ca: asset } as const

test("historical dynamic identity alone never enables live sale", () => {
  expect(dopplerLive).toBe(false)
  expect(identifyDoppler(token, sample)).toMatchObject({ asset, instance, token: "native" })
})

test("reject wrong network, unverified code, empty or mismatched registration and pool", () => {
  for (const patch of [
    { chainId: "0x38" },
    { blockNumber: 24334662 },
    { blockHash: "0x1" },
    { airlockHash: "" },
    { initializerHash: "" },
    { hookHash: "" },
    { registration: "0x" + zero.repeat(10) },
    { registration: sample.registration + zero },
    { registration: sample.registration.replace(word(initializer), word(asset)) },
    { registration: sample.registration.replace(word(instance), word(asset)) },
    { poolKey: sample.poolKey.replace(word(asset), zero) },
    { poolKey: sample.poolKey.replace(word(instance), zero) },
    { poolKey: sample.poolKey.replace(zero, word(initializer)) },
  ])
    expect(identifyDoppler(token, { ...sample, ...patch })).toBeNull()
  expect(identifyDoppler({ chain: "bsc", ca: asset }, sample)).toBeNull()
  expect(identifyDoppler({ ...token, ca: instance }, sample)).toBeNull()
})

test("replay stops before contract reads on a conflicting canonical block", async () => {
  const methods: string[] = []
  const result = await replayDoppler(token, sample.blockNumber, sample.blockHash, async (_, init) => {
    const request = JSON.parse(String(init.body))
    methods.push(request.method)
    return Response.json({
      result:
        request.method === "eth_chainId"
          ? "0x1"
          : {
              number: "0x" + sample.blockNumber.toString(16),
              hash: "0x" + "ef".repeat(32),
            },
    })
  })
  expect(result).toBeNull()
  expect(methods).toEqual(["eth_chainId", "eth_getBlockByNumber"])
})

test("replay pins the CA lookup to the canonical hash and stops on empty registration", async () => {
  const responses = [
    "0x1",
    { number: "0x" + sample.blockNumber.toString(16), hash: sample.blockHash },
    "0x" + zero.repeat(10),
  ]
  const result = await replayDoppler(token, sample.blockNumber, sample.blockHash, async (_, init) => {
    const request = JSON.parse(String(init.body))
    if (responses.length === 1)
      expect(request.params).toEqual([
        { to: "0xde3599a2ec440b296373a983c85c365da55d9dfa", data: "0x1652e7b7" + word(asset) },
        { blockHash: sample.blockHash, requireCanonical: true },
      ])
    return Response.json({ result: responses.shift() })
  })
  expect(result).toBeNull()
  expect(responses).toHaveLength(0)
})
