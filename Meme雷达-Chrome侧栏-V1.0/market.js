import { lookup } from "./client.js"

export class MarketWatch {
  constructor(notify, read = lookup) {
    this.notify = notify
    this.read = read
  }
  stop() {
    clearTimeout(this.timer)
    this.controller?.abort()
    this.key = undefined
    this.limited = false
  }
  async start(target, force = false) {
    const key = target.chain + ":" + target.ca
    if (this.key === key && (!force || this.limited)) return
    this.stop()
    this.key = key
    const controller = new AbortController()
    this.controller = controller
    const started = Date.now()
    const tick = async () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)])
      const data = await this.read(target, signal).catch(() => ({
        error: signal.aborted ? "行情查询超时" : "本机服务不可用",
        retryAfterMs: 5000,
      }))
      if (controller.signal.aborted) return
      this.limited = data.limited
      this.notify(
        data.state === "checking" && Date.now() - started >= 8000
          ? { ...data, reason: data.reason || "rpc_pending" }
          : data,
      )
      if (!data.legacy && !data.terminal)
        this.timer = setTimeout(tick, Math.max(2000, data.retryAfterMs || 0))
    }
    await tick()
  }
}
