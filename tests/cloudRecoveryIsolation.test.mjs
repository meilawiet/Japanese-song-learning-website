import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {registerHooks} from 'node:module'
import {DOMParser as XmlParser} from '@xmldom/xmldom'
import {transformWithEsbuild} from 'vite'

// 中文说明：仅替换原生桥边界，以下动态导入全部使用真实安卓业务模块；禁止任何外部网络。
const originals=Object.fromEntries(['window','document','navigator','localStorage','sessionStorage','indexedDB','DOMParser','fetch'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
let native,credentialValues=new Map()
globalThis.__phase4Plugins={
  UtaWebDav:new Proxy({},{get:(_,name)=>(...args)=>native[name](...args)}),
  UtaAiCredential:{save:async({slot='ai',value})=>credentialValues.set(slot,value),load:async({slot='ai'}={})=>({value:credentialValues.get(slot)||''}),clear:async({slot='ai'}={})=>credentialValues.delete(slot)},
}
const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==='@capacitor/core')return {url:'data:text/javascript,'+encodeURIComponent('export const Capacitor={isNativePlatform:()=>true};export const registerPlugin=name=>globalThis.__phase4Plugins[name];'),shortCircuit:true}
  return next(specifier,context)
}})
globalThis.fetch=()=>{throw Error('阶段四禁止外部网络')}
globalThis.DOMParser=class extends XmlParser{
  parseFromString(...args){const doc=super.parseFromString(...args);doc.querySelector=()=>doc.getElementsByTagName('parsererror')[0]||null;return doc}
}
const {webDavUpload,webDavDownload,webDavList}=await import('../src/lib/webDav.js')
// 原导入 const {syncClient,cleanHistory}=await import('../src/lib/cloudSyncClient.js')
// 复核也走与真实客户端相同的下载和摘要校验。
// const {syncClient,cleanHistory,recheckHistory}=await import('../src/lib/cloudSyncClient.js')
const {deleteSelectedHistory,syncClient,cleanHistory,recheckHistory}=await import('../src/lib/cloudSyncClient.js')
// const {historyPlan,remember,receipts,ownerId}=await import('../src/lib/cloudHistory.js')
const {externalCandidates,historyPlan,remember,receipts,ownerId}=await import('../src/lib/cloudHistory.js')
const sync=await import('../src/lib/cloudSync.js')
const {journal,protectedImport,recoverPending}=await import('../src/lib/cloudRecovery.js')
const {restoreCloudData,restoreWithRecovery,resumeCloudRecovery,collectCloudExtras}=await import('../src/lib/cloudData.js')
const {createCloudBackup,inspectCloudBackup}=await import('../src/lib/cloudBackup.js')
const {createLearningBackup,BACKUP_STORAGE_KEYS}=await import('../src/lib/learningBackup.js')
const {loadLocalSongs,replaceLocalSongs}=await import('../src/lib/localSongStore.js')
const {saveSongTrash,listSongTrash,packSongTrash,moveSongToTrash}=await import('../src/lib/songTrash.js')
const {captureMerge}=await import('../src/lib/cloudMerge.js')
const {createElement:h,Fragment}=await import('react')
after(()=>{
  hook.deregister();delete globalThis.__phase4Plugins
  for(const [key,descriptor] of Object.entries(originals))if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]
})

// const config={url:'https://127.0.0.1/phase4/',username:'synthetic',password:'synthetic-webdav-password',auto:true,mode:'realtime',syncSeconds:600,keepRecent:1,autoPrune:true}
// 旧格式专项继续显式写 v3，缺省格式由独立测试覆盖。
const config={url:'https://127.0.0.1/phase4/',username:'synthetic',password:'synthetic-webdav-password',auto:true,mode:'realtime',syncSeconds:600,keepRecent:1,compact:false,autoPrune:true}
const clone=structuredClone
const blank=()=>({progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
const song=id=>({id,title:'合成 '+id,artist:'隔离测试',createdAt:1,isLocal:true,lyricsOnly:true,audioBlob:null,lines:[{id:0,start:null,text:'忘れない',translation:''}]})
const word={surface:'忘れる',dictionary_form:'忘れる',reading:'わすれる',language:'ja',meaning:'记住'}
function memory(){
  const data=new Map()
  return {data,getItem:key=>data.get(key)??null,setItem(key,value){this.fault?.(key,value);data.set(key,String(value))},removeItem:key=>data.delete(key)}
}

// 中文说明：事务工作副本只在 complete 时提交；可注入配额失败，并保留多个数据库以模拟进程重开。
function indexedMemory(){
  const databases=new Map(),state={fault:null}
  const api={open(name){
    const request={}
    setImmediate(()=>{
      const fresh=!databases.has(name);if(fresh)databases.set(name,new Map())
      const stores=databases.get(name)
      const db={objectStoreNames:{contains:key=>stores.has(key)},close(){},createObjectStore(key,options={}){stores.set(key,{options,rows:new Map()})},transaction(key,mode){
        const saved=stores.get(key),rows=clone(saved.rows),pending=[]
        let aborted=false
        const tx={error:null,abort(){if(aborted)return;aborted=true;setImmediate(()=>tx.onabort?.())},objectStore(){
          const query=(operation,value,explicit)=>{
            const result={};pending.push(()=>{
              const fault=state.fault?.({database:name,store:key,mode,operation,value})
              if(fault)throw fault
              const id=explicit??(saved.options.keyPath?value?.[saved.options.keyPath]:undefined)
              if(operation==='get')result.result=clone(rows.get(value))
              if(operation==='getAll')result.result=clone([...rows.values()])
              if(operation==='clear')rows.clear()
              if(operation==='delete')rows.delete(value)
              if(operation==='add'||operation==='put'){
                if(operation==='add'&&rows.has(id))throw new DOMException('duplicate','ConstraintError')
                rows.set(id,clone(value));result.result=id
              }
              result.onsuccess?.()
            });return result
          }
          return {get:v=>query('get',v),getAll:()=>query('getAll'),clear:()=>query('clear'),delete:v=>query('delete',v),add:(v,k)=>query('add',v,k),put:(v,k)=>query('put',v,k)}
        }}
        setImmediate(()=>{
          if(aborted)return
          try{while(pending.length&&!aborted)pending.shift()();if(aborted)return;if(mode==='readwrite')saved.rows=rows;tx.oncomplete?.()}
          catch(error){tx.error=error;aborted=true;tx.onabort?.();tx.onerror?.()}
        })
        return tx
      }}
      request.result=db;if(fresh)request.onupgradeneeded?.();request.onsuccess?.()
    });return request
  }}
  return {api,state,databases}
}
function environment(){
  const storage=memory(),idb=indexedMemory(),win=new EventTarget()
  win.indexedDB=idb.api
  globalThis.window=win;globalThis.localStorage=storage;globalThis.sessionStorage=memory();globalThis.indexedDB=idb.api
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}})
  globalThis.document=Object.assign(new EventTarget(),{visibilityState:'visible'})
  storage.setItem('uta-webdav-v1',JSON.stringify({...config,password:undefined}))
  credentialValues=new Map([['webdav',config.password]])
  return {storage,idb}
}
const sha=async blob=>Buffer.from(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).toString('hex')
const xmlText=value=>String(value).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')

