// Both illustrations are drawn once per size. Only the CSS sweep rotates.
const canvas = document.querySelector("canvas")
const ctx = canvas.getContext("2d")
const tau = 2 * Math.PI

new ResizeObserver(() => {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const ratio = Math.min(2, devicePixelRatio)
  canvas.width = w * ratio
  canvas.height = h * ratio
  ctx.scale(ratio, ratio)
  if (canvas.id === "scope") return scope(w)
  waves(w, h)
}).observe(canvas)

function waves(w, h) {
  const scale = Math.min(w / 1400, 1.35)
  const width = Math.max(460, w)
  const count = w < 700 ? 41 : 66
  ctx.translate((w - width) / 2, 0)
  const tint = ctx.createLinearGradient(0, 0, width, 0)
  for (const [x, a] of [[0,0.54],[0.13,0.35],[0.39,0.04],[0.55,0.03],[0.86,0.39],[1,0.57]]) {
    tint.addColorStop(x, `rgba(49,125,255,${a})`)
  }
  ctx.fillStyle = ctx.strokeStyle = tint
  for (let i = 0; i < count; i++) {
    const t = i / count
    ctx.beginPath()
    for (let x = 0; x <= width + 4; x += 4) {
      const u = x / width
      const a = u * 11 + t * 3.2
      const y = h * .5 + Math.max(.52, scale) * (
        80 * Math.sin(a - 2.35) + 46 * Math.sin(u * 6.1 - t * 2.4 + .45)
        + 49 * Math.cos(u * 17 + t * 1.7 + .12) + (t - .5) * 203
      )
      ctx.lineTo(x, y)
      const radius = .82 + .82 * Math.cos(t * 5 + u * 8)
      if (i % 2 === 0) ctx.fillRect(x,y,radius,radius)
    }
    ctx.lineWidth = i % 8 ? .52 : 1
    ctx.globalAlpha = i % 8 ? .43 : .7
    ctx.stroke()
    ctx.globalAlpha = .95
  }
}

function scope(w) {
  ctx.scale(w / 720, w / 720)
  ctx.translate(360,360)
  const ring = (r, alpha, weight = 1, start = 0, end = tau) => {
    ctx.beginPath()
    ctx.arc(0,0,r,start,end)
    ctx.lineWidth = weight
    ctx.strokeStyle = `rgba(156,255,144,${alpha})`
    ctx.stroke()
  }
  const glow = ctx.createRadialGradient(0,0,0,0,0,360)
  glow.addColorStop(0,"#81ff5545")
  glow.addColorStop(.22,"#70ff611a")
  glow.addColorStop(.71,"#65ff5310")
  glow.addColorStop(1,"#62ff5200")
  ctx.fillStyle = glow
  ctx.fillRect(-360,-360,720,720)
  ctx.save()
  ctx.beginPath()
  ctx.arc(0,0,280,0,tau)
  ctx.clip()
  for (let x = -280; x <= 280; x += 5) {
    for (let y = -280; y <= 280; y += 5) {
      const a = .14 + .08 * Math.cos(x / 21 + y / 40)
      ctx.fillStyle = `rgba(166,255,175,${a})`
      ctx.fillRect(x,y,1.3,1.3)
    }
  }
  ctx.restore()
  for (let r = 35; r <= 280; r+=35) {
    ctx.setLineDash(r % 70 ? [2,5] : [])
    ring(r,r % 70 ? .22 : .31)
  }
  ctx.setLineDash([])
  ring(280,.13,6)
  ring(287,.22)
  ring(311,.13)
  ring(329,.09)
  ring(347,.055)
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.font = "11px Menlo, monospace"
  for(let i=0; i<360; i++) {
    const angle = i * tau / 360
    ctx.save()
    ctx.rotate(angle)
    ctx.fillStyle = i % 10 ? "#a3ff974c" : "#c0ffa78f"
    ctx.fillRect(-.5,-304,1,i % 10 ? i % 5 ? 5 : 8 : 14)
    if (i % 30 === 0) {
      ctx.fillStyle = i % 90 ? "#b9f9ba27" : "#b9f9ba44"
      ctx.fillRect(-.5,-280,1,278)
      ctx.fillStyle = "#c8efc8a8"
      ctx.fillText(String(i).padStart(3,"0"),0,-320)
    }
    if (i % 90===0) {
      ring(310,.58,2,-1.84,-1.3)
      ring(285,.78,2,-1.64,-1.5)
    }
    ctx.restore()
  }
  // Fixed coordinates keep the synthetic scan stable when a user resizes the page.
  for(let i=0; i<1540; i++) {
    const r = 274 * Math.sqrt((i * .61803398)%1)
    const angle = 71.26 * Math.sin(33 * i)
    const x = r * Math.cos(angle)
    const y = r * Math.sin(angle)
    if (Math.sin(x/29) + Math.cos(y/23 + x/53) + Math.sin(y/18) < .6) continue
    ctx.fillStyle = i%7 ? "#aeff7e60" : "#eaffbfad"
    ctx.fillRect(x,y,1.65,1.65)
  }
  for(const [x,y] of [[-130,122],[210,-44],[-166,-134],[97,-117],[20,232],[-24,-173],[163,41],[165,155],[-199,0],[-60,45],[-90,-69],[42,105]]) {
    ctx.save()
    ctx.translate(x,y)
    ring(7,.25)
    ring(2,.95,3)
    ctx.restore()
  }
  ctx.shadowColor = "#9aff71"
  ctx.shadowBlur = 16
  ring(13,.3)
  ring(6,.96,5)
  ctx.fillStyle = "#efffbc"
  ctx.fillRect(-4,-4,8,8)
}
