import { z } from "zod"
import { fetchTokenMetrics, launchToken } from "../launch"
import { bsc, sol, type Transport } from "../rpc"
import type { Asset } from "../token-data"

const rank =
  "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/pulse/rank/list/ai"
if (Bun.argv.includes("--rank")) {
  const seen = new Set<string>()
  for (const protocol of [1001, 2001, 2002]) {
    const chainId = protocol === 1001 ? "CT_501" : "56"
    for (const rankType of [10, 20, 30]) {
      const response = await fetch(rank, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId, protocol: [protocol], rankType, limit: 30 }),
        signal: AbortSignal.timeout(3500),
      }).catch((error) => console.error(protocol, rankType, error.name))
      if (!response) continue
      if (response.status === 429) {
        console.error("429", response.headers.get("retry-after"))
        process.exit(1)
      }
      const list = z
        .object({
          data: z.array(
            z.object({
              chainId: z.string(),
              protocol: z.coerce.number(),
              contractAddress: z.string(),
            }),
          ),
        })
        .safeParse(await response.json().catch(() => null))
      if (!list.success) {
        console.error(protocol, rankType, response.status, list.error.message.slice(0, 180))
        continue
      }
      const addresses = list.data.data.flatMap((row) => {
        const ca = protocol === 1001 ? row.contractAddress : row.contractAddress.toLowerCase()
        const valid =
          protocol === 1001 ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca) : /^0x[a-f0-9]{40}$/.test(ca)
        return valid && row.chainId === chainId && row.protocol === protocol && !seen.has(ca) ? [ca] : []
      })
      const selected = [...new Set(addresses)].slice(0, rankType === 10 ? 10 : 5)
      selected.forEach((ca) => seen.add(ca))
      console.log(protocol, rankType, ...selected)
    }
  }
  process.exit()
}

