// 只解析用户正在查看的站点路径。组装行情请求时不保留网址参数。
export function evmAddress(address) {
  if (typeof address === "string" && /^0x[a-fA-F0-9]{40}$/.test(address)) return address.toLowerCase()
}
export function canonical(chain, address) {
  if (typeof address !== "string") return
  if (chain === "bsc" || chain === "ethereum") return evmAddress(address)
  if (chain !== "solana" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
  const value = [...address].reduce((v, c) => v * 58n + BigInt(alphabet.indexOf(c)), 0n)
  const bytes = value ? Math.ceil(value.toString(2).length / 8) : 0
  if (address.match(/^1*/)[0].length + bytes === 32) return address
}

export function parseTarget(url) {
  if (!/^https:\/\/(debot\.ai|gmgn\.ai|dexscreener\.com)\//.test(url)) return
  if (/[\\\s]/.test(url) || url.split(/[?#]/)[0].includes("%") || /\/\.{1,2}\//.test(url)) return
  const page = new URL(url)
  if (page.origin === "https://debot.ai") {
    const parts = page.pathname.match(/^\/token\/(sol|solana|bsc|eth)\/(?:[\w-]+_)?([A-Za-z0-9]+)\/?$/)
    if (!parts) return
    const chain = parts[1] === "eth" ? "ethereum" : parts[1] === "bsc" ? "bsc" : "solana"
    const id = canonical(chain, parts[2])
    if (id) return { kind: "token", chain, id }
    return
  }
  if (page.origin === "https://gmgn.ai") {
    const parts = page.pathname.match(/^\/(sol|bsc|eth)\/token\/(?:[\w-]+_)?([A-Za-z0-9]+)\/?$/)
    if (!parts) return
    const chain = parts[1] === "eth" ? "ethereum" : parts[1] === "sol" ? "solana" : "bsc"
    const id = canonical(chain, parts[2])
    if (id) return { kind: "token", chain, id }
  }
  if (page.origin !== "https://dexscreener.com") return
  const parts = page.pathname.match(/^\/(solana|bsc|ethereum)\/([a-zA-Z0-9]+)\/?$/)
  if (!parts) return
  const chain = parts[1]
  // DEX Screener 的 Solana 分享链接允许小写池标识，它不是 CA。
  if (chain === "solana" && /^[a-zA-Z1-9]{32,44}$/.test(parts[2]))
    return { kind: "pair", chain, id: parts[2] }
  const id = canonical(chain, parts[2])
  if (id) return { kind: "pair", chain, id }
}