// 中文说明：原生桥等价内存 WebDAV。PUT 始终执行仅新增，DELETE 必须同时具备强版本和本机回执。
function dav(){
  const files=new Map(),staged=new Map(),calls=[],state={putFailure:null,readFailure:null,tag:'"strong"',deleteFailure:null},day=86400000
  let sequence=0
  const put=(name,blob,tag=state.tag,modified=new Date().toUTCString())=>files.set(name,{blob,etag:tag,modified})
  const transport={
    async begin(){const id=String(++sequence);staged.set(id,new Blob());return {id}},
    async append({id,data}){staged.set(id,new Blob([staged.get(id),Buffer.from(data,'base64')]))},
    async release({id}){staged.delete(id)},
    async digest({id}){return {sha256:await sha(staged.get(id))}},
    async addListener(){return {remove:async()=>{}}},
    async stat({name}){const file=files.get(name);return {exists:!!file,size:file?.blob.size??-1}},
    async upload({id,name}){
      calls.push({method:'PUT',name,ifNoneMatch:'*'})
      // 中文说明：保存客户端本次实际提交的字节，模拟服务端已接收而客户端仍观察到断网。
      state.lastPut=staged.get(id)
      if(files.has(name))throw Error('412 Precondition Failed')
      if(state.putFailure==='offline-before')throw Error('offline')
      if([412,507,503].includes(state.putFailure))throw Error(String(state.putFailure))
      put(name,staged.get(id))
      if(state.putFailure==='response-lost')throw Error('PUT response lost')
      return {attempts:1}
    },
    async directory(){
      calls.push({method:'PROPFIND'})
      const response=(name,file)=>`<d:response><d:href>${config.url+name}</d:href><d:propstat><d:prop><d:getetag>${xmlText(file.etag)}</d:getetag><d:getcontentlength>${file.blob.size}</d:getcontentlength><d:getlastmodified>${file.modified}</d:getlastmodified></d:prop></d:propstat></d:response>`
      return {xml:`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${config.url}</d:href></d:response>${[...files].map(([n,f])=>response(n,f)).join('')}</d:multistatus>`}
    },
    async download({name}){
      calls.push({method:'GET',name});const file=files.get(name);if(!file)throw Error('404')
      const {id}=await transport.begin();staged.set(id,file.blob)
      if(state.readFailure==='sha')staged.set(id,new Blob(['x'.repeat(file.blob.size)]))
      return {id,size:file.blob.size+(state.readFailure==='size'?1:0),etag:file.etag}
    },
    // 原 offset+256*1024-1 对不足一块的小文件不会真的截断；按当前实际块长注入丢字节。
    async read({id,offset}){const blob=staged.get(id),part=blob.slice(offset,Math.min(offset+256*1024,blob.size)-(state.readFailure==='truncated'?1:0));return {data:Buffer.from(await part.arrayBuffer()).toString('base64')}},
    async pruneSnapshot({name,etag,owner,sha256}){
      calls.push({method:'DELETE',name,ifMatch:etag})
      assert.match(etag,/^"/);assert.ok(name.includes(owner));assert.equal(sha256,await sha(files.get(name).blob))
      if(state.deleteFailure&&calls.filter(c=>c.method==='DELETE').length===2)throw Error(state.deleteFailure)
      assert.equal(etag,files.get(name).etag);files.delete(name);return {}
    },
  }
  native=transport
  return {files,staged,calls,state,put,transport,day}
}
const backup=(songs=[song('local-original')],state=blank())=>({songs,state,extras:{profile:{nickname:'合成'},chats:[],ai:{base_url:'',model:''}},avatar:null})
const snapshot=data=>createCloudBackup(createLearningBackup([],data.state),{...data.extras,catalog:{version:2,songs:data.songs.map(({audioBlob,isLocal,...rest})=>({...rest,audio:null}))}},null)
const puts=server=>server.calls.filter(call=>call.method==='PUT')
const deletes=server=>server.calls.filter(call=>call.method==='DELETE')

// S4 隔离环境沿用真实上传、回读、自动清理与下载，所有图片都是无个人信息的合成字节。
const {cloudSpace}=await import('../src/lib/cloudHistory.js')
const {gzipSync,gunzipSync}=await import('node:zlib')
function compactFixture(){
  const {storage}=environment(),server=dav(),settings={...config,compact:true,autoPrune:false}
  const data=backup()
  const cover='data:image/jpeg;base64,'+Buffer.alloc(82000,9).toString('base64')
  data.songs[0].artworkUrl=cover
  data.state.artworkOverrides['local-original']={artworkUrl:cover}
  data.avatar=new Blob([Buffer.alloc(16500,17)],{type:'image/gif'})
  data.extras.profile.avatarStored=true
  const save=()=>storage.setItem('uta-webdav-v1',JSON.stringify({...settings,password:undefined}))
  save()
  const run=async()=>{
    sync.queueCloudEdit(settings,storage)
    return syncClient(settings,async()=>data)
  }
  return {storage,server,settings,data,save,run}
}
test('S4 重复封面只传一次，修改进度只上传小快照，独立附件可还原',async()=>{
  const {storage,server,data,settings,run}=compactFixture()
  const first=await run()
  assert.match(first.uploaded,/^UTA4-/)
  assert.equal(puts(server).length,4)
  assert.equal(puts(server).at(-1).name,first.uploaded)
  data.state.progress.learnedBySong['local-original']=[0]
  data.extras.syncV2=captureMerge(data.songs,data.state.progress,storage)
  const second=await run()
  assert.equal(puts(server).length,5)
  assert.equal(puts(server).at(-1).name,second.uploaded)
  assert.ok(second.transfer.uploadedBytes<2048)
  const files=await webDavList(settings)
  assert.equal(files.length,2)
  const sizes=cloudSpace(files)
  assert.equal(sizes.cover,82000)
  assert.equal(sizes.avatar,16500)
  assert.equal(sizes.total,[...server.files.values()].reduce((n,f)=>n+f.blob.size,0))
  assert.equal(historyPlan(files,settings,storage).verified.length,2)
  const blob=await webDavDownload(settings,second.uploaded)
  assert.equal(blob.size,second.transfer.uploadedBytes)
  const preview=await inspectCloudBackup(blob)
  assert.deepEqual(preview.manifest.progress.learnedBySong,data.state.progress.learnedBySong)
  assert.deepEqual(preview.manifest.artworkOverrides,data.state.artworkOverrides)
  assert.deepEqual(preview.extras.syncV2,data.extras.syncV2)
  assert.equal(preview.manifest.songs[0].artworkUrl,data.songs[0].artworkUrl)
  assert.equal(await sha(preview.avatar),await sha(data.avatar))
  assert.equal(preview.avatar.type,data.avatar.type)
  assert.equal(server.staged.size,0)
})
test('S4 修改歌词只替换目录，改头像只新增头像，旧快照仍可读',async()=>{
  const {server,data,settings,run}=compactFixture()
  const first=await run()
  data.songs[0].lines[0].translation='新的翻译'
  await run()
  assert.match(puts(server)[4].name,/^_uta-catalog-/)
  data.avatar=new Blob(['new'],{type:'image/png'})
  const last=await run()
  assert.equal(puts(server).length,8)
  assert.match(puts(server)[6].name,/^_uta-avatar-/)
  const open=async name=>inspectCloudBackup(await webDavDownload(settings,name))
  assert.equal((await open(first.uploaded)).manifest.songs[0].lines[0].translation,'')
  assert.equal((await open(last.uploaded)).manifest.songs[0].lines[0].translation,'新的翻译')
})
// 已保存的旧配置没有格式字段，第一次同步就使用精简快照；手动关闭后继续写 v3。
test('支持压缩的设备缺省写精简，显式关闭恢复兼容，传输区分主文件与附件',async()=>{
  const {server,settings,run,save}=compactFixture()
  delete settings.compact
  save()
  const first=await run()
  assert.match(first.uploaded,/^UTA4-/)
  assert.equal(first.transfer.snapshotBytes,server.files.get(first.uploaded).blob.size)
  assert.ok(first.transfer.uploadedBytes>first.transfer.snapshotBytes)
  settings.compact=false;save()
  const old=await run()
  assert.match(old.uploaded,/^UTA-/)
  assert.equal(old.transfer.snapshotBytes,server.files.get(old.uploaded).blob.size)
})
test('S4 切换格式无内容变动仍提交，自动清理保留两种格式最后一份',async()=>{
  const {server,settings,save,run,storage}=compactFixture()
  settings.compact=false;save()
  const legacy=await run()
  assert.match(legacy.uploaded,/^UTA-/)
  server.files.get(legacy.uploaded).modified=new Date(Date.now()-60*server.day).toUTCString()
  settings.compact=true;settings.autoPrune=true;save()
  const packed=await run()
  assert.match(packed.uploaded,/^UTA4-/)
  server.files.get(packed.uploaded).modified=new Date(Date.now()-50*server.day).toUTCString()
  assert.equal((await run()).uploaded,undefined)
  settings.compact=false;save()
  const back=await run()
  assert.match(back.uploaded,/^UTA-/)
  assert.deepEqual(deletes(server).map(x=>x.name),[legacy.uploaded])
  assert.equal(historyPlan(await webDavList(settings),settings,storage).verified.length,2)
  for(const name of [back.uploaded,packed.uploaded])assert.ok((await inspectCloudBackup(await webDavDownload(settings,name))).cloudCatalog)
})
for(const fault of ['missing','corrupt','wrong-size','bad-gzip','unsafe-ref'])test('S4 拒绝损坏或缺失附件 '+fault,async()=>{
  const {server,settings,run}=compactFixture()
  const {uploaded}=await run()
  const name=puts(server).find(x=>x.name.startsWith('_uta-cover-')).name
  if(fault==='missing')server.files.delete(name)
  if(fault==='corrupt'||fault==='wrong-size')server.put(name,new Blob([Buffer.alloc(fault==='corrupt'?82000:11,6)]),'"changed"')
  if(fault==='bad-gzip')server.put(uploaded,server.files.get(uploaded).blob.slice(0,-1))
  if(fault==='unsafe-ref'){
    const root=JSON.parse(gunzipSync(await server.files.get(uploaded).blob.arrayBuffer()))
    root.catalog.sha256='../outside'
    server.put(uploaded,new Blob([gzipSync(JSON.stringify(root))]))
  }
  await assert.rejects(webDavDownload(settings,uploaded))
  assert.equal(server.calls.some(c=>c.name?.includes('..')),false)
  assert.equal(server.staged.size,0)
  assert.equal(deletes(server).length,0)
})
test('S4 附件上传失败不提交快照，重试仅补传缺件',async()=>{
  const {server,run}=compactFixture(),send=server.transport.upload
  server.transport.upload=opts=>{
    if(opts.name.startsWith('_uta-catalog-'))throw Error('offline')
    return send(opts)
  }
  await assert.rejects(run(),/offline/)
  assert.equal(puts(server).some(x=>x.name.endsWith('.uta-backup')),false)
  server.transport.upload=send
  await run()
  assert.equal(puts(server).filter(x=>x.name.startsWith('_uta-cover-')).length,1)
  assert.equal(server.staged.size,0)
})

for(const failure of ['response-lost','offline-before'])test(`上传异常 ${failure}：重查同名快照，回执验证前保留 outbox`,async()=>{
  const {storage}=environment(),server=dav(),data=backup()
  sync.queueCloudEdit(config,storage);const revision=storage.getItem(sync.REVISION)
  server.state.putFailure=failure
  await assert.rejects(syncClient(config,async()=>data),/lost|offline/)
  const [[name,receipt]]=Object.entries(receipts(config,storage))
  assert.equal(receipt.verified,false);assert.equal(sync.readSyncState(config).uploaded,undefined)
  assert.equal(sync.readSyncState(config).outbox.revision,revision)
  assert.equal(server.staged.size,0)
  // 中文说明：断网发生在服务端落盘后但客户端未收到回应，冷启动只剩持久回执。
  // 原 snapshot(data) 会重新生成时间头，导致测试注入不同摘要；必须使用同一次上传字节。
  if(failure==='offline-before')server.put(name,server.state.lastPut)
  server.state.putFailure=null
  await syncClient(config,async()=>data)
  assert.equal(puts(server).length,1);assert.equal(receipts(config,storage)[name].verified,true)
  assert.equal(sync.readSyncState(config).uploaded,name);assert.equal(sync.readSyncState(config).revision,revision)
  assert.equal(sync.readSyncState(config).outbox,null);assert.equal(deletes(server).length,0)
  assert.equal(server.staged.size,0)
})

test('回应丢失期间又有本机编辑：原快照仅确认原修订，新编辑另传且不覆盖同名文件',async()=>{
  const {storage}=environment(),server=dav(),data=backup()
  sync.queueCloudEdit(config,storage);const firstRevision=storage.getItem(sync.REVISION)
  server.state.putFailure='response-lost'
  await assert.rejects(syncClient(config,async()=>data),/lost/)
  const [firstName]=Object.keys(receipts(config,storage)),originalBlob=server.files.get(firstName).blob
  data.state.progress.learnedBySong[data.songs[0].id]=[0]
  sync.queueCloudEdit(config,storage);const secondRevision=storage.getItem(sync.REVISION)
  server.state.putFailure=null
  await syncClient(config,async()=>data)
  assert.equal(puts(server).length,2);assert.notEqual(puts(server)[0].name,puts(server)[1].name)
  assert.equal(server.files.get(firstName).blob,originalBlob)
  assert.equal(receipts(config,storage)[firstName].revision,undefined)
  assert.equal(receipts(config,storage)[firstName].verified,true)
  assert.notEqual(firstRevision,secondRevision);assert.equal(sync.readSyncState(config).revision,secondRevision)
  assert.equal(sync.readSyncState(config).outbox,null)
})

for(const failure of ['sha','size','truncated'])test(`回读 ${failure}：不提交上传游标，不授权清理，保留待传`,async()=>{
  const {storage}=environment(),server=dav()
  sync.queueCloudEdit(config,storage);server.state.readFailure=failure
  await assert.rejects(syncClient(config,async()=>backup()),/校验|完整/)
  const state=sync.readSyncState(config),all=receipts(config,storage)
  assert.equal(state.uploaded,undefined);assert.equal(state.revision,undefined);assert.ok(state.outbox)
  assert.equal(state.outcome,'failed');assert.equal(Object.values(all)[0].verified,false)
  assert.equal(historyPlan(await webDavList(config),config,storage).remove.length,0)
  assert.equal(deletes(server).length,0);assert.equal(server.staged.size,0)
  assert.doesNotMatch(JSON.stringify(state),/synthetic-webdav-password|忘れない/)
  if(failure==='sha'){
    // 中文说明：重试发现同名文件摘要仍错时隔离原件；只推进“已检查”，不能确认上传或清理原件。
    await syncClient(config,async()=>backup(),{reviewOnly:true})
    assert.equal(receipts(config,storage)[Object.keys(all)[0]].quarantined,true)
    assert.equal(sync.readSyncState(config).uploaded,undefined)
    assert.equal(puts(server).length,1);assert.equal(deletes(server).length,0)
  }
})

test('回应丢失后回执大小与实际文件不符：重查失败仍保留待传，零清理授权',async()=>{
  const {storage}=environment(),server=dav()
  sync.queueCloudEdit(config,storage);server.state.putFailure='response-lost'
  await assert.rejects(syncClient(config,async()=>backup()),/lost/)
  const [[name,receipt]]=Object.entries(receipts(config,storage))
  remember(config,storage,name,{...receipt,size:receipt.size+1})
  server.state.putFailure=null
  await assert.rejects(syncClient(config,async()=>backup()),/不完整/)
  assert.equal(puts(server).length,1);assert.equal(sync.readSyncState(config).uploaded,undefined)
  assert.ok(sync.readSyncState(config).outbox);assert.equal(receipts(config,storage)[name].verified,false)
  assert.equal(await cleanHistory(config,()=>true),0);assert.equal(deletes(server).length,0)
})

test('超过 256 KiB 的真实快照第二块截断：拒绝拼接，始终释放桥接临时文件',async()=>{
  environment();const server=dav(),data=backup()
  data.state.progress.meaningOverrides.padding='合成'.repeat(90000)
  const blob=snapshot(data);assert.ok(blob.size>256*1024)
  server.put('UTA-large.uta-backup',blob)
  const originalRead=server.transport.read;const offsets=[]
  server.transport.read=async args=>{offsets.push(args.offset);if(args.offset)server.state.readFailure='truncated';return originalRead(args)}
  await assert.rejects(webDavDownload(config,'UTA-large.uta-backup',undefined,{snapshot:true,sha256:await sha(blob)}),/下载不完整/)
  assert.deepEqual(offsets,[0,256*1024]);assert.equal(server.staged.size,0)
})

// 中文说明：直接运行真实自动同步组件，虚拟计时器避免真实等待，并验证退避跨重新挂载保留。
async function autoHarness({paused=false,create=async()=>backup()}={}){
  const timers=new Map(),refs=[];let index=0,cleanup,now=100000
  const source=fs.readFileSync(new URL('../src/components/WebDavAutoSync.jsx',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'')
  const inject={useRef:()=>refs[index++]??=( {current:null}),useEffect:fn=>{cleanup=fn()},
    ...await import('../src/lib/webDav.js'),...sync,syncClient,window,document,navigator,localStorage,
    Date:{now:()=>now},setTimeout:(fn,ms)=>{const id={};timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id)}
  // 中文说明：旧实现注释中也有同名导出，须替换所有匹配，保留实际组件本体执行。
  // 原 source.replace('export default function','function') 只替换到注释里的第一处。
  const Component=new Function(...Object.keys(inject),source.replaceAll('export default function','function')+'\nreturn WebDavAutoSync;')(...Object.values(inject))
  Component({paused,onCreateBackup:create,onNotice(){}})
  return {timers,unmount:()=>cleanup?.(),async tick(){const timer=[...timers.values()].at(-1);assert.ok(timer);now+=timer.ms;timers.clear();await timer.fn();await new Promise(resolve=>setImmediate(resolve))}}
}
for(const status of [412,507,503])test(`PUT ${status}：安全失败保留队列，自动同步持久退避`,async()=>{
  const {storage}=environment(),server=dav();server.state.putFailure=status
  credentialValues.set('webdav',config.password);sync.queueCloudEdit(config,storage)
  const before=clone(sync.readSyncState(config).outbox)
  const ui=await autoHarness()
  try{
    await ui.tick();let state=sync.readSyncState(config)
    assert.deepEqual(state.outbox,before);assert.equal(state.uploaded,undefined);assert.equal(state.retry.failures,1)
    assert.equal([...ui.timers.values()].at(-1).ms,30000)
    await ui.tick();state=sync.readSyncState(config)
    assert.equal(state.retry.failures,2);assert.equal([...ui.timers.values()].at(-1).ms,60000)
    assert.equal(server.files.size,0);assert.equal(deletes(server).length,0)
  }finally{ui.unmount()}
  const reopened=await autoHarness()
  try{assert.equal(sync.readSyncState(config).retry.failures,2);assert.ok([...reopened.timers.values()][0].ms>0)}finally{reopened.unmount()}
})

for(const tag of ['W/"weak"',''])test(`版本降级 ${tag||'无 ETag'}：备份列表下载正常，零 DELETE`,async()=>{
  const {storage}=environment(),server=dav();server.state.tag=tag
  const data=backup();sync.queueCloudEdit(config,storage)
  await syncClient(config,async()=>data)
  const files=await webDavList(config),receipt=receipts(config,storage)[files[0].name]
  assert.equal(files[0].etag,tag);assert.equal(receipt.verified,true)
  const blob=await webDavDownload(config,files[0].name,undefined,{snapshot:true,sha256:receipt.sha256})
  assert.equal((await inspectCloudBackup(blob)).manifest.songs[0].id,data.songs[0].id)
  // 中文说明：放入多份本来可清理的强版本旧快照，避免“只有一份”使零删除断言空通过。
  for(const age of [35,36,37,38]){
    const time=new Date(Date.now()-age*server.day),name=`UTA-${time.toISOString().replace(/[:.]/g,'-')}-${ownerId(storage)}-000000${age}.uta-backup`,etag='"old-'+age+'"'
    server.put(name,blob,etag,time.toUTCString())
    remember(config,storage,name,{verified:true,size:blob.size,sha256:await sha(blob),etag})
  }
  const plan=historyPlan(await webDavList(config),config,storage)
  assert.equal(plan.verified.length,4);assert.equal(plan.safe,false);assert.equal(plan.remove.length,0)
  assert.equal(await cleanHistory(config,()=>true),0);assert.equal(deletes(server).length,0)
})

async function historyFixture(){
  const {storage}=environment(),server=dav(),owner=ownerId(storage,true),blob=snapshot(backup()),now=Date.now()
  const add=async(age,source=owner,suffix=age)=>{
    const time=new Date(now-age*server.day),name=`UTA-${time.toISOString().replace(/[:.]/g,'-')}-${source}-${String(suffix).padStart(8,'0')}.uta-backup`
    server.put(name,blob,'"'+suffix+'"',time.toUTCString())
    remember(config,storage,name,{verified:true,size:blob.size,sha256:await sha(blob),etag:'"'+suffix+'"'})
    return name
  }
  for(const age of [0,35,36,37,38])await add(age)
  const others=[await add(40,'w'+'1'.repeat(32),40),await add(41,'a'+'2'.repeat(32),41),'UTA-legacy.uta-backup','_uta-audio-'+ 'a'.repeat(64)+'.bin','_uta-song-'+ 'b'.repeat(64)+'.uta-backup']
  for(const name of others.slice(2))server.put(name,blob)
  return {storage,server,others}
}
// 坚果云只替换内存传输，不访问真实服务器。强版本仍须走原 mock 的 If-Match 分支。
for(const scenario of ['off','on','pin','revoked','stale','partial','strong','wrong-host']){
  test('坚果云上传后自动清理及目录确认 '+scenario,async()=>{
    const {storage}=environment(),server=dav()
    const value={...config,url:scenario==='wrong-host'?'https://dav.jianguoyun.com.example.org/test/':'https://dav.jianguoyun.com/test/',nutstorePrune:scenario!=='off'}
    const save=c=>storage.setItem('uta-webdav-v1',JSON.stringify({...c,password:undefined}))
    save(value)
    const directory=server.transport.directory,strict=server.transport.pruneSnapshot
    server.transport.directory=async()=>({xml:(await directory()).xml.replaceAll(config.url,value.url)})
    if(scenario!=='strong')server.state.tag='abc_123-xyz'
    const deleted=[]
    server.transport.pruneSnapshot=async request=>{
      if(scenario==='strong'){assert.equal(request.bare,false);return strict(request)}
      assert.ok(['on','partial','stale','revoked','pin'].includes(scenario))
      const {name,etag,listed,bare,size,sha256}=request
      assert.equal(bare,true);assert.equal(etag,listed)
      assert.equal(etag,server.files.get(name).etag)
      assert.equal(size,server.files.get(name).blob.size)
      assert.equal(sha256,await sha(server.files.get(name).blob))
      if(scenario==='partial'&&deleted.length===1)throw Error('offline')
      deleted.push(name)
      if(scenario==='revoked')save({...value,nutstorePrune:false})
      if(scenario!=='stale')server.files.delete(name)
    }
    const names=[]
    for(let i=0;i<4;i++){
      const current={...value,autoPrune:i===3}
      save(current);sync.queueCloudEdit(current,storage)
      const result=await syncClient(current,async()=>backup([song('local-jgy-'+i)]),{automatic:true})
      assert.ok(result.uploaded)
      names.push(result.uploaded)
      if(i<3)server.files.get(result.uploaded).modified=new Date(Date.now()-(40-i)*server.day).toUTCString()
      if(scenario==='pin'&&i===1)remember(value,storage,names[1],{...receipts(value,storage)[names[1]],pinned:true})
    }
    const note=sync.readSyncState(value).lastPrune.note
    assert.ok(server.files.has(names[3]))
    if(scenario==='strong'){assert.equal(deletes(server).length,3);return}
    if(['off','wrong-host'].includes(scenario)){assert.equal(deleted.length,0);assert.match(note,/暂停/)}
    if(scenario==='on'){assert.equal(server.files.size,1);assert.match(note,/已清理 3 份/)}
    if(scenario==='pin'){assert.ok(server.files.has(names[1]));assert.equal(deleted.length,2)}
    if(scenario==='stale'){assert.equal(deleted.length,1);assert.ok(receipts(value,storage)[deleted[0]]);assert.doesNotMatch(note,/已清理/)}
    if(['partial','revoked'].includes(scenario)){assert.equal(deleted.length,1);assert.match(note,/已清理 1 份.*暂停/)}
  })
}
// 模拟 30 份本机和 28 份他端快照，走真实 cleanHistory / webDavList / pruneRemote，不连网。
for(const scenario of ['all','disabled','change','auto']){
  test('坚果云缺省设置和完整清理 '+scenario,async()=>{
    const {storage}=environment(),server=dav(),owner=ownerId(storage,true)
    const c={...config,url:'https://dav.jianguoyun.com/dav/history/',keepRecent:10}
    if(scenario==='disabled')c.nutstorePrune=false
    storage.setItem('uta-webdav-v1',JSON.stringify({...c,password:undefined}))
    const blob=snapshot(backup()),sha256=await sha(blob),names=[]
    for(let i=0;i<58;i++){
      const time=new Date(Date.now()-i*server.day),source=i<30?owner:'w'+'1'.repeat(32)
      const name='UTA-'+time.toISOString().replace(/[:.]/g,'-')+'-'+source+'-00000000.uta-backup'
      const etag='bare'+i
      names.push(name)
      server.put(name,blob,etag,time.toUTCString())
      if(i<30)remember(c,storage,name,{verified:true,size:blob.size,etag,sha256})
    }
    const directory=server.transport.directory,removed=[]
    server.transport.directory=async()=>({xml:(await directory()).xml.replaceAll(config.url,c.url)})
    server.transport.pruneSnapshot=async request=>{
      assert.equal(request.config.nutstorePrune,true)
      assert.equal(request.bare,true)
      assert.equal(request.sha256,sha256)
      assert.equal(request.name,names[10+removed.length])
      removed.push(request.name);server.files.delete(request.name)
      if(scenario==='change'&&removed.length===11)server.files.get(names[28]).etag='changed'
    }
    const plan=historyPlan(await webDavList(c),c,storage)
    if(scenario==='disabled'){assert.equal(plan.remove.length,0);return}
    assert.equal(plan.remove.length,20)
    const counts=[]
    const run=()=>cleanHistory(c,()=>true,scenario==='auto'?undefined:plan.remove,undefined,undefined,n=>counts.push(n))
    if(scenario==='change'){
      await assert.rejects(run(),/变化/)
      assert.equal(removed.length,11)
      assert.equal(counts.at(-1),11)
    }else{
      const n=scenario==='auto'?10:20
      assert.equal(await run(),n)
      assert.equal(counts.at(-1),n)
      assert.deepEqual([...server.files.keys()],[...names.slice(0,10),...names.slice(10+n)])
    }
  })
}
// 他端手选使用相同的合成原生桥。只校验主文件，禁止跟随音频、目录、头像等附件引用。
function otherFixture(nutstore=false){
  const {storage}=environment(),server=dav(),owner=ownerId(storage,true)
  const c=nutstore?{...config,url:'https://dav.jianguoyun.com/dav/demo/'}:config
  storage.setItem('uta-webdav-v1',JSON.stringify({...c,password:undefined}))
  const directory=server.transport.directory
  server.transport.directory=async()=>({xml:(await directory()).xml.replaceAll(config.url,c.url)})
  const blob=snapshot(backup()),gzip=new Blob([gzipSync('{"version":4}')])
  const stamp='2026-12-24T12-00-00-000Z-',android='a'+'d'.repeat(32),windows='w'+'e'.repeat(32)
  const add=(id,i,compact=false)=>{
    const name=(compact?'UTA4-':'UTA-')+stamp+(id?id+'-':'')+'0000000'+i+'.uta-backup'
    server.put(name,compact?gzip:blob,nutstore?'bare'+i:'"strong'+i+'"')
    return name
  }
  const names=[add('',0),add('',1),add(android,2),add(windows,3,true),add(owner,4)]
  const audio='_uta-audio-'+'a'.repeat(64)+'.bin'
  server.put(audio,blob)
  server.put('UTA-arbitrary.uta-backup',blob)
  const list=async()=>externalCandidates(await webDavList(c,false),owner)
  const pick=async ids=>{const files=await list();return ids.map(i=>files.find(f=>f.name===names[i]))}
  const removed=[]
  server.transport.deleteSelectedSnapshot=async req=>{
    assert.equal(req.name,req.confirmedName)
    assert.ok(names.slice(0,4).includes(req.name))
    assert.equal(req.bare,nutstore)
    const item=server.files.get(req.name)
    assert.equal(req.etag,item.etag)
    assert.equal(req.size,item.blob.size)
    assert.equal(req.sha256,await sha(item.blob))
    removed.push(req.name)
    server.files.delete(req.name)
  }
  const run=(files,args)=>deleteSelectedHistory(c,files,{owner,confirmed:true,...args})
  return {storage,c,owner,server,removed,names,audio,pick,run,list}
}
for(const bare of [false,true])test('手选旧版、安卓和 Windows，默认轮换不接管，音频零读取 '+bare,async()=>{
  const {storage,c,server,removed,names,audio,pick,run,list}=otherFixture(bare)
  assert.equal((await list()).length,4)
  assert.equal(historyPlan(await webDavList(c,false),c,storage).remove.length,0)
  await run(await pick([0]))
  assert.equal(server.files.has(names[1]),true)
  await run(await pick([2]))
  await run(await pick([3]))
  assert.deepEqual(removed,[names[0],names[2],names[3]])
  assert.equal(server.staged.size,0)
  assert.equal(server.calls.some(x=>x.name===audio),false)
  assert.ok(server.files.has(audio)&&server.files.has(names[4]))
  assert.deepEqual(receipts(c,storage),{})
})
test('手选同来源多份，逐份确认后才计数',async()=>{
  const {run,pick,removed,names}=otherFixture()
  const counts=[]
  await run(await pick([0,1]),{progress:n=>counts.push(n)})
  assert.deepEqual(removed,names.slice(0,2))
  assert.deepEqual(counts,[1,2])
})
for(const fault of ['cancel','local','arbitrary','attachment','mixed','duplicate','account','pending','changed','header','missing','weak','revoked','receipt']){
  test('他端手选拒绝越权或不稳定的文件 '+fault,async()=>{
    const {storage,c,server,names,audio,pick,run,removed}=otherFixture(true)
    let [f]=await pick([0]),batch=[f],opts={}
    if(fault==='cancel')opts.confirmed=false
    if(fault==='local')f.name=names[4]
    if(fault==='attachment')f.name=audio
    if(fault==='arbitrary')f.name='UTA-arbitrary.uta-backup'
    if(fault==='mixed')batch=await pick([0,2])
    if(fault==='duplicate')batch.push(f)
    if(fault==='account')storage.setItem('uta-webdav-v1',JSON.stringify({...c,username:'changed'}))
    if(fault==='pending')sync.recordSync(c,{pending:{key:sync.fileKey(f)}},'pending',storage)
    if(fault==='receipt')remember(c,storage,f.name,{pinned:true})
    if(fault==='changed')server.files.get(f.name).etag='new'
    if(fault==='header')server.files.get(f.name).blob=new Blob([new Uint8Array(f.size)])
    if(fault==='missing'||fault==='weak')server.files.get(f.name).etag=f.etag=fault==='weak'?'W/"weak"':''
    if(fault==='revoked')storage.setItem('uta-webdav-v1',JSON.stringify({...c,nutstorePrune:false}))
    await assert.rejects(run(batch,opts))
    assert.equal(removed.length,0)
    assert.equal(server.staged.size,0)
  })
}
test('手选首份成功后剩余项变化或目录未确认则停止',async()=>{
  for(const stale of [false,true]){
    const {server,pick,run,names,removed}=otherFixture()
    const original=server.transport.deleteSelectedSnapshot
    let count=0
    server.transport.deleteSelectedSnapshot=async req=>{
      if(!stale)await original(req)
      server.files.get(names[1]).etag='"replacement"'
    }
    await assert.rejects(run(await pick([0,1]),{progress:n=>{count=n}}))
    assert.equal(count,stale?0:1)
    assert.equal(removed.length,count)
    assert.ok(server.files.has(names[1]))
  }
})
// 目录属性可能分多个状态块返回。遇到两个成功但冲突的版本要停止清理。
test('WebDAV 忽略失败属性占位，拒绝冲突版本',async()=>{
  const {storage,server}=await historyFixture(),list=server.transport.directory
  for(const code of [404,200]){
    server.transport.directory=async()=>({xml:(await list()).xml.replaceAll('<d:propstat>',
      '<d:propstat><d:prop><d:getetag>"stale"</d:getetag></d:prop><d:status>HTTP/1.1 '+code+' status</d:status></d:propstat><d:propstat><d:status>HTTP/1.1 200 OK</d:status>')})
    const plan=historyPlan(await webDavList(config),config,storage)
    assert.equal(plan.safe,code===404)
    assert.equal(plan.remove.length,code===404?4:0)
  }
})
// 真实上传路径覆盖自动清理开关、目录不带引号和回读仍带引号的组合。
test('自动上传后只在明确开启时使用原始强版本清理',async()=>{
  for(const autoPrune of [false,true]){
    const value={...config,autoPrune}, {storage}=environment(),server=dav()
    storage.setItem('uta-webdav-v1',JSON.stringify({...value,password:undefined}))
    const list=server.transport.directory
    server.transport.directory=async()=>({xml:(await list()).xml.replaceAll('&quot;','')})
    for(let i=0;i<2;i++){
      sync.queueCloudEdit(value,storage)
      const result=await syncClient(value,async()=>backup([song('local-test-'+i)]),{automatic:true})
      assert.ok(result.uploaded)
      // 使测试不依赖午夜跨天，也避免随机同毫秒排序。
      server.files.get(result.uploaded).modified=new Date(Date.now()-40*server.day).toUTCString()
    }
    assert.equal(deletes(server).length,autoPrune?1:0)
    if(autoPrune)assert.equal(deletes(server)[0].ifMatch,'"strong"')
  }
})
// 用完整同步流程覆盖目录格式与回读不一致的情况，模拟服务不会访问真实云盘。
test('目录省略引号时以已回读的强版本做条件清理，仍保留其他来源',async()=>{
  const {storage,server,others}=await historyFixture()
  const list=server.transport.directory
  server.transport.directory=async()=>({xml:(await list()).xml.replaceAll('&quot;','')})
  const files=await webDavList(config),plan=historyPlan(files,config,storage)
  assert.equal(plan.verified.length,5)
  assert.match(plan.versionInfo,/目录：无引号.*上传回读：强版本/)
  assert.doesNotMatch(plan.versionInfo,/\.uta-backup|https:|synthetic/)
  assert.equal(await cleanHistory(config,()=>true,plan.remove),4)
  assert.deepEqual(deletes(server).map(d=>d.ifMatch),['"35"','"36"','"37"','"38"'])
  for(const name of others)assert.ok(server.files.has(name))
})
for(const [tag,reason] of [['',/目录.*未提供/],['W/"weak"',/目录.*弱/],['bare',/回读.*格式/]])test('清理暂停仍确认上传并记录原因 '+tag,async()=>{
  const {storage}=environment(),server=dav()
  server.state.tag=tag
  sync.queueCloudEdit(config,storage)
  const result=await syncClient(config,async()=>backup(),{automatic:true})
  assert.ok(result.uploaded)
  assert.match(result.message,reason)
  const state=sync.readSyncState(config)
  assert.equal(state.outcome,'success')
  assert.match(state.log[0].message,reason)
  assert.equal(deletes(server).length,0)
})
test('只读复核找回缺失强版本，不触发上传或删除，保留本机标记',async()=>{
  const {storage,server}=await historyFixture()
  const files=await webDavList(config),name=historyPlan(files,config,storage).latest.name
  remember(config,storage,name,{...receipts(config,storage)[name],etag:'',pinned:true})
  const plan=historyPlan(files,config,storage)
  assert.equal(plan.safe,false)
  assert.equal(plan.recheck.length,1)
  const result=await recheckHistory(config,plan.recheck)
  assert.equal(result.count,1)
  assert.equal(historyPlan(result.files,config,storage).safe,true)
  assert.equal(receipts(config,storage)[name].pinned,true)
  assert.equal(puts(server).length+deletes(server).length,0)
})
// 模拟复核的最后一份断网，确认前面已读的记录不会被部分授权。
test('复核五份中途失败保留整批原回执',async()=>{
  const {storage,server}=await historyFixture()
  const files=await webDavList(config)
  for(const f of historyPlan(files,config,storage).verified){
    remember(config,storage,f.name,{...receipts(config,storage)[f.name],etag:''})
  }
  const {recheck}=historyPlan(files,config,storage),before=receipts(config,storage)
  assert.equal(recheck.length,5)
  const get=server.transport.download
  server.transport.download=opts=>{
    if(opts.name===recheck[4].name)throw Error('offline')
    return get(opts)
  }
  await assert.rejects(recheckHistory(config,recheck),/offline/)
  assert.deepEqual(receipts(config,storage),before)
  assert.equal(puts(server).length+deletes(server).length,0)
})
for(const failure of ['sha','changed','weak','missing','different'])test('复核拒绝授权 '+failure,async()=>{
  const {storage,server}=await historyFixture()
  const files=await webDavList(config),name=historyPlan(files,config,storage).latest.name
  const old={...receipts(config,storage)[name],etag:''}
  remember(config,storage,name,old)
  const {recheck}=historyPlan(files,config,storage)
  if(failure==='sha')server.state.readFailure='sha'
  if(failure==='missing')remember(config,storage,name,null)
  const get=server.transport.download
  server.transport.download=async opts=>{
    const res=await get(opts)
    if(failure==='changed')server.files.get(name).etag='"other"'
    if(failure==='weak')res.etag='W/"weak"'
    if(failure==='different')res.etag='"different"'
    return res
  }
  await assert.rejects(recheckHistory(config,recheck))
  assert.equal(receipts(config,storage)[name]?.etag,failure==='missing'?undefined:'')
  assert.equal(puts(server).length+deletes(server).length,0)
})
for(const failure of ['412 Precondition Failed','offline'])test(`条件清理第二次 DELETE ${failure}：立即停批，刷新保留未删回执`,async()=>{
  const {storage,server,others}=await historyFixture()
  server.state.deleteFailure=failure
  const before=await webDavList(config),plan=historyPlan(before,config,storage)
  assert.equal(plan.remove.length,4)
  await assert.rejects(cleanHistory(config,()=>true,plan.remove),/412|offline/)
  const attempts=deletes(server);assert.equal(attempts.length,2)
  assert.equal(receipts(config,storage)[attempts[0].name],undefined)
  assert.ok(receipts(config,storage)[attempts[1].name]);assert.equal(server.files.has(attempts[1].name),true)
  for(const call of attempts)assert.match(call.ifMatch,/^"/)
  for(const name of others)assert.ok(server.files.has(name),name)
  const fresh=historyPlan(await webDavList(config),config,storage)
  assert.equal(fresh.remove.length,3);assert.equal(server.staged.size,0)
})

// 中文说明：以下用真实 IndexedDB 业务入口与真实二进制快照做新增/整份恢复；模拟层只负责事务与故障。
// 对比同一套资料的 v3 和精简快照，不用真实歌词、图片或音频。封面各 80 KiB。
test('S4 22 首合成歌曲仅进度变化时不重复发送图像和歌词',async()=>{
  const {data,settings,server,run}=compactFixture()
  const {createHash}=await import('node:crypto')
  data.state.artworkOverrides={}
  data.songs=Array.from({length:22},(_,i)=>{
    const item=song('local-example-'+i)
    item.artworkUrl='data:image/jpeg;base64,'+Buffer.alloc(80*1024,i+1).toString('base64')
    item.lines=Array.from({length:50},(_,id)=>({id,start:id*4,text:'サンプル'+i+'-'+id,translation:'模拟数据'+id}))
    data.state.annotations[item.id]=item.lines.map(({id})=>({id,tokens:Array.from({length:8},(_,index)=>({
      index,surface:'字',reading:'じ',dictionary_form:'字',part_of_speech:'名詞'
    }))}))
    data.state.sentenceExplanations[item.id]=Object.fromEntries(item.lines.map(({id,text})=>[id,{text,explanation:{
      meaning:createHash('sha256').update(text).digest('hex'),grammar:['模拟说明'],vocabulary:[]
    }}]))
    return item
  })
  const baseline=snapshot(data).size
  const first=await run(),n=puts(server).length
  data.state.progress.learnedBySong[data.songs[0].id]=[0]
  const next=await run()
  assert.equal(puts(server).length,n+1)
  assert.ok(next.transfer.uploadedBytes<baseline/5)
  assert.equal((await inspectCloudBackup(await webDavDownload(settings,next.uploaded))).manifest.songs.length,22)
  console.log('S4 模拟字节数',JSON.stringify({baseline,first:first.transfer.uploadedBytes,progress:next.transfer.uploadedBytes}))
})
for(const mode of ['add','replace'])test('S4 实际恢复入口保留同步语义 '+mode,async()=>{
  const f=await recoveryFixture(),cfg={...config,compact:true}
  f.data.state.sentenceExplanations[f.remote.id]={0:{text:'示例',explanation:{meaning:'测试',grammar:[],vocabulary:[]}}}
  await webDavUpload(cfg,f.data,'UTA4-synthetic.uta-backup')
  const inspection=await inspectCloudBackup(await webDavDownload(cfg,'UTA4-synthetic.uta-backup'))
  await restoreWithRecovery(inspection,{mode,androidRecovery:true})
  const ids=(await loadLocalSongs()).map(s=>s.id)
  assert.ok(ids.includes(f.remote.id))
  assert.equal(ids.includes(f.old.id),mode==='add')
  assert.deepEqual(await listSongTrash(),f.trash)
  assert.equal(JSON.parse(localStorage.getItem('uta-study-stats-v1')).totalMs,mode==='add'?15000:60000)
  assert.equal(await journal(),undefined)
})
test('S4 保留音频引用和来源，更新封面不重传已有音频',async()=>{
  const {data,settings,server,run}=compactFixture()
  Object.assign(data.songs[0],{lyricsOnly:false,audioBlob:new Blob(['placeholder'],{type:'audio/mpeg'}),audioName:'demo.mp3'})
  await run()
  data.songs[0].artworkUrl='data:image/jpeg;base64,YWJj'
  const result=await run()
  const inspection=await inspectCloudBackup(await webDavDownload(settings,result.uploaded))
  const loaded=inspection.manifest.songs[0]
  assert.equal(loaded.cloudAudio.origin,settings.url)
  assert.equal(loaded.cloudPending,true)
  assert.equal(loaded.cloudAudio.sha256,await sha(data.songs[0].audioBlob))
  assert.equal(loaded.artworkUrl,data.songs[0].artworkUrl)
  assert.equal(puts(server).filter(x=>x.name.startsWith('_uta-audio-')).length,1)
})
async function recoveryFixture(){
  const env=environment(),server=dav(),old=song('local-original'),remote=song('local-remote'),trashed=song('local-trash')
  // 中文说明：学习统计随真实恢复点保存，失败重启后必须逐字还原本机值。
  localStorage.setItem('uta-study-stats-v1',JSON.stringify({version:1,totalMs:15000,days:['2026-12-20']}))
  const state=blank();state.progress.learnedBySong[old.id]=[0]
  for(const [field,key] of Object.entries(BACKUP_STORAGE_KEYS))localStorage.setItem(key,JSON.stringify(state[field]))
  localStorage.setItem('uta-mastered-words-v1',JSON.stringify([word,{surface:'旧词',reading:'きゅうし',language:'ja'}]))
  localStorage.setItem('uta-ai-provider-v1',JSON.stringify({rememberKey:true,base_url:'https://127.0.0.1/ai',model:'synthetic'}))
  credentialValues.set('ai','synthetic-ai-key')
  await replaceLocalSongs([old])
  await saveSongTrash(packSongTrash(trashed,{...state,progress:{...state.progress,learnedBySong:{[trashed.id]:[0]}}}))
  const incoming=blank();incoming.progress.learnedBySong[remote.id]=[0]
  // 中文说明：保证导入确实会写入第二类学习存储，故障注入不会被“内容相同则略过”优化绕开。
  incoming.annotations[remote.id]=[{id:0,text:'忘れない',tokens:[{index:0,surface:'忘れない',reading:'ワスレナイ',dictionary_form:'忘れる'}]}]
  const data=backup([remote],incoming)
  // 中文说明：整份覆盖会写云端统计，日常追加须保持原统计。
  data.extras.studyStats={version:1,totalMs:60000,days:['2026-12-20','2026-12-21']}
  // 中文说明：真实 syncV2 扩展让整份恢复确实改写熟词集合，才能验证失败时恢复旧数组格式。
  const remoteStorage=memory()
  remoteStorage.setItem('uta-mastered-words-v1',JSON.stringify([{surface:'空',reading:'そら',dictionary_form:'空',language:'ja',meaning:'天空'}]))
  data.extras.syncV2=captureMerge([remote],incoming.progress,remoteStorage)
  const inspection=await inspectCloudBackup(snapshot(data))
  const before=new Map(env.storage.data),trash=await listSongTrash()
  return {...env,server,old,remote,trashed,state,data,inspection,before,trash}
}
const quota=()=>new DOMException('synthetic disk full','QuotaExceededError')
const assertOriginal=async f=>{
  assert.deepEqual(await loadLocalSongs(),[f.old])
  for(const [key,value] of f.before)assert.equal(localStorage.getItem(key),value,key)
  assert.deepEqual(await listSongTrash(),f.trash)
  assert.equal(localStorage.getItem('uta-mastered-words-v1'),f.before.get('uta-mastered-words-v1'))
  assert.equal(credentialValues.get('ai'),'synthetic-ai-key')
  assert.deepEqual(f.storage.data,f.before)
}

for(const mode of ['add','replace'])for(const reason of ['interrupted','quota'])test(`${mode} 写入中 ${reason}：保留恢复点，重启幂等回滚原库/进度/熟词/回收站`,async()=>{
  // 原 let fail=true,changed=false 未记录整份恢复期间实际发生的熟词改写。
  const f=await recoveryFixture();let fail=true,changed=false,wordsChanged=false
  // 中文说明：先成功改写歌曲事务，再在进度后续写入失败；持续配额故障使当场回滚无法完成。
  // 原简化故障表达式无法区分导入与回滚，下面按真实写入的歌曲编号注入。
  // f.idb.state.fault=event=>fail&&changed&&event.mode==='readwrite'&&event.database==='uta-local-song-library'?quota():null
  // 原仅在 annotations 写入失败，发生在整份恢复改写熟词之前；整份恢复改在后续资料写入处中断。
  // f.storage.fault=key=>{if(key===BACKUP_STORAGE_KEYS.annotations&&fail)throw reason==='quota'?quota():Error('synthetic interruption')}
  f.storage.fault=key=>{
    if(key===(mode==='replace'?'uta-local-profile-v1':BACKUP_STORAGE_KEYS.annotations)&&fail){
      wordsChanged=localStorage.getItem('uta-mastered-words-v1')!==f.before.get('uta-mastered-words-v1')
      throw reason==='quota'?quota():Error('synthetic interruption')
    }
  }
  // 原 observer 空计时器不参与故障模拟；事务本身已通过异步提交保持可观察性。
  // const observer=setInterval(()=>{},2147483647)
  // 中文说明：用事务故障钩子观察导入已经写入新歌，不替换 restoreWithRecovery 的实际调用链。
  f.idb.state.fault=event=>{
    if(event.database==='uta-local-song-library'&&event.mode==='readwrite'){
      if(event.operation==='put'&&event.value.id===f.remote.id){changed=true;return null}
      if(changed&&fail&&event.operation==='put'&&event.value.id===f.old.id)return quota()
    }
    return null
  }
  // 中文说明：必须同时出现导入失败和当场回滚失败，才能走启动恢复路径。
  await assert.rejects(restoreWithRecovery(f.inspection,{mode,androidRecovery:true}),error=>error.recoveryRequired===true)
  assert.equal(changed,true);assert.ok(await journal());assert.equal(puts(f.server).length,0)
  assert.equal(wordsChanged,mode==='replace')
  // 中文说明：恢复尚未完成时再次导入必须被拒绝，恢复点不能被替换。
  const point=await journal()
  // 中文说明：只有整份恢复保存该键，日常追加没有统计写入权限。
  assert.equal(point.before['uta-study-stats-v1'],mode==='replace'?f.before.get('uta-study-stats-v1'):undefined)
  assert.doesNotMatch(JSON.stringify(point),/synthetic-ai-key|synthetic-webdav-password|api_key|password/)
  await assert.rejects(restoreWithRecovery(f.inspection,{mode,androidRecovery:true}),/尚未恢复/)
  assert.deepEqual(await journal(),point)
  await assert.rejects(resumeCloudRecovery());assert.ok(await journal())
  fail=false;f.storage.fault=null;f.idb.state.fault=null
  assert.equal(await resumeCloudRecovery(),true);assert.equal(await resumeCloudRecovery(),false)
  await assertOriginal(f);assert.equal(await journal(),undefined)
  assert.equal(credentialValues.has('recovery'),false)
})

test('恢复点事务 QuotaExceededError：写前失败不触碰曲库，明文凭据不写入 journal',async()=>{
  const f=await recoveryFixture();let savedPoint
  f.idb.state.fault=event=>{
    if(event.database==='uta-cloud-recovery'&&event.operation==='add'){savedPoint=clone(event.value);return quota()}
    return null
  }
  await assert.rejects(restoreWithRecovery(f.inspection,{mode:'replace',androidRecovery:true}),/空间不足/)
  assert.ok(savedPoint);assert.doesNotMatch(JSON.stringify(savedPoint),/synthetic-ai-key|synthetic-webdav-password|api_key|password/)
  assert.equal(await journal(),undefined);assert.equal(credentialValues.has('recovery'),false)
  await assertOriginal(f)
})

test('恢复写入成功：释放恢复点与模拟密钥槽，增量导入保留熟词原始格式与回收站',async()=>{
  const f=await recoveryFixture()
  const result=await restoreWithRecovery(f.inspection,{mode:'add',androidRecovery:true})
  assert.equal(result.added,1);assert.deepEqual((await loadLocalSongs()).map(s=>s.id),[f.old.id,f.remote.id])
  // 中文说明：云端统计不能通过增量导歌覆盖本机统计。
  assert.equal(localStorage.getItem('uta-study-stats-v1'),f.before.get('uta-study-stats-v1'))
  assert.deepEqual(JSON.parse(localStorage.getItem(BACKUP_STORAGE_KEYS.progress)).learnedBySong,{[f.old.id]:[0],[f.remote.id]:[0]})
  assert.equal(localStorage.getItem('uta-mastered-words-v1'),f.before.get('uta-mastered-words-v1'))
  assert.deepEqual(await listSongTrash(),f.trash);assert.equal(await journal(),undefined)
  assert.equal((await restoreWithRecovery(f.inspection,{mode:'add',androidRecovery:true})).added,0)
})

test('整份恢复成功：接收 syncV2 熟词数组，保留独立回收站并释放恢复点和密钥槽',async()=>{
  const f=await recoveryFixture()
  await restoreWithRecovery(f.inspection,{mode:'replace',androidRecovery:true})
  // 中文说明：整份恢复成功后统计与云快照一致。
  assert.deepEqual(JSON.parse(localStorage.getItem('uta-study-stats-v1')),f.data.extras.studyStats)
  assert.deepEqual((await loadLocalSongs()).map(s=>s.id),[f.remote.id])
  const words=JSON.parse(localStorage.getItem('uta-mastered-words-v1'))
  assert.ok(Array.isArray(words));assert.equal(words.length,1);assert.equal(words[0].surface,'空')
  assert.deepEqual(await listSongTrash(),f.trash)
  assert.equal(await journal(),undefined);assert.equal(credentialValues.has('recovery'),false)
})

test('软删除后从真实活跃库生成上传快照，排除回收站记录与凭据',async()=>{
  const f=await recoveryFixture(),removed=song('local-soft-deleted')
  await replaceLocalSongs([f.old,removed])
  const entry=packSongTrash(removed,f.state)
  await moveSongToTrash(entry,{removeActive:async id=>replaceLocalSongs((await loadLocalSongs()).filter(s=>s.id!==id)),removeState:async()=>{}})
  const active=await loadLocalSongs()
  assert.deepEqual(active.map(s=>s.id),[f.old.id]);assert.equal((await listSongTrash()).length,2)
  // 同时检查清单和实际上传内容，避免快照夹带回收站数据。
  const extras=await collectCloudExtras(false)
  const data={songs:active,state:f.state,...extras}
  await syncClient(config,async()=>data)
  const name=sync.readSyncState(config).uploaded
  const inspection=await inspectCloudBackup(f.server.files.get(name).blob)
  assert.deepEqual(inspection.manifest.songs.map(s=>s.id),[f.old.id])
  assert.doesNotMatch(await f.server.files.get(name).blob.text(),/local-soft-deleted|local-trash|synthetic-ai-key|synthetic-webdav-password/)
})

test('恢复点事务提交前不开始写入，失败回滚完成前自动同步 paused 不发 PUT',async()=>{
  environment();const server=dav(),storage=localStorage
  let point,commit,prepared=false
  const store=async(action,value)=>{if(action==='begin'){await new Promise(resolve=>{commit=resolve});point=clone(value)}else if(action==='finish')point=null;return point}
  const pending=protectedImport(async prepare=>{await prepare({before:{},songs:null});prepared=true},{storage,store})
  await new Promise(resolve=>setImmediate(resolve));assert.equal(prepared,false)
  commit();await pending;assert.equal(prepared,true);assert.equal(point,null)
  const ui=await autoHarness({paused:true})
  try{await ui.tick();assert.equal(puts(server).length,0)}finally{ui.unmount()}
})

test('真实安卓启动入口等待恢复：失败只渲染重试页，完成后才挂载 App/自动上传',async()=>{
  environment();dav()
  const source=fs.readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'').replace(/^start\(\)/m,'')
  const {code}=await transformWithEsbuild(source,'phase4-main.jsx',{loader:'jsx',jsx:'transform',jsxFactory:'h',jsxFragment:'Fragment'})
  let rendered=[],resume
  const App=()=>null,inject={h,Fragment,Capacitor:{isNativePlatform:()=>true},document:{documentElement:{classList:{add(){}}},getElementById:()=>({})},window,
    createRoot:()=>({render:tree=>rendered.push(tree)}),StrictMode:Symbol('strict'),StartupBoundary:Symbol('boundary'),StartupReady:Symbol('ready'),App,
    resumeCloudRecovery:()=>new Promise((resolve,reject)=>{resume={resolve,reject}})}
  const start=new Function(...Object.keys(inject),code+'\nreturn start;')(...Object.values(inject))
  let task=start();await Promise.resolve();assert.deepEqual(rendered,[])
  resume.reject(quota());await task;assert.equal(rendered.length,1);assert.equal(rendered[0].props.role,'alert')
  rendered=[];task=start();await Promise.resolve();assert.deepEqual(rendered,[])
  resume.resolve(true);await task
  const flatten=node=>!node?[]:Array.isArray(node)?node.flatMap(flatten):typeof node==='object'?[node,...flatten(node.props?.children)]:[]
  assert.ok(flatten(rendered).some(node=>node.type===App))
})