// Frozen before detail queries. Interleave groups so the first ten span every stratum.
const frozen = `
1001 10 3am367MzKizMvZNeHTTjrdup2BUGSCYtU7K2sJXTpump 7Lq6VY2RhhZ3tBoco5N7bvHZ8t7B2M12iWGDin5K93wS 8rUyA6fhew9GYLPwZsa4RHSqT8D1Kgw1c9A35a18pump 8g4nbwdeXQythnHWh1jj2QuiD3ZPgtPPaSNcsm7fpump GN9ru62VKKvNjR2w6zV1PXkc9R7e42zgLwmgzmDWpump 32KN62a4pXY4cKVupDb11dMp33SdoKmn18XZfcY8pump 7gmo74jadF9zErkYiaAxpjCCjkSMsKWDPmBRaU4Lpump HFULXULoWxV1mdagSQJ8DZTVWwHJ53J15eXjq6W3pump 7PododnA2RdeR7oFRhp9h6AF7xB5CFeT7sxJiF89ScU3 74KVdAwb2N7CVEhZraEnWVPMnTj3yrtHYmXFagBupump
1001 20 8uMBZkEjSnwXwhrgkMBuwPZshFLqJ6AiqF5dY1WYpump 674gzWG4HHa4BCNvtHdEEVuTdY6Cssu7xRyPLTEipump FxV2WgFiuC9mjG1DZmgmLqPjwhdkLYdXghwnPqLo1i2H 4Pv3YykTn9rDVaQGtLycWMPJty6UD3fsHJE27EVBpump Cftjbxjk1xXBFG94NomRNzX7YipNVShLt599oDvcpump
1001 30 2wqSfQ5w3wHxXWQstzfeCQd8HCU6rZXpGZwZxRegpump BCP7KBtun1QbJXRsqxqfAZHChtyFM85WCZdijoZ1pump 7nhmgf8krv2UE5RjhmuVV8scqRBbQzAem5o4Hq7vpump hcrcu2FD29agK4M3CrvCdSC6PHPzyULdThbCZSVpump bAzJtspwHF6eNAHePLPFacz78u7rXZE8mVpMFBYpump
2001 10 0x7f00a37e437b5d619600d628136237c56129ffff 0x310dbfc1ec6935076939988eda0cd6840f9bffff 0x3857bea9bd823a91c0799f27f463b400783fffff 0x46a7d0a048aaf09a0f25c500ee56506ab39fffff 0xe9423d9b2aad6367804e4936b562df873906ffff 0x556c4d9f8f206927b4670f45bcd8f50e5b00ffff 0xe8cd1907cd0e3a09fc5a74b1713c3e766b4effff 0x6b9779c89af941465ad595e7490f73888010ffff 0x3260e52e887abb2b5a0ee90d734c3afb6284ffff 0xd592d8000ea1adfc50995927072e82bc34d2ffff
2001 20 0x1ec0273cf7d47493dd6592a73c602fa552e5ffff 0xaa70b7f220229518fc0f6674b47f0140bb4dffff 0x87edbb0de2e0beeb376a75b95e7f2d8c72714444 0x25e42ca0cbc757d064dd9bd16345b81870a9ffff 0x524bcc62e4aa4be4ad33f874dc0bfe71d0324444
2001 30 0x193e84ad8421f3193f0eec2aee21b7a1596affff 0x57131f90416439b347cce5143d98ca1de66affff 0x818a302d15837fe9942d5d771f9a84fa29d0ffff 0xc8b1d453b4b099d8b3d5efcda4ddb0bd8d3dffff 0x95af0bb31966c4a4654c3ef95cc7e2f22a6b4444
2002 10 0x117b2b35527afa3bc25e7d9d699097538f3d7777 0x27a3c9a1bca94fbb20a567d9bd5aa679001b7777 0x66c7b9f2297389d801f3012ff7f8d74ff3ad7777 0xd996b0cf69ba81ced801444ed121128cb39c7777 0xdc152f52fbd6a711dea9ae7a2d5db72442197777 0x6b203c2a0c2ab827968a8ff50898a5c973167777 0xce1e41264f9afc530553fa66cfd7fe285a0c7777 0x617867fc24240c8d2cda11012f08b3848c677777 0x8ed13d3411c4ca310df539ab8710a7f6e1687777 0xc39a2fb6cab164e7543f684149a4d597b47d7777
2002 20 0x04076748fd35dac668c42306151a8c7ddf487777 0x8ce3688ad59835c11b879e1477c4feb300687777 0xb7c4652047b184bc95b87ae46a192e56166d7777 0xce86a962c26521ae637e2e6f3a08837ee6f27777 0xbbed73af69317609acc401b0c3aa8780f0c27777
2002 30 0x1e290c1e746ce85098c47f4de49bee78dd327777 0x404e578ba367468a98cd50572d02c6be73a67777 0x50a25c0b53879f70dbee0eee8d494d45f97b7777 0x9d52e47564128f2e90d8cb467438bc11d7ae7777 0x318d02c6c7cb202aec9abf3a15816668fab57777
ETH pool 0x6982508145454ce325ddbe47a25d4ec3d2311933 0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce 0x1f9840a85d5af5bf1d1762f925bdaddc4201f984 0x514910771af9ca656af840dff83e8264ecf986ca 0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9 0xae7ab96520de3a18e5e111b5eaab095312d7fe84 0x6b175474e89094c44da98b954eedeac495271d0f 0x2260fac5e5542a773aa44fbcfedf7c193bc2c599 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 0xdac17f958d2ee523a2206206994597c13d831ec7
`
  .trim()
  .split("\n")
const samples = frozen
  .flatMap((line) => {
    const parts = line.split(" ")
    const chain: Asset["chain"] = parts[0] === "ETH" ? "ethereum" : parts[0] === "1001" ? "solana" : "bsc"
    return parts.slice(2).map((ca, index) => ({ chain, ca, index, group: parts.slice(0, 2).join("-") }))
  })
  .sort((a, b) => a.index - b.index)
