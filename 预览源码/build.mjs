import {readFileSync,writeFileSync} from 'node:fs'
const source=name=>readFileSync('Meme雷达-插件演示/'+name,'utf8')
const src=source('side.html').split('<script src="follow.js">')[0]
 .replace('data-mode="side"','data-mode="demo"')
 .replace("url('avatars.png')",()=> "url('data:image/png;base64,"+readFileSync('Meme雷达-插件演示/avatars.png').toString('base64')+"')")
 .replace('<link rel="stylesheet" href="follow.css">',()=>'<style>'+source('follow.css')+'</style>')
const js=[source('follow.js'),readFileSync('预览源码/market.js','utf8'),source('ui.js')].join('\n')
writeFileSync('双模式预览.html',src+'<script>\n'+js+'\n</script></body></html>')
