import {test} from 'node:test'
import {createLearningBackup} from '../src/lib/learningBackup.js'
import {createCloudBackup,inspectCloudBackup} from '../src/lib/cloudBackup.js'
import assert from 'node:assert/strict'
import {
  queueCloudEdit,queuedSyncDelay,syncIndicator,acceptSnapshot,readSyncState,recordSync,REVISION,synchronize,syncFingerprint,syncMode,nextSyncDelay
} from '../src/lib/cloudSync.js'

// 只用内存快照模拟两台设备交错读写，不接入真实 WebDAV。
const song={id:'a',title:'Alpha',artist:'Test'}
const file=(name,day=1)=>({name,modified:'2026-01-0'+day,size:300})
function setup(){
  const data=new Map([[REVISION,'r1']])
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}
  const config={url:'https://example.test/dav/',username:'test',password:'secret'}
  const files=[],sent=[],received=[]
  const local={songs:[song],state:{progress:{a:[1]}},extras:{ai:{api_key:'never-log'}}}
  const remote=[song,{...song,id:'b',title:'ＡLPHA '},{...song,id:'c',title:'Charlie'}]
  const opts={storage,config,list:async()=>files.slice(),create:async()=>local,
    download:async name=>{received.push(name);return name},
    inspect:async()=>({cloudCatalog:true,manifest:{songs:remote}}),
    upload:async backup=>{
      sent.push(backup)
      const name='phone'+sent.length
      files.push(file(name))
      return name
    }}
  return {run:patch=>synchronize({...opts,...patch}),state:()=>readSyncState(config,storage),
    files,sent,received,local,opts,accept:key=>acceptSnapshot(config,key,storage)}
}
test('旧设置兼容，手动和暂停不调度，实时防抖和前台空闲轮询',()=>{
  assert.equal(syncMode({auto:true}),'scheduled')
  assert.equal(nextSyncDelay({auto:false,mode:'realtime'},1,100),null)
  assert.equal(nextSyncDelay({auto:true,syncSeconds:0},1,100),null)
  assert.equal(nextSyncDelay({auto:true,syncSeconds:2},1,100),1901)
  assert.equal(nextSyncDelay({auto:true,syncSeconds:2},1,3000),0)
  const live={auto:true,mode:'realtime'}
  assert.equal(nextSyncDelay(live,100,120),599980)
  // 旧 30 秒 / 5 秒防抖分别预期 29990 / 4990；现为 15 秒。
  assert.equal(nextSyncDelay(live,100,120,110),14990)
  assert.equal(nextSyncDelay(live,100,600101,600100),0)
})
test('本机没变化也能发现电脑新歌，暂停上传并提示异号疑似重复，重复检查不重复下载',async()=>{
  const {run,files,state,sent,received,local,accept}=setup()
  await run()
  files.push(file('pc',2))
  const result=await run({automatic:true})
  assert.deepEqual(result.diff.added.map(s=>s.id),['b','c'])
  assert.deepEqual(result.diff.similar,['b'])
  assert.equal(accept('wrong'),false)
  assert.equal(await run({automatic:true}),null)
  assert.deepEqual(received,['pc'])
  assert.equal(accept(state().pending.key),true)
  await run()
  assert.equal(sent.length,1)
  assert.deepEqual(local.state.progress,{a:[1]})
  assert.equal(local.songs.length,1)
  assert.doesNotMatch(JSON.stringify(state()),/secret|never-log|Alpha|Charlie/)
})
test('首次仅检查最新一份，以后两个并发快照各处理一次，手动快照不吞掉待处理项',async()=>{
  const {files,run,received,accept,state,sent}=setup()
  files.push(file('old'),file('new',2))
  await run()
  assert.equal(accept(state().pending.key),true)
  files.push(file('pc1',3),file('pc2',4))
  await run()
  assert.equal(state().pending.remaining,2)
  await run({forceUpload:true})
  assert.equal(accept(state().pending.key),true)
  await run()
  assert.equal(accept(state().pending.key),true)
  await run()
  assert.deepEqual(received,['new','pc2','pc1'])
  assert.equal(sent.length,1)
})
test('上传期间的学习变更在下一轮上传，重启后内容未变则跳过',async()=>{
  const {run,opts,sent,local,state}=setup()
  await run({upload:async data=>{
    opts.storage.setItem(REVISION,'r2')
    return opts.upload(data)
  }})
  assert.equal(state().revision,'r1')
  local.state.progress.a.push(2)
  await run()
  opts.storage.setItem(REVISION,'r3')
  await run()
  assert.equal(sent.length,2)
  assert.equal(state().revision,'r3')
})
test('整理文件时电脑上传，手机让出本轮，下一次仍能预览',async()=>{
  const {run,files,sent,local}=setup()
  await run({create:async()=>{files.push(file('pc'));return local}})
  assert.equal(sent.length,0)
  assert.ok((await run()).preview)
})
test('离线、格式错误和账号切换均不确认或上传',async()=>{
  const {run,files,state,sent,opts}=setup()
  files.push(file('pc'))
  await assert.rejects(run({download:async()=>{throw Error('offline')}}))
  await assert.rejects(run({inspect:async()=>({cloudCatalog:false})}))
  assert.equal(state().initialized,undefined)
  await run({active:()=>false})
  assert.equal(state().initialized,undefined)
  await run()
  assert.equal(sent.length,0)
  const other={...opts.config,username:'other'}
  assert.equal(readSyncState(other,opts.storage).pending,undefined)
  for(let i=0;i<21;i++)recordSync(other,{},String(i),opts.storage)
  assert.equal(readSyncState(other,opts.storage).log.length,20)
})
test('上传失败无成功标记，重试仍上传',async()=>{
  const {run,state,sent}=setup()
  await assert.rejects(run({upload:async()=>{throw Error('timeout')}}))
  assert.equal(state().revision,undefined)
  await run()
  assert.equal(sent.length,1)
})
test('内容摘要区分同长度不同音频，忽略对象键顺序',async()=>{
  const data={songs:[{...song,audioBlob:new Blob(['1'])}],state:{a:1,b:2}}
  const first=await syncFingerprint(data)
  assert.equal(first,await syncFingerprint({...data,state:{b:2,a:1}}))
  data.songs[0].audioBlob=new Blob(['2'])
  assert.notEqual(first,await syncFingerprint(data))
})

