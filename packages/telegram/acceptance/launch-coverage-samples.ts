import { readPumpProgress } from "../launch-pump"
import { readBscProgress } from "../launch-bsc"
import type { Transport } from "../rpc"
import { appendFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import cohort from "../fixtures/token-data/coverage/cohort.json"
const dir = import.meta.dir + "/../fixtures/token-data/coverage/"
const live = Bun.argv.includes("--public")
const path = live ? join(mkdtempSync(join(tmpdir(), "radar14-")), "live.jsonl") : dir + "live.jsonl"
console.log(path)
const five = (await Bun.file(dir + "mayhem.jsonl").text())
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line).ca)
const keys = new Set(["four", "flap"])
type Hit = { body: string; status: number; data: unknown }
type RecordRow = { ca: string; at: number; tape: Hit[] }
const replay: RecordRow[] = live
  ? []
  : (await Bun.file(path).text())
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x))
const samples = live
  ? [
      ...five,
      ...["Four.meme", "Flap"].flatMap((h) =>
        cohort
          .filter((r) => r.hint === h)
          .slice(0, 3)
          .map((r) => r.ca),
      ),
    ]
  : replay.map((r) => r.ca)
const starts: number[] = []
for (const [index, ca] of samples.entries()) {
  const at = replay[index]?.at ?? Date.now()
  const tape: Hit[] = []
  let mismatch = false
  const send: Transport = async (url, init) => {
    const body = String(init.body)
    if (!live) {
      const hit = replay[index].tape[tape.length]
      if (!hit || body !== hit.body) {
        mismatch = true
        throw Error("offline miss")
      }
      tape.push(hit)
      return Response.json(hit.data, { status: hit.status })
    }
    if (starts.length >= 18) await Bun.sleep(Math.max(0, starts.shift()! + 61000 - Date.now()))
    starts.push(Date.now())
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) })
    tape.push({
      body,
      status: response.status,
      data: await response
        .clone()
        .json()
        .catch(() => null),
    })
    if (response.status === 429)
      await Bun.sleep(Math.max(61, Number(response.headers.get("retry-after")) || 0) * 1000)
    return response
  }
  const result = ca.startsWith("0x")
    ? await readBscProgress({ chain: "bsc", ca }, send, at, keys)
    : await readPumpProgress({ chain: "solana", ca }, send, at, true)
  if (mismatch || (!live && tape.length !== replay[index].tape.length)) throw Error("offline mismatch")
  const r = result.progress
  console.log(index, r.data?.protocol, r.data?.verification, r.data?.ratioPct, r.reason, tape.length)
  if (live)
    appendFileSync(path, JSON.stringify({ ca, at, tape, progress: r, elapsed: Date.now() - at }) + "\n")
}
