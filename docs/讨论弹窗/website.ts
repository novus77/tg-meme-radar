Bun.serve({
  hostname: "127.0.0.1",
  port: 3779,
  fetch(req) {
    if (new URL(req.url).pathname !== "/") return new Response(null, { status: 404 })
    return new Response(Bun.file(import.meta.dir + "/网页弹窗.html"), {
      headers: { "Cache-Control": "no-store", "Content-Type": "text/html;charset=utf-8" },
    })
  },
})