if (new Set(samples.map((item) => item.ca)).size !== 70) throw Error("sample count")
if (Bun.argv.includes("--dex")) {
  for (const asset of samples.filter((asset) => asset.chain === "ethereum")) {
    const response = await fetch("https://api.dexscreener.com/token-pairs/v1/ethereum/" + asset.ca, {
      signal: AbortSignal.timeout(3500),
      redirect: "error",
    }).catch((error) => console.error(asset.ca, error.name))
    if (!response) continue
    if (response.status === 429) {
      console.error("429", response.headers.get("retry-after"))
      process.exit(1)
    }
    const pairs = z
      .array(
        z.object({
          chainId: z.string(),
          pairAddress: z.string(),
          baseToken: z.object({ address: z.string() }),
        }),
      )
      .safeParse(await response.json().catch(() => null))
    console.log(
      asset.ca,
      response.status,
      pairs.data?.find(
        (pair) => pair.chainId === "ethereum" && pair.baseToken.address.toLowerCase() === asset.ca,
      )?.pairAddress ?? "missing",
    )
  }
  process.exit()
}

const calls: string[] = []
const raw: Record<string, unknown> = {}
const send: Transport = async (url, init) => {
  const start = Date.now()
  const kind = url.includes("/search/") ? "search" : "dynamic"
  const response = await fetch(url, init).catch((error) => {
    calls.push([kind, error.name, Date.now() - start].join("/"))
    throw error
  })
  if (response.status === 429) {
    console.error("429", response.headers.get("retry-after"))
    process.exit(1)
  }
  const body = await response.text()
  calls.push([kind, response.status, Date.now() - start].join("/"))
  if (kind === "search" && response.ok) {
    const query = new URL(url).searchParams
    const id = query.get("chainIds")
    raw.exact = Boolean(
      launchToken(
        JSON.parse(body),
        id === "1" ? "ethereum" : id === "56" ? "bsc" : "solana",
        query.get("keyword")!,
      ),
    )
  }
  if (kind === "dynamic" && response.ok) {
    const parsed = z
      .object({ data: z.record(z.string(), z.unknown()).nullable() })
      .safeParse(JSON.parse(body))
    Object.assign(
      raw,
      Object.entries(parsed.data?.data ?? {}).reduce<Record<string, unknown>>((result, [key, value]) => {
        if (/^(holders|launchTime|progress|(count|volume)(5m|1h)(Buy|Sell)?)$/.test(key)) result[key] = value
        return result
      }, {}),
    )
  }
  return new Response(body, { status: response.status })
}
const size = Bun.argv.includes("--all") ? samples.length : 10
const offset = Number(Bun.argv.find((arg) => arg.startsWith("--offset="))?.slice(9) ?? 0)
if (!Number.isInteger(offset) || offset < 0 || offset >= 70) throw Error("offset")
if (!Bun.argv.includes("--rpc")) {
  for (const [i, asset] of samples.slice(offset, offset + size).entries()) {
    if (i && i % 10 === 0) await Bun.sleep(60100)
    calls.length = 0
    Object.keys(raw).forEach((key) => delete raw[key])
    const start = Date.now()
    const data = await fetchTokenMetrics(asset, send, start)
    const fields = [
      data.holders.data,
      data.launch.data?.atMs,
      data.sale.data?.progressPct,
      ...[data.trades.m5.data, data.trades.h1.data].flatMap((t) => [
        t?.buys,
        t?.sells,
        t?.buyUsd,
        t?.sellUsd,
        t?.totalUsd,
      ]),
    ]
    // Compare the same response, keeping missing fields distinct from zero.
    const keys = [
      "holders",
      "launchTime",
      "progress",
      ...["5m", "1h"].flatMap((w) => [
        "count" + w + "Buy",
        "count" + w + "Sell",
        "volume" + w + "Buy",
        "volume" + w + "Sell",
        "volume" + w,
      ]),
    ]
    const differences = keys.filter((key, index) => {
      const value = raw[key]
      if (key === "progress" && (Number(value) === 100 || asset.chain === "ethereum")) return false
      if (value == null || fields[index] == null) return value != fields[index]
      return typeof fields[index] === "number"
        ? Number(value) !== fields[index]
        : String(value) !== fields[index]
    })
    console.log(
      JSON.stringify({
        differences,
        i: i + offset,
        group: asset.group,
        start,
        ms: Date.now() - start,
        calls,
        fields,
        raw,
        reason: data.holders.reason,
      }),
    )
  }
}

