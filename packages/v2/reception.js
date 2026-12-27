// An idle long poll normally completes after 18 s. The HTTP client times out at 30 s.
const overdueMs = 35000
const recoveryMs = 10000

// A single failed request can be followed by a full idle long poll.
function alertState(poll, now) {
  if (poll.stopped) return "stopped"
  if (now - (poll.lastSuccess ?? poll.started) >= overdueMs) return poll.failures ? "interrupted" : "delayed"
  if (poll.failures >= 2) return "interrupted"
  if (poll.failures && (!poll.lastSuccess || poll.reason === "rate_limit")) return "retrying"
}

export function reception(config, enabled, now) {
  const poll = config?.reception
  if (!enabled) return { state:"paused" }
  if (config?.demo) return { state:"demo" }
  if (!poll) {
    const webhook = !config?.polling && (config?.webhookSecret || Bun.env.TELEGRAM_WEBHOOK_SECRET)
    return { state:webhook ? "webhook" : "unknown" }
  }
  const status = {
    lastSuccess:poll.lastSuccess,
    failures:poll.failures,
    failedSince:poll.failedSince,
    reason:poll.reason,
  }
  const alert = alertState(poll, now)
  if (alert) return { ...status, state:alert }
  if (!poll.lastSuccess) return { ...status, state:"connecting" }
  if (poll.recovered && now - poll.recovered < recoveryMs) return { ...status, state:"recovered" }
  return { ...status, state:"online" }
}

export function observePoll(settings, run) {
  const poll = { started:Date.now(), lastSuccess:null, failures:0, failedSince:null, reason:null }
  settings.reception = poll
  return async () => {
    try {
      await run()
      const now = Date.now()
      if (alertState(poll, now)) poll.recovered = now
      poll.lastSuccess = now
      poll.stopped = false
      poll.failures = 0
      poll.failedSince = null
      poll.reason = null
    } catch (error) {
      poll.failures++
      poll.failedSince ??= Date.now()
      poll.stopped = stopsPolling(error)
      poll.reason = ({401:"credentials",409:"conflict",429:"rate_limit"})[error.status] ?? "unavailable"
      throw error
    }
  }
}

export function stopsPolling(error) {
  return error.status === 401 || error.status === 409
}
