import {build} from 'esbuild'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
// 无头浏览器只使用独立资料目录与环回服务。
const [exe,directory]=process.argv.slice(2)
if(!exe||!directory)throw Error('请提供浏览器路径与本轮衍生物目录')
const profile=mkdtempSync(resolve(directory,'browser-profile-'))
const bundle=await build({entryPoints:['tests/songTrash.browser.js'],bundle:true,write:false,format:'iife',loader:{'.js':'jsx'}})
let browser
const server=createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].text);return}
  if(req.url==='/result'){let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{const result=JSON.parse(body);console.log(JSON.stringify(result,null,2));res.end('ok');clearTimeout(timer);browser.kill();server.close();process.exitCode=result.error?1:0});return}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<div id="root"></div><script>window.addEventListener("error",e=>fetch("/result",{method:"POST",body:JSON.stringify({error:e.message})}))</script><script src="/bundle.js"></script>')
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
console.log('隔离浏览器目录',profile)
browser=spawn(exe,['--headless=new','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port],{windowsHide:true,stdio:['ignore','ignore','pipe']})
browser.stderr.on('data',chunk=>console.error(String(chunk)))
browser.on('error',error=>{console.error(error);clearTimeout(timer);server.close();process.exitCode=1})
const timer=setTimeout(()=>{console.error('浏览器验证超时');browser.kill();server.close();process.exitCode=1},55000)
