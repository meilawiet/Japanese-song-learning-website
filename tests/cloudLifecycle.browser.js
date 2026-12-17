// 仅供隔离的浏览器测试器使用，必须替换原生桥。真实客户端和真实 WebDAV 不加载此入口。
import {createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import WebDavPanel from '../src/components/WebDavPanel.jsx'
import {CloudReview} from '../src/android-ui/CloudSheets.jsx'
import CloudPage from '../src/android-ui/CloudPage.jsx'
import {syncClient} from '../src/lib/cloudSyncClient.js'
import {historyPlan,receipts} from '../src/lib/cloudHistory.js'
import {journal} from '../src/lib/cloudRecovery.js'
import {restoreWithRecovery,resumeCloudRecovery} from '../src/lib/cloudData.js'
import {replaceLocalSongs,loadLocalSongs} from '../src/lib/localSongStore.js'
import WebDavAutoSync from '../src/components/WebDavAutoSync.jsx'
import {CloudShortcut} from '../src/android-ui/AndroidMine.jsx'
import {readSyncState,recordSync} from '../src/lib/cloudSync.js'
import {inspectCloudBackup} from '../src/lib/cloudBackup.js'
import {webDavDownload,markCloudDirty,webDavList} from '../src/lib/webDav.js'
const check=(x,m)=>{if(!x)throw Error(m)}
const key='uta-pronunciation-progress-v2',config={url:'https://example.org/dav/',username:'qa',password:'demo',keepRecent:2}
const state={progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}
const extras={profile:{nickname:'测试'},chats:[],ai:{base_url:'https://example.org',model:'test'}}
const create=async()=>({songs:[],state,extras})
// 只统计模拟回调，确保确认之前没有任何手动上传。测试数据不包含真实凭据。
function checkManualUpload(){
  const container=document.body.appendChild(document.createElement('div'))
  const root=createRoot(container)
  const find=selector=>container.querySelector(selector)
  let uploads=0
  const render=extra=>flushSync(()=>root.render(createElement(CloudPage,{
    config,files:[],ready:true,upload:()=>{uploads++},...extra
  })))
  const open=()=>flushSync(()=>find('.dav-manual-upload>button').click())
  const prompt=()=>find('.dav-upload-confirm[open]')
  try{
    render({ready:false})
    check(find('.dav-manual-upload>button').disabled,'资料未就绪时禁用')
    render({config:{...config,url:'https://example.org/private-path/',includeKey:true,autoPrune:true}})
    open()
    check(uploads===0&&prompt()&&prompt().textContent.includes('包含 API Key')&&prompt().textContent.includes('自动清理'),'确认前禁止上传并告知范围')
    check(prompt().textContent.includes('example.org')&&!prompt().textContent.includes('private-path'),'仅显示目标主机')
    flushSync(()=>find('dialog button').click())
    check(!prompt()&&uploads===0,'取消不能上传')
    open()
    const back=new Event('uta:navigate-back',{cancelable:true})
    flushSync(()=>window.dispatchEvent(back))
    check(back.defaultPrevented&&!prompt()&&uploads===0,'系统返回只关闭确认框')
    render()
    open()
    check(prompt().textContent.includes('不包含 API Key'),'不含密钥的提示')
    render({busy:'同步'})
    check(!prompt()&&uploads===0,'进入忙碌状态时取消旧确认')
    render()
    open()
    const confirm=find('dialog .dav-primary')
    flushSync(()=>{confirm.click();confirm.click()})
    check(!prompt()&&uploads===1,'连续确认最多上传一次')
  }finally{root.unmount();container.remove()}
}
// 用模拟的 WebDAV 组件验证两个设置入口互不串页，取消放弃草稿，保存不启动手动上传。
async function checkSettings(){
  const container=document.body.appendChild(document.createElement('div'))
  const root=createRoot(container)
  const find=s=>container.querySelector(s)
  const click=s=>flushSync(()=>find(s).click())
  const waitFor=async predicate=>{
    for(let n=0;n<100;n++){
      if(predicate())return
      await new Promise(resolve=>setTimeout(resolve,20))
    }
    throw Error('设置页未就绪 '+container.textContent.slice(0,180))
  }
  const key='uta-webdav-v1'
  const saved=()=>JSON.parse(localStorage.getItem(key))
  localStorage.setItem(key,JSON.stringify({url:config.url,username:config.username,includeKey:true,auto:false}))
//   const ready=()=>find('.dav-mode .dav-row:not(:disabled)')
//   try{
//     root.render(createElement(WebDavPanel,{onBack(){}}))
//     await waitFor(ready)
//     click('.dav-mode .dav-row')
//     check(find('.dav-header strong').textContent==='同步模式'&&find('.dav-modes')&&!find('input[name=cloud-keys]')&&!find('input[type=password]'),'模式页只显示调度')
//     click('.dav-modes button:last-child')
//     check(find('input[name=webdav-sync-seconds]'),'定时设置')
//     flushSync(()=>window.dispatchEvent(new Event('uta:navigate-back',{cancelable:true})))
//     check(ready()&&!saved().auto,'返回不保存模式')
//     click('.dav-mode [role=switch]')
//     click('.dav-modes button:nth-child(2)')
//     click('.dav-actions .dav-primary')
//     await waitFor(ready)
//     check(saved().mode==='realtime'&&saved().includeKey,'保存模式保留上传范围')
//     click('.dav-options>button.dav-row')
//     check(find('.dav-header strong').textContent==='上传范围'&&find('input[name=cloud-keys]')&&!find('.dav-modes')&&!find('input[type=password]'),'范围页只显示上传范围')
//     click('input[name=cloud-keys]')
//     click('.dav-actions button:first-child')
//     check(saved().includeKey,'取消不保存范围')
//     click('.dav-options>button.dav-row')
//     click('input[name=cloud-keys]')
//     click('.dav-actions .dav-primary')
//     await waitFor(ready)
//     check(!saved().includeKey&&saved().mode==='realtime','保存范围保留模式')
//     click('[aria-label=连接设置]')
//     check(find('input[type=password]')&&find('input[name=cloud-keys]')&&find('.dav-modes')&&container.textContent.includes('备份保留'),'齿轮保留完整设置')
//     check(window.syntheticBridge.remote.size===0,'编辑设置不触发单独上传')
//
  // 校验切换立即保存、系统返回只关闭弹层，以及上传范围独立于调度模式。
  const ready=()=>find('.dav-modes button:not(:disabled)')
  const original=window.confirm
  try{
    root.render(createElement(WebDavPanel,{onBack(){}}))
    await waitFor(ready)
    window.confirm=()=>false
    click('.dav-modes button:last-child')
    await waitFor(ready)
    check(!saved().auto,'自动上传密钥需确认')
    window.confirm=()=>true
    click('.dav-modes button:last-child')
    await waitFor(ready)
    check(saved().mode==='scheduled'&&saved().auto,'定时立即生效')
    click('.dav-interval')
    click('dialog .dav-modes button:first-child')
    click('dialog .dav-primary')
    await waitFor(ready)
    check(saved().syncSeconds===1800,'间隔已保存')
    click('.dav-mode [role=switch]')
    await waitFor(ready)
    check(saved().startup,'启动时检查立即生效')
    click('.dav-modes button:nth-child(2)')
    await waitFor(ready)
    check(saved().mode==='realtime'&&saved().includeKey&&!find('.dav-interval'),'实时保留上传范围')
    for(const index of [1,2]){
      click('.dav-options>button:nth-child('+index+')')
      check(find('dialog[open]'),'打开底部面板')
      flushSync(()=>window.dispatchEvent(new Event('uta:navigate-back',{cancelable:true})))
      check(!find('dialog'),'返回收起面板')
    }
    click('[aria-label=连接设置]')
    check(find('input[type=password]')&&find('input[name=cloud-keys]')&&!find('.dav-modes')&&container.textContent.includes('备份保留'),'设置保留连接、范围和保留策略')
    click('input[name=cloud-keys]')
    click('.dav-actions .dav-primary')
    await waitFor(ready)
    check(!saved().includeKey&&saved().mode==='realtime','保存范围保留模式')
    check(window.syntheticBridge.remote.size===0,'编辑设置不触发单独上传')
  }finally{window.confirm=original;root.unmount();container.remove();localStorage.removeItem(key)}
}

// 仅在隔离的本地桥运行，真实等待五秒，卡住首次 PUT 以检查并发、补传和重挂载。
async function checkQueuedUpload(){
  const {bridge,remote}=window.syntheticBridge
  const savedUpload=bridge.upload
  bridge.corrupt=false
  remote.clear()
  const settings={...config,username:'queue',autoPrune:false,auto:true,mode:'realtime'}
  localStorage.setItem('uta-webdav-v1',JSON.stringify(settings))
  localStorage.setItem('uta-webdav-last-check',String(Date.now()))
  const box=document.body.appendChild(document.createElement('div'))
  const root=createRoot(box)
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const until=async(test,name,ms=3000)=>{
    const start=performance.now()
    while(!test()){
      if(performance.now()-start>ms)throw Error(name+' '+JSON.stringify(readSyncState(settings).log?.slice(0,2)))
      await wait(25)
    }
  }
  const icon=()=>box.querySelector('.mine-sync-icon')?.dataset.status
  let revision=0,requests=0,inFlight=0,peak=0,release
  const gate=new Promise(resolve=>{release=resolve})
  const payload=async()=>({...await create(),songs:[{id:'local-queue',title:'合成曲'+revision,artist:'测试',lyricsOnly:true,audio:null,lines:[{id:0,start:0,text:'甲',translation:''}]}]})
  const change=()=>{revision++;markCloudDirty()}
  // 在真实调度过程中进入同步页，读取列表应避让正在进行的上传。
  const mount=(enabled,show=false)=>flushSync(()=>root.render([
    createElement(CloudShortcut,{key:'icon'}),
    enabled&&createElement(WebDavAutoSync,{key:'sync',onCreateBackup:payload,onNotice:()=>{}}),
    show&&createElement(WebDavPanel,{key:'panel',onBack(){}})
  ]))
  bridge.upload=async value=>{
    requests++;peak=Math.max(peak,++inFlight)
    try{if(requests===1)await gate;return await savedUpload(value)}
    finally{inFlight--}
  }
  try{
    mount(true)
    change()
    await wait(300)
    change()
    const dirty=Date.now()
    mount(false)
    await wait(300)
    mount(true)
    check(icon()==='waiting','重挂载保留队列及角标')
    await until(()=>requests===1,'没有启动上传',17500)
    check(Date.now()-dirty>=14900,'不应提前触发')
    await until(()=>icon()==='syncing','执行图标')
    mount(true,true)
    await until(()=>box.querySelector('.dav-summary h1')?.textContent.includes('正在同步'),'打开页面时应显示正在同步')
    change();change();change()
    await wait(100)
    check(requests===1,'上传中只能保留一个任务')
    release()
    await until(()=>requests===2&&icon()==='synced','未立即完成补传')
    await wait(150)
    check(peak===1&&requests===2&&remote.size===2&&!readSyncState(settings).outbox,'补传次数或队列不正确')
    await until(()=>box.querySelector('.dav-options small')?.textContent==='2 份','补传后刷新历史列表')
    check(!box.querySelector('[role=alert]'),'同步中打开页面不应报锁冲突')
    const file=(await webDavList(settings)).find(f=>f.name===readSyncState(settings).uploaded)
    const snapshot=await inspectCloudBackup(await webDavDownload(settings,file.name))
    check(snapshot.manifest.songs[0].title==='合成曲5','必须提交最后一次编辑')
    // 断网期间到期也不能从后台上传；联网后重挂载，从本机记录恢复补传。
    mount(false)
    Object.defineProperty(navigator,'onLine',{configurable:true,value:false})
    change()
    mount(true)
    await wait(15200)
    check(requests===2&&icon()==='waiting','断网时保留标记')
    mount(false)
    delete navigator.onLine
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'})
    mount(true)
    await wait(100)
    check(requests===2,'后台不能开始新传输')
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
    await until(()=>requests===3&&icon()==='synced','前台恢复后未补传')
    recordSync(settings,{pending:{key:'test'}},'模拟云端变更')
    await until(()=>icon()==='review','待核对角标')
    recordSync(settings,{outcome:'failed',pending:null},'模拟连接失败')
    await until(()=>icon()==='failed','失败角标')
  }finally{release();root.unmount();box.remove();bridge.upload=savedUpload}
}

async function exercise(){
  check(window.syntheticBridge&&location.hostname==='127.0.0.1','必须使用隔离环境')
  if(location.hash!=='#restart'){
    const songs=[{id:'demo',audioBlob:new Blob(['music'])}]
    await replaceLocalSongs(songs)
    await journal('begin',{version:1,songs,before:{[key]:'old'}})
    await replaceLocalSongs([])
    localStorage.setItem(key,'bad')
    location.replace('/?restart=1#restart')
    return
  }
  // 即使旧缓存仍带有合并摘要，日常核对也只允许添加或跳过，历史页独立保留恢复入口。
  const host=document.body.appendChild(document.createElement('div'))
  const view=createRoot(host), actions=[]
  try{
    for(const source of ['sync','history']){
      const preview={syncReview:{source},manifest:{songs:[]},summary:{merge:{},added:1,newSongs:[{id:'new',title:'新歌'}],matched:[],blocked:[{id:'suspect',title:'同名',learned:38}]}}
      flushSync(()=>view.render(createElement(CloudReview,{preview,restore:mode=>actions.push(mode),skip:()=>actions.push('skip'),close:()=>{}})))
      check(!host.textContent.includes('合并')&&host.textContent.includes('已掌握 38 句'),'核对只显示新歌和本机进度')
      check(host.textContent.includes('整份覆盖')===(source==='history'),'整份恢复仅限历史预览')
      for(const button of host.querySelectorAll('.dav-preview button'))button.click()
    }
    check(actions.join(',')==='add,skip,add,replace','核对入口隔离')
  }finally{flushSync(()=>view.unmount());host.remove()}
  checkManualUpload()
  await checkSettings()
  check(await resumeCloudRecovery(),'缺少恢复点')
  check(localStorage.getItem(key)==='old'&&await (await loadLocalSongs())[0].audioBlob.text()==='music','还原音频和进度')
  check(!await resumeCloudRecovery(),'启动必须幂等')
  localStorage.setItem(key,JSON.stringify(state.progress))
  const incoming={cloudCatalog:true,manifest:{...state,songs:[{id:'added',title:'甲',artist:'测试',lines:[{text:'甲'}],lyricsOnly:true}]},extras}
  await restoreWithRecovery(incoming,{mode:'replace',androidRecovery:true,syncRecentSongs:true})
  check((await loadLocalSongs())[0].id==='added'&&!await journal(),'整份恢复提交')
  incoming.manifest.songs[0].id='second'
  incoming.manifest.songs[0].title='乙'
  await restoreWithRecovery(incoming,{mode:'add',androidRecovery:true,syncRecentSongs:true})
  check((await loadLocalSongs()).length===2&&!await journal(),'增量导入提交')
  const save=()=>localStorage.setItem('uta-webdav-v1',JSON.stringify(config))
  save()
  const {remote,bridge}=window.syntheticBridge
  bridge.lost=true
  let failed=false
  try{await syncClient(config,create)}catch{failed=true}
  check(failed&&remote.size===1,'模拟 PUT 回应丢失')
  await syncClient(config,create)
  check(remote.size===1&&Object.values(receipts(config,localStorage))[0].verified,'恢复后不重复发送')
  for(let i=0;i<3;i++)await syncClient(config,create,{forceUpload:true})
  check(remote.size===4,'默认关闭自动清理')
  config.autoPrune=true;save()
  const result=await syncClient(config,create,{forceUpload:true})
  const files=await webDavList(config)
  const plan=historyPlan(files,config,localStorage)
  check(remote.size===2&&files.length===2,'回读校验后自动清理 '+JSON.stringify([result.message,remote.size,plan.safe,plan.verified.length,plan.remove.length]))
  bridge.corrupt=true
  failed=false
  try{await syncClient(config,create,{forceUpload:true})}catch{failed=true}
  check(failed&&remote.size===3,'摘要损坏时不能清理')
  // 损坏的回读不能无限阻塞健康的历史目录。
  await syncClient(config,create)
  check(Object.values(receipts(config,localStorage)).some(r=>r.quarantined)&&remote.size===3,'隔离异常文件')
  await checkQueuedUpload()
  await fetch('/result',{method:'POST',body:'PASS: offline and resume, durable queue, fifteen-second delay, immediate follow-up, status icons, manual upload confirmation, inline modes, history and log dialogs, settings, IndexedDB restart, audio, replace, add, lost PUT, dedup, opt-in cleanup, corrupted GET'})
}
exercise().catch(e=>fetch('/result',{method:'POST',body:'FAIL: '+e.stack}))
