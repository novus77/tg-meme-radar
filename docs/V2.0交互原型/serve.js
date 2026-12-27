const file = Bun.file(import.meta.dir + "/index.html")
Bun.serve({
  hostname: "127.0.0.1",port:4179,
  fetch(req) {
    if(new URL(req.url).pathname!=="/")return new Response("Not found",{status:404})
    return new Response(file,{headers:{"cache-control":"no-store","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; form-action 'none'"}})
  },
})
