import { parseTarget, canonical } from "./target.js"
export const delay = (failures) => [2000, 2000, 5000, 15000][Math.min(failures, 3)]
export class Follower {
  manual = false
  enabled = true
  locked = false
  token = null
  page = ""
  error = ""
  retry = false
  busy = false
  readId = 0
  constructor(notify = () => {}) {
    this.notify = notify
  }
  cancel() {
    this.readId++
    this.controller?.abort()
    this.retry = false
    this.busy = false
  }
  enable(value) {
    this.cancel()
    this.enabled = value
    this.page = ""
    this.error = ""
    this.notify()
  }
  lock(value) {
    this.cancel()
    this.locked = value && !!this.token
    if (!value) this.page = ""
    this.notify()
  }
  accept(t, confirmed = false) {
    const ca = canonical(t.chain, t.ca)
    if (!ca || (this.locked && !confirmed)) return
    this.locked = false
    this.cancel()
    this.manual = true
    this.token = { chain: t.chain, ca }
    this.error = ""
    this.notify()
  }
  async read(active, resolve, force = false) {
    if (!this.enabled || this.locked) return
    const id = ++this.readId
    const url = await active()
    if (id !== this.readId) return
    const target = parseTarget(url)
    const key = target ? [target.kind, target.chain, target.id].join("/") : "unsupported"
    if (!force && key === this.page) return
    this.page = key
    if (!target && this.manual && !force) {
      this.error = "当前页面未识别，保持手动查看"
      this.notify()
      return
    }
    this.manual = false
    this.controller?.abort()
    this.token = null
    this.error = ""
    this.retry = false
    this.busy = false
    if (!target) {
      this.error = url ? "当前页面没有可识别的代币" : "页面不受支持或未授予站点访问权限"
      this.notify()
      return
    }
    if (target.kind === "token") {
      this.token = { chain: target.chain, ca: target.id }
      this.notify()
      return
    }
    const controller = new AbortController()
    this.controller = controller
    this.busy = true
    this.notify()
    const result = await resolve(target, controller.signal).catch((e) => ({ error: e.message }))
    if (controller.signal.aborted) return
    this.retry = false
    this.busy = false
    const ca = canonical(target.chain, result.ca)
    if ((result.chain && result.chain !== target.chain) || (result.pair && result.pair !== target.id)) {
      this.error = "交易池身份不符"
      this.notify()
      return
    }
    if (ca) this.token = { chain: target.chain, ca, pair: target.id }
    else {
      this.error = result.error || "无法确认交易池的基础币"
      this.retry = !result.permanent
    }
    this.notify()
  }
}
