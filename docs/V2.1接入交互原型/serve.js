const page=Bun.file(import.meta.dir+'/index.html')
Bun.serve({hostname:'127.0.0.1',port:4181,fetch(req){
  if(new URL(req.url).pathname!=='/')return new Response(null,{status:404})
  return new Response(page,{headers:{'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'"}})
}})
console.log('http://127.0.0.1:4181/')
