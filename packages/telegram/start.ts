import { serveFeed } from "./feed"

async function running(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(1800) }).catch(() => null)
  await response?.body?.cancel()
  return !!response?.ok
}

if (!(await running("http://127.0.0.1:3765/state"))) await import("./server")
if (!(await running("http://127.0.0.1:3766/feed"))) {
  process.env.RADAR_MARKET_LOOKUP ??= "1"
  process.env.RADAR_ETH_TIME ??= "1"
  process.env.RADAR_ETH_SALE ??= "0"
  serveFeed()
} else if (await running("http://127.0.0.1:3766/desk/app.js"))
  console.log("Meme 雷达已运行 · http://127.0.0.1:3766/")
else
  console.warn(
    "3766 仍在运行旧面板。请保留 3765 接收器，仅在旧行情进程独立时关闭它，再运行 bun run telegram。",
  )