if (Bun.argv.includes("--rpc")) {
  const { readLaunchEvidence } = await import("../launch-evidence")
  const starts: number[] = []
  const evidence: Record<string, unknown> = {}
  const transport: Transport = async (url, init) => {
    if (url !== sol && url !== bsc) throw Error("Unexpected endpoint")
    const request = JSON.parse(String(init.body))
    const method = request.method
    if (
      ![
        "eth_blockNumber",
        "eth_call",
        "getMultipleAccounts",
        "getSignaturesForAddress",
        "getTransaction",
        "getTokenSupply",
      ].includes(method)
    )
      throw Error("Unexpected method")
    if (starts.length >= 20) await Bun.sleep(Math.max(0, starts.shift()! + 60100 - Date.now()))
    const start = Date.now()
    starts.push(start)
    if (method === "eth_call" && evidence.block) request.params[1] = evidence.block
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(request),
    }).catch((error) => {
      calls.push([method, error.name, Date.now() - start].join("/"))
      throw error
    })
    if (response.status === 429) {
      console.error("429", response.headers.get("retry-after"))
      process.exit(1)
    }
    const body = await response.text()
    const reply = response.ok ? JSON.parse(body) : {}
    const result = reply.result
    const selector = method === "eth_call" ? request.params[0].data.slice(0, 10) : method
    calls.push([selector, response.status, Date.now() - start, reply.error?.code ?? ""].join("/"))
    if (method === "eth_blockNumber") evidence.block = result
    if (method === "getMultipleAccounts" && result?.value?.every(Boolean)) {
      evidence.slot = result.context.slot
      evidence.pump = result.value.map((account: { data: string[] }, index: number) =>
        String(Buffer.from(account.data[0], "base64").readBigUInt64LE(index ? 89 : 24)),
      )
    }
    if (method === "eth_call" && typeof result === "string") {
      const words =
        result
          .slice(2)
          .match(/.{64}/g)
          ?.map((word: string) => String(BigInt("0x" + word))) ?? []
      if (words.length === 12) evidence.four = [words[6], words[7], words[8], words[11]]
      if (words.length === 18) evidence.flap = [words[0], words[15]]
    }
    return new Response(body, { status: response.status })
  }
  for (const i of Array.from({ length: size / 10 }, (_, n) => n * 10).flatMap((n) =>
    [0, 3, 6, 9, 4, 7, 1, 5, 8, 2].map((i) => n + i),
  )) {
    calls.length = 0
    Object.keys(evidence).forEach((key) => delete evidence[key])
    const asset = samples[i]
    const start = Date.now()
    if (asset.chain === "bsc")
      await transport(bsc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      }).catch(() => null)
    const result = await readLaunchEvidence(asset, transport, Date.now())
    const snapshot = evidence.pump ?? (Array.isArray(evidence.four) ? evidence.four.slice(1, 3) : null)
    const pct =
      Array.isArray(evidence.flap) && result.sale.source === "flap"
        ? Number(evidence.flap[1]) / 1e16
        : Array.isArray(snapshot)
          ? 100 * (1 - Number(snapshot[0]) / Number(snapshot[1]))
          : null
    const delta =
      pct === null || result.sale.data?.progressPct == null
        ? null
        : Math.abs(pct - result.sale.data.progressPct)
    console.log(
      JSON.stringify({
        delta,
        i,
        start,
        ms: Date.now() - start,
        calls,
        evidence,
        result: { sale: result.sale, launch: result.launch },
      }),
    )
  }
}
