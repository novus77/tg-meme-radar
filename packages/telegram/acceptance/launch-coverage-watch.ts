// Read a single public Flap instance three times. No private endpoints or application state.
import { readBscProgress } from "../launch-bsc"
import { appendFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Transport } from "../rpc"
const dir = import.meta.dir + "/../fixtures/token-data/coverage/"
const live = Bun.argv.includes("--public")
const path = live ? join(mkdtempSync(join(tmpdir(), "watch14-")), "watch.jsonl") : dir + "watch.jsonl"
console.log(path)
const rows = live
  ? []
  : (await Bun.file(path).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
const ca = JSON.parse((await Bun.file(dir + "live.jsonl").text()).trim().split("\n").at(-1)!).ca
const heights = new Set<number>()
let count = 0
for (const i of [0, 1, 2]) {
  if (i && live) await Bun.sleep(15000)
  const at = live ? Date.now() : rows[i].at
  const tape: { body: string; status: number; data: unknown }[] = []
  const send: Transport = async (url, init) => {
    const body = String(init.body)
    if (++count > 20) throw Error("budget")
    if (!live) {
      const hit = rows[i].tape[tape.length]
      if (hit.body !== body) throw Error("offline miss")
      tape.push(hit)
      return Response.json(hit.data, { status: hit.status })
    }
    const response = await fetch(url, init)
    tape.push({ body, status: response.status, data: await response.clone().json() })
    return response
  }
  const r = await readBscProgress(
    { chain: "bsc", ca },
    send,
    at,
    new Set(["four", "flap"]),
    i ? "flap" : undefined,
  )
  const progress = r.progress
  const p = progress.data
  if (live) appendFileSync(path, JSON.stringify({ at, ca, tape, progress, elapsed: Date.now() - at }) + "\n")
  if (!p?.snapshot || p.phase !== "active" || p.verification !== "verified" || p.protocol !== "Flap")
    throw Error(progress.reason ?? "unverified")
  heights.add(p.snapshot.height)
  console.log(p.snapshot.height, p.numeratorRaw, p.ratioPct, tape.length)
}
if (heights.size !== 3) throw Error("same block")
