import { readDeployment } from "../eth-time"
import { appendFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Transport } from "../rpc"

if (!Bun.argv.includes("--public")) throw Error("requires --public")
const root = mkdtempSync(join(tmpdir(), "shib14-"))
console.log(root)
const ca = (await Bun.file(import.meta.dir + "/live14-bcM4rd/report.json").json()).cases.find(
  (x: { name: string }) => x.name === "shib",
).ca
const send: Transport = async (url, init) => {
  const operation = init.body ? JSON.parse(String(init.body)).method : "creationHash"
  const start = Date.now()
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) })
  const data = await response
    .clone()
    .json()
    .catch(() => null)
  const log = {
    operation,
    host: new URL(url).hostname,
    status: response.status,
    ms: Date.now() - start,
    code: data?.error?.code,
    absent: data?.result === null,
  }
  appendFileSync(join(root, "attempt.jsonl"), JSON.stringify(log) + "\n")
  console.log(log)
  return response
}
console.log(await readDeployment(ca, send, Date.now()))
