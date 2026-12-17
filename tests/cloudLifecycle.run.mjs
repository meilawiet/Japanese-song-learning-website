// 只在本机临时端口运行，内存模拟 Capacitor、凭据和 WebDAV，不访问真实网络。
import {build} from 'esbuild'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
// 使用独立的新浏览器目录，不接受已有用户配置目录。运行方式见本机交接。
const [exe,directory]=process.argv.slice(2)
if(!exe||!directory)throw Error('请传入 Chromium 可执行文件和测试产物目录')
// 原 join(directory,'uta-test-') 在传入相对路径时不能确保浏览器用指定目录。
const profile=mkdtempSync(resolve(directory,'uta-test-'))
console.log('隔离测试目录',profile)
function mock(){
  const remote=new Map(),stage=new Map()
  let index=0
  const bridge={
    async directory(){
      const files=[...remote].map(([name,{bytes,tag,date}])=>'<d:response><d:href>/dav/'+name+'</d:href><d:getcontentlength>'+bytes.length+'</d:getcontentlength><d:getlastmodified>'+date+'</d:getlastmodified><d:getetag>'+tag+'</d:getetag></d:response>')
      return {xml:'<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/</d:href></d:response>'+files.join('')+'</d:multistatus>'}
    },
    async begin(){const id=String(++index);stage.set(id,new Uint8Array());return {id}},
    async append({id,data}){stage.set(id,new Uint8Array([...stage.get(id),...Uint8Array.from(atob(data),c=>c.charCodeAt())]))},
    async digest({id}){return {sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',stage.get(id)))].map(b=>b.toString(16).padStart(2,'0')).join('')}},
    async addListener(){return {remove:async()=>{}}},
    async upload({id,name}){
      remote.set(name,{bytes:stage.get(id),date:new Date(Date.now()-100000+index*1000).toUTCString(),tag:'"tag'+id+'"'})
      if(bridge.lost){bridge.lost=false;throw Error('lost')}
      return {size:stage.get(id).length}
    },
    async download({name}){
      const {bytes,tag}=remote.get(name),{id}=await bridge.begin()
      stage.set(id,bridge.corrupt?bytes.slice(1):bytes)
      return {id,size:bytes.length,etag:tag}
    },
    async read({id}){return {data:btoa(String.fromCharCode(...stage.get(id)))}},
    async release({id}){stage.delete(id)},
    async pruneSnapshot({name,etag}){if(remote.get(name).tag!==etag)throw Error('412');remote.delete(name)}
  }
  window.syntheticBridge={bridge,remote}
}
const bundle=await build({entryPoints:['tests/cloudLifecycle.browser.js'],bundle:true,write:false,jsx:'automatic',
  plugins:[{name:'mock',setup(api){
    api.onResolve({filter:/^@capacitor\/core$/},()=>({path:'native',namespace:'synthetic'}))
    api.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:"export const Capacitor={isNativePlatform:()=>true};export const registerPlugin=name=>name==='UtaWebDav'?window.syntheticBridge.bridge:{load:async({slot}={})=>({value:slot==='webdav'?'demo':''}),save:async()=>{},clear:async()=>{}}"}))
  }}]})
const server=createServer((req,res)=>{
  if(req.url==='/result'){
    let body='';req.on('data',c=>body+=c);req.on('end',()=>{
      console.log(body);process.exitCode=body.startsWith('PASS')?0:1
      res.end('ok');clearTimeout(timer);server.close();browser.kill()
    })
  }else if(req.url==='/main.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles[0].contents)}
  // 浏览器交互检查需要先挂载 body，再执行脚本。
  else{res.setHeader('content-type','text/html');res.end('<body><script>('+mock.toString()+')()</script><script src="/main.js"></script>')}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
// 避免 Edge 通过兼容层重启后脱离测试进程，结束时只关闭这个隔离浏览器。
const browser=spawn(exe,['--headless=new','--edge-skip-compat-layer-relaunch','--no-first-run','--disable-background-networking','--disable-sync','--disable-extensions','--disable-gpu','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port],{windowsHide:true,stdio:'ignore'})
const timer=setTimeout(()=>{console.log('timeout');browser.kill();server.close();process.exitCode=1},55000)