test('启动检查尊重手动模式和零间隔暂停',()=>{
  for(const [auto,syncSeconds,expected] of [[true,60,0],[true,0,null],[false,60,null]]){
    assert.equal(nextSyncDelay({auto,syncSeconds},1,100,0,true),expected)
  }
})
test('本机空库不自动上传，已知的本机快照被改写后重新检查',async()=>{
  const {run,local,sent,files}=setup()
  local.songs=[]
  await run({automatic:true})
  assert.equal(sent.length,0)
  local.songs=[song]
  await run()
  await run()
  files[0].size++
  assert.ok((await run()).pending)
})
test('真实 v3 快照解析成功才提示新歌，截断内容不会写入处理记录',async()=>{
  const {files,run,state,sent,local}=setup()
  const core=createLearningBackup([],{progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
  const item={id:'local-new',title:'New',artist:'Test',lyricsOnly:true,audio:null,lines:[{id:0,start:null,text:'テスト',translation:''}]}
  const blob=createCloudBackup(core,{catalog:{version:2,songs:[item]},profile:{nickname:'Test'},chats:[],ai:{base_url:'',model:''}})
  files.push(file('UTA-pc.uta-backup'))
  await assert.rejects(run({download:async()=>blob.slice(0,-1),inspect:inspectCloudBackup}))
  assert.equal(state().initialized,undefined)
  const result=await run({download:async()=>blob,inspect:inspectCloudBackup})
  assert.equal(result.preview.cloudFile,blob)
  assert.equal(result.diff.added[0].id,item.id)
  assert.deepEqual(local.state.progress,{a:[1]})
  assert.equal(sent.length,0)
})

// 远端在打开核对面板前撤回备份，不能触发本机上传。
test('查看变更始终只读，目标消失后清除待核对状态',async()=>{
  const {run,files,sent,state}=setup()
  files.push(file('other'))
  assert.ok((await run({reviewOnly:true})).preview)
  files.length=0
  await run({reviewOnly:true})
  assert.equal(state().pending,null)
  assert.equal(sent.length,0)
})

// 模拟进程消失后只剩磁盘中的版本、待上传时间和同步检查点。
test('排队只保存最新编辑，重启沿用五秒截止时间，不串到另一目录',async()=>{
  const {opts,state,run,sent}=setup(),{config,storage}=opts
  const live={...config,auto:true,mode:'realtime'}
  queueCloudEdit(live,storage,200)
  queueCloudEdit(live,storage,2100)
  const recovered=readSyncState(live,storage)
  assert.equal(recovered.outbox.revision,storage.getItem(REVISION))
  assert.equal(queuedSyncDelay(live,recovered,100,4100),13000)
  assert.equal(queuedSyncDelay(live,recovered,100,18000),0)
  assert.equal(queuedSyncDelay({...live,auto:false},recovered,100,18000),null)
  assert.equal(queuedSyncDelay({...live,mode:'scheduled',syncSeconds:60},recovered,100,18000),42100)
  assert.equal(readSyncState({...live,url:'https://other.test'},storage).outbox,undefined)
  assert.doesNotMatch(JSON.stringify(recovered),/secret|never-log|Alpha/)
  assert.equal(syncIndicator(live,state()),'waiting')
  await run()
  assert.equal(sent.length,1)
  assert.equal(state().outbox,null)
  assert.equal(syncIndicator(live,state()),'synced')
})
test('连续编辑只排一次补传，旧任务不能确认新版本，无变化不重复发送',async()=>{
  const {opts,state,run,sent,local}=setup(),{config,storage}=opts
  const live={...config,auto:true,mode:'realtime'}
  queueCloudEdit(config,storage,100)
  await run({upload:async data=>{
    for(let t=101;t<=110;t++)queueCloudEdit(config,storage,t)
    return opts.upload(data)
  }})
  assert.equal(state().outbox.at,110)
  assert.equal(queuedSyncDelay(live,state(),111,112),0)
  assert.equal(queuedSyncDelay({...live,mode:'scheduled',syncSeconds:60},state(),111,112),59999)
  local.state.progress.a.push(2)
  await run()
  assert.equal(sent.length,2)
  queueCloudEdit(config,storage)
  await run()
  assert.equal(sent.length,2)
  assert.equal(state().outbox,null)
})
test('失败与云端待核对保留队列，确认后仍先检查其他快照',async()=>{
  const {opts,state,run,files,sent,accept}=setup(),{config,storage}=opts
  const live={...config,auto:true,mode:'realtime'}
  queueCloudEdit(live,storage,100)
  await assert.rejects(run({upload:async()=>{throw Error('offline')}}))
  assert.ok(state().outbox)
  files.push(file('pc'))
  await run({automatic:true})
  assert.equal(syncIndicator(live,state()),'review')
  assert.equal(queuedSyncDelay(live,state(),200,19000),581200)
  assert.ok(state().outbox)
  assert.equal(sent.length,0)
  accept(state().pending.key)
  assert.equal(queuedSyncDelay(live,state(),200,19000),0)
  await run({automatic:true})
  assert.equal(sent.length,1)
})
test('空库和目录变化不会让过期任务在前台空转',async()=>{
  const {opts,state,run,files,local}=setup(),{config,storage}=opts
  const live={...config,auto:true,mode:'realtime'}
  queueCloudEdit(config,storage,100)
  await run({create:async()=>{files.push(file('pc'));return local}})
  assert.equal(queuedSyncDelay(live,state(),10000,10000),600000)
  local.songs=[];files.length=0
  queueCloudEdit(config,storage,20000)
  await run({automatic:true})
  assert.equal(queuedSyncDelay(live,state(),30000,30000),600000)
})
test('云朵区分未设置、同步中、失败、待核对、排队和确认成功',()=>{
  const {config}=setup().opts
  assert.equal(syncIndicator({},{}),'idle')
  assert.equal(syncIndicator(config,{}),'idle')
  assert.equal(syncIndicator(config,{pending:{},retry:{}},true),'syncing')
  assert.equal(syncIndicator(config,{outbox:{},retry:{}}),'failed')
  assert.equal(syncIndicator(config,{outcome:'failed'}),'failed')
  assert.equal(syncIndicator(config,{pending:{},outbox:{}}),'review')
  assert.equal(syncIndicator(config,{outbox:{},outcome:'success'}),'waiting')
  assert.equal(syncIndicator(config,{outcome:'success'}),'synced')
})

// 只同步新歌时，旧版零首待核对、连续快照和实时待传都要能正常推进。
test('已有编号的云端进度自动略过，保留手机 38 句并继续上传本机修改',async()=>{
  const {run,local,files,sent,state,opts,received}=setup()
  const learned=Array.from({length:38},(_,i)=>i)
  local.state.progress={learnedBySong:{a:learned}}
  await run()
  local.state.progress.note='phone'
  queueCloudEdit(opts.config,opts.storage)
  files.push(file('pc',2))
  const inspect=async()=>({cloudCatalog:true,manifest:{songs:[song],progress:{learnedBySong:{a:[]}}}})
  const result=await run({automatic:true,inspect})
  assert.equal(result.uploaded,'phone2')
  assert.equal(state().pending,null)
  assert.equal(state().outbox,null)
  assert.deepEqual(sent[1].state.progress.learnedBySong.a,learned)
  await run({automatic:true,inspect})
  assert.deepEqual(received,['pc'])
})
test('连续多份仅进度更新不能挡住较早的新歌，查看变更也不转成上传',async()=>{
  const {run,files,sent,state,received,opts}=setup()
  await run()
  files.push(file('new-song',2),file('progress',3),file('progress2',4))
  const inspect=async name=>name==='new-song'?opts.inspect():{cloudCatalog:true,manifest:{songs:[song]}}
  const result=await run({inspect,reviewOnly:true})
  assert.deepEqual(received,['progress2','progress','new-song'])
  assert.equal(result.pending.remaining,1)
  assert.equal(result.pending.similar,1)
  assert.equal(sent.length,1)
  await run({automatic:true,inspect})
  assert.equal(received.length,3)
  assert.ok(state().pending)
})
test('旧版待核对零首在升级后自动消除，查看变更不会上传，常规同步上传后也清零待核对',async()=>{
  const {run,files,state,opts,sent,local}=setup()
  files.push(file('pc'))
  const {pending}=await run()
  recordSync(opts.config,{pending:{...pending,count:0}},'旧版',opts.storage)
  const inspect=async()=>({cloudCatalog:true,manifest:{songs:[song]}})
  await run({automatic:true,reviewOnly:true,inspect})
  assert.equal(state().pending,null)
  assert.equal(sent.length,0)
  // 若旧版零首待核对存在时本机同时产生新修改，略过无新歌快照并上传后也不得残留旧待核对。
  files.push(file('pc2',2))
  recordSync(opts.config,{pending:{...pending,count:0}},'旧版2',opts.storage)
  local.state.progress={note:'after-upgrade'}
  queueCloudEdit(opts.config,opts.storage)
  const uploaded=await run({automatic:true,inspect})
  assert.ok(uploaded.uploaded)
  assert.equal(state().pending,null)
})

// 扫描和导入共享身份规则。强证据同曲自动跳过，待核对数只包含新歌及未决冲突。
test('异号同曲略过，旧版待核对重检后继续上传，保留本机记录',async()=>{
  const {files,local,run,opts,state,sent,received}=setup()
  const original={...song,lyricsOnly:true,lines:[{id:0,text:'合成原文'}]}
  local.songs=[original]
  files.push(file('pc'))
  const pending=(await run({reviewOnly:true})).pending
  const {identityChecked,...legacy}=pending
  recordSync(opts.config,{pending:legacy},'legacy',opts.storage)
  const remote={...original,id:'pc-copy',title:'ＡLPHA ',lines:[{id:9,text:'合成原文'}]}
  const inspect=async()=>({cloudCatalog:true,manifest:{songs:[remote]}})
  await run({automatic:true,inspect})
  assert.equal(state().pending,null)
  assert.equal(sent.length,1)
  assert.deepEqual(local.state.progress,{a:[1]})
  assert.deepEqual(local.songs,[original])
  await run({automatic:true,inspect})
  assert.deepEqual(received,['pc','pc'])
})
test('同名歌词不同或多候选需核对，唯一同曲不挤占新歌名额',async()=>{
  const known={...song,lyricsOnly:true,lines:[{text:'one'}]}
  for(const ambiguous of [true,false]){
    const {files,local,run}=setup()
    local.songs=ambiguous?[known,{...known,id:'dup'}]:[known]
    files.push(file('pc'))
    const songs=[{...known,id:'match'},{...known,id:'unclear',lines:[{text:'two'}]},{...known,id:'new',title:'New'}]
    const result=await run({inspect:async()=>({cloudCatalog:true,manifest:{songs}})})
    assert.deepEqual(result.diff.similar,ambiguous?['match','unclear']:['unclear'])
    assert.deepEqual(result.diff.added.map(s=>s.id),[...result.diff.similar,'new'])
  }
})
test('同一音频不同编号按摘要略过，摘要失败不确认，同编号音频冲突需核对',async()=>{
  const {files,local,run,sent}=setup()
  local.songs=[{...song,audioBlob:new Blob(['test'])}]
  files.push(file('pc'))
  const remote={...song,id:'b',title:'renamed',cloudAudio:{size:4,sha256:'a'.repeat(64)}}
  const inspect=async()=>({cloudCatalog:true,manifest:{songs:[remote]}})
  await assert.rejects(run({inspect,digestAudio:async()=>{throw Error('digest')}}),/digest/)
  assert.equal(sent.length,0)
  await run({inspect,digestAudio:async()=>'a'.repeat(64)})
  assert.equal(sent.length,1)
  files.push(file('pc2',3))
  remote.id='a'
  const result=await run({inspect,digestAudio:async()=>'b'.repeat(64)})
  assert.deepEqual(result.diff.similar,['a'])
})
