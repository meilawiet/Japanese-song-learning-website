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
const {syncClient,cleanHistory}=await import('../src/lib/cloudSyncClient.js')
const {historyPlan,remember,receipts,ownerId}=await import('../src/lib/cloudHistory.js')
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

const config={url:'https://127.0.0.1/phase4/',username:'synthetic',password:'synthetic-webdav-password',auto:true,mode:'realtime',syncSeconds:600,keepRecent:1,autoPrune:true}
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
