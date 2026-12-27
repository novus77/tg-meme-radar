export async function request(path, token, body, signal) {
  const response = await fetch(RADAR_ORIGIN + "/api/v2" + path, {
    method: body === undefined ? "GET" : path === "/preferences" ? "PATCH" : "POST",
    headers: {
      ...(body !== undefined && path !== "/preferences" ? { "Idempotency-Key":crypto.randomUUID() } : {}),
      "X-Radar": "v2",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    credentials: "omit", cache: "no-store", redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : AbortSignal.timeout(3500),
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(Error(data.error || "请求失败"), { status: response.status, retry:Number(response.headers.get("Retry-After") || data.retryAfter) || 60 })
  return data
}

export async function platformLogin(launch, callback, exchange = request) {
  const state = crypto.randomUUID()
  const verifier = crypto.randomUUID() + crypto.randomUUID()
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+","-").replaceAll("/","_").replace(/=+$/, "")
  const url = (typeof RADAR_ORIGIN === "undefined" ? "https://test.invalid" : RADAR_ORIGIN) + "/api/v2/auth/extension/authorize?" +
    new URLSearchParams({ state, code_challenge: challenge })
  const redirect = new URL(await launch({ url, interactive:true }))
  const ticket = redirect.searchParams.get("ticket")
  if (redirect.origin + redirect.pathname !== callback || redirect.searchParams.get("state") !== state || !ticket)
    throw Error("授权回调无效")
  return exchange("/auth/extension/exchange", null, { ticket, verifier })
}
