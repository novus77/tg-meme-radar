const paths=new Map([['/','工作台.html'],['/desk','工作台.html'],['/panel','Chrome侧栏.html'],['/samples','样本浏览器.html'],['/三链样本.csv','三链样本.csv'],['/rolling','滚动采样.csv']])
Bun.serve({port:3774,hostname:'127.0.0.1',fetch(req){
 const name=paths.get(decodeURI(new URL(req.url).pathname))
 if(!name||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404})
 const csv=name.endsWith('.csv')
 return new Response(Bun.file('../'+name),{headers:{'Content-Type':csv?'text/csv; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store',...(csv?{'Content-Disposition':'attachment; filename="radar-samples.csv"'}:{})}})
}})
