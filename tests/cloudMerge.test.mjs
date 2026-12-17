import {restoreCloudData} from '../src/lib/cloudData.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {captureMerge,validateMerge,WORD_KEY,MERGE_KEY} from '../src/lib/cloudMerge.js'
import {identifySongs} from '../src/lib/cloudIdentity.js'
import {PLAYLISTS_STORAGE_KEY as LISTS} from '../src/lib/songLibrary.js'
import {importCloudSongs} from '../src/lib/cloudSongImport.js'
import {createCloudBackup,inspectCloudBackup} from '../src/lib/cloudBackup.js'
import {BACKUP_STORAGE_KEYS,createLearningBackup} from '../src/lib/learningBackup.js'

// 两个独立内存仓库，通过生产快照编解码器往返。不会访问 WebDAV 或真实设备。
const song=(id='local-phone',title='测试曲',offset=0)=>({id,title,artist:'Artist',lyricsOnly:true,audio:null,
  lines:['一','二','三'].map((text,i)=>({id:i+offset,text,start:i,translation:''}))})
const word=(surface,reading='')=>({surface,reading,meaning:'释义',dictionary_form:'',language:'ja'})
const list=(id,songIds,name='练习')=>({id,name,songIds,createdAt:1,customCoverUrl:''})
const PROGRESS=BACKUP_STORAGE_KEYS.progress
function device(songs=[song()]){
  const store=new Map(),storage={getItem:key=>store.get(key)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
  const read=k=>JSON.parse(storage.getItem(k)),write=(k,v)=>storage.setItem(k,JSON.stringify(v))
  const adapters={storage,loadSongs:async()=>songs,replaceSongs:async value=>{songs=value}}
  write(PROGRESS,{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}})
  const capture=()=>captureMerge(songs,read(PROGRESS),storage,true)
  const edit=(learned,words,lists)=>{
    if(learned)write(PROGRESS,{...read(PROGRESS),learnedBySong:learned})
    if(words)write(WORD_KEY,words)
    if(lists)write(LISTS,lists)
    return capture()
  }
  async function exportFile(legacy=false){
    const core=createLearningBackup([],{progress:read(PROGRESS),annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
    const extras={catalog:{version:2,songs},profile:{nickname:'Test'},chats:[],ai:{base_url:'',model:''}}
    if(!legacy)extras.syncV2=capture()
    return inspectCloudBackup(createCloudBackup(core,extras))
  }
  const apply=(source,options={merge:true})=>importCloudSongs(source,{...adapters,...options})
  return {apply,edit,capture,read,write,store,exportFile,storage,get songs(){return songs},get learned(){return read(PROGRESS).learnedBySong}}
}
test('异号同曲双方各学一句，映射不同句号与歌单，实际快照往返后不重复',async()=>{
  const a=device(),b=device([song('local-pc','测试曲',10)])
  a.edit({'local-phone':[0]},[word('空','そら')],[list('mine',['local-phone'],'我的')])
  b.edit({'local-pc':[11]},[word('海','うみ')],[list('pc',['local-pc'])])
  const file=await b.exportFile(),before=new Map(a.store)
  const summary=await a.apply(file,{preview:true})
  assert.equal(summary.added,0)
  assert.equal(summary.matched.length,1)
  assert.equal(summary.merge.learned,1)
  assert.deepEqual(a.store,before)
  await a.apply(file,{merge:true,expected:summary})
  assert.deepEqual(a.learned['local-phone'],[0,1])
  assert.equal(a.read(WORD_KEY).length,2)
  assert.deepEqual(a.read(LISTS)[1].songIds,['local-phone'])
  assert.equal(a.songs.length,1)
  await b.apply(await a.exportFile())
  assert.deepEqual(b.learned['local-pc'].sort(),[10,11])
  const after=new Map(a.store)
  await a.apply(file)
  assert.deepEqual(a.store,after)
})
test('取消掌握、移出熟词和歌单成员后，旧快照不复活，再次主动学习可以恢复',async()=>{
  const a=device(),b=device()
  a.edit({'local-phone':[0]},[word('山','やま')],[list('p',['local-phone'])])
  const old=await a.exportFile()
  await b.apply(old)
  b.edit({'local-phone':[]},[],[list('p',[])])
  const removal=await b.exportFile()
  const summary=await a.apply(removal,{preview:true})
  assert.equal(summary.merge.removed,1)
  assert.equal(summary.merge.removedWords,1)
  assert.equal(summary.merge.removedMembers,1)
  await a.apply(removal)
  await a.apply(old)
  assert.deepEqual(a.learned['local-phone'],[])
  assert.deepEqual(a.read(WORD_KEY),[])
  assert.deepEqual(a.read(LISTS)[0].songIds,[])
  a.edit({'local-phone':[0]},[word('山','やま')],[])
  await b.apply(await a.exportFile())
  assert.deepEqual(b.learned['local-phone'],[0])
  assert.equal(b.read(WORD_KEY).length,1)
  assert.deepEqual(b.read(LISTS),[])
  await b.apply(old)
  assert.deepEqual(b.read(LISTS),[])
})
test('默认添加保留旧进度、词本和歌单，新歌仍带进度，接收版本能抵抗旧快照',async()=>{
  const a=device(),b=device([song(),song('local-b','新曲')])
  a.edit({'local-phone':[0]},[word('山','やま')],[])
  for(const ids of [[1],[],[1]])b.edit({'local-phone':[2],'local-b':ids},[word('川','かわ')],[list('p',['local-b'])])
  const file=await b.exportFile()
  await a.apply(file,{})
  assert.deepEqual(a.learned,{'local-phone':[0],'local-b':[1]})
  assert.equal(a.read(WORD_KEY).length,1)
  assert.deepEqual(a.read(LISTS),[])
  a.edit({'local-phone':[0],'local-b':[]})
  await a.apply(file)
  assert.deepEqual(a.learned['local-b'],[])
})
test('旧客户端只有正向进度，不能覆盖本机撤销、人工读音和设置',async()=>{
  const a=device(),b=device()
  a.edit({'local-phone':[0]})
  a.edit({'local-phone':[]})
  a.write(PROGRESS,{...a.read(PROGRESS),corrections:{'local-phone:0:0':'あ'},playbackRate:0.5})
  b.edit({'local-phone':[0,2]})
  await a.apply(await b.exportFile(true))
  assert.deepEqual(a.learned['local-phone'],[2])
  assert.equal(a.read(PROGRESS).playbackRate,0.5)
  assert.equal(a.read(PROGRESS).corrections['local-phone:0:0'],'あ')
})
test('同名不同歌词、新旧人工修改不一致和多个候选都不自动覆盖',async()=>{
  const a=device(),b=device([song('local-b')])
  b.songs[0].lines[0].text='不同版本'
  b.edit({'local-b':[1]})
  const file=await b.exportFile()
//   assert.equal((await a.apply(file,{preview:true})).blocked.length,1)
  // 同名不同版本展示手机进度，不计入可添加列表。
  a.edit({'local-phone':[1,2]})
  const checked=await a.apply(file,{preview:true})
  assert.equal(checked.blocked.length,1)
  assert.equal(checked.blocked[0].learned,2)
  assert.deepEqual(checked.newSongs,[])
  await a.apply(file,{})
  assert.equal(a.songs.length,1)
  const c=device()
  c.edit({'local-phone':[1]})
  a.write(PROGRESS,{...a.read(PROGRESS),lyricEditsBySong:{'local-phone':{0:'人工'}}})
  const preview=await a.apply(await c.exportFile(),{preview:true})
  assert.match(preview.merge.conflicts[0],/歌词有差异/)
  assert.equal(preview.merge.learned,0)
  assert.equal(identifySongs([song(),song('local-x')],[song('local-y')]).conflicts.length,1)
})
test('音频字节摘要相同可以匹配改名曲目，相同标题但不同录音保守跳过',async()=>{
  const a=device([{...song(),lyricsOnly:false,audioBlob:new Blob(['abc'])}])
  const b=device([song('local-b','改名')])
  const file=await b.exportFile()
  const remote=file.manifest.songs[0]
  Object.assign(remote,{lyricsOnly:false,cloudAudio:{size:3,sha256:'hash'}})
  const options={preview:true,digestAudio:async()=> 'hash'}
  assert.equal((await a.apply(file,options)).matched.length,1)
  remote.title='测试曲'
  assert.equal((await a.apply(file,{...options,digestAudio:async()=> 'different'})).blocked.length,1)
})
test('同形异音熟词分开，同名异号歌单保留本机，歌单冲突可见',async()=>{
  const a=device(),b=device()
  a.edit({},[word('君','きみ')],[list('a',[])])
  b.edit({},[word('君','くん')],[list('b',['local-phone'])])
  const file=await b.exportFile()
  assert.match((await a.apply(file,{preview:true})).merge.conflicts[0],/歌单重名/)
  await a.apply(file)
  assert.equal(a.read(WORD_KEY).length,2)
  assert.equal(a.read(LISTS)[0].id,'a')
})
test('写入失败回滚新增歌曲、学习、熟词、歌单及撤销证据',async()=>{
  const a=device(),b=device([song('local-b','新曲')])
  b.edit({'local-b':[1]},[word('雪','ゆき')],[list('p',['local-b'])])
  const before=new Map(a.store)
  const save=a.storage.setItem
  a.storage.setItem=(k,v)=>{if(k===PROGRESS)throw Error('存储已满');save(k,v)}
  await assert.rejects(a.apply(await b.exportFile()))
  assert.deepEqual(a.store,before)
  assert.equal(a.songs.length,1)
})
test('扩展未知版本、伪造撤销记录、损坏本机数据和过期预览均不写入',async()=>{
  const a=device(),b=device()
  b.edit({'local-phone':[1]})
  const file=await b.exportFile()
  assert.throws(()=>validateMerge({...file.extras.syncV2,version:2}))
  const expected=await a.apply(file,{preview:true})
  a.edit({'local-phone':[1]})
  await assert.rejects(a.apply(file,{merge:true,expected}),/资料已变化/)
  const before=new Map(a.store)
  file.extras.syncV2.lines[0].rev=-2
  await assert.rejects(a.apply(file))
  assert.deepEqual(a.store,before)
  a.storage.setItem(MERGE_KEY,'bad')
  await assert.rejects(a.apply(await b.exportFile()))
  assert.equal(a.storage.getItem(MERGE_KEY),'bad')
})

test('新格式整份恢复可读取熟词和歌单，异常时一起回滚',async()=>{
  const remote=device(),local=device([song('local-old')])
  remote.edit({'local-phone':[0]},[word('山','やま')],[list('p',['local-phone'])])
  local.edit({},[],[list('other',[])])
  const file=await remote.exportFile()
  const before=new Map(local.store)
  let songs=local.songs
  const adapters={storage:local.storage,loadLocalSongs:async()=>songs,replaceLocalSongs:async value=>{songs=value},
    collectCloudExtras:async()=>({extras:{profile:{nickname:'local'},chats:[]}}),
    saveLocalProfile:async()=>{},replaceLyricChats:async()=>{},saveAiSettings:async()=>{}}
  const save=local.storage.setItem
  let fail=true
  local.storage.setItem=(k,v)=>{if(k===LISTS&&fail){fail=false;throw Error('写入失败')}save(k,v)}
  await assert.rejects(restoreCloudData(file,{mode:'replace',adapters}),/写入失败/)
  assert.deepEqual(local.store,before)
  assert.equal(songs[0].id,'local-old')
  await restoreCloudData(file,{mode:'replace',adapters})
  assert.equal(local.read(WORD_KEY)[0].surface,'山')
  assert.equal(local.read(LISTS)[0].id,'p')
  assert.equal(songs[0].id,'local-phone')
})
test('相同统计数量但内容变化时必须重新预览，保留本机专属成员和歌单封面',async()=>{
  const a=device(),b=device()
  const cover='data:image/jpeg;base64,/9j/2Q=='
  a.edit({},[word('山','やま')],[{...list('p',['builtin-1']),customCoverUrl:cover}])
  b.edit({},[],[list('p',['local-phone'])])
  const file=await b.exportFile(),expected=await a.apply(file,{preview:true})
  a.edit({},[word('川','かわ')])
  await assert.rejects(a.apply(file,{merge:true,expected}),/重新预览/)
  await a.apply(file)
  assert.deepEqual(a.read(LISTS)[0].songIds,['local-phone','builtin-1'])
  assert.equal(a.read(LISTS)[0].customCoverUrl,cover)
})
test('扩展和核心不一致时在预览前拒绝，旧版不受影响',async()=>{
  const a=device()
  a.edit({'local-phone':[0]})
  const file=await a.exportFile()
  const conflict={...file.extras.syncV2,lines:[{...file.extras.syncV2.lines[0],rev:-2}]}
  const core=createLearningBackup([],file.manifest)
  const invalid=createCloudBackup(core,{catalog:file.extras.catalog,profile:{nickname:'Test'},chats:[],ai:{base_url:'',model:''},syncV2:conflict})
  await assert.rejects(inspectCloudBackup(invalid),/同步记录/)
})
test('同一快照异号重复只导入一份，进度及歌单成员都合并到同一编号',async()=>{
  const a=device([]),b=device([song('local-a'),song('local-b')])
  b.edit({'local-a':[0],'local-b':[1]},[],[list('p',['local-b','local-a'])])
  await a.apply(await b.exportFile())
  assert.equal(a.songs.length,1)
  assert.deepEqual(a.learned['local-a'],[0,1])
  assert.deepEqual(a.read(LISTS)[0].songIds,['local-a'])
})

test('同编号但本机原始音频摘要与云端不同，不能串用本机摘要后错误合并',async()=>{
  const a=device([{...song(),lyricsOnly:false,audioBlob:new Blob(['abc'])}])
  const b=device()
  b.edit({'local-phone':[1]})
  const file=await b.exportFile()
  Object.assign(file.manifest.songs[0],{lyricsOnly:false,cloudAudio:{size:3,sha256:'remote'}})
  const result=await a.apply(file,{preview:true,digestAudio:async()=> 'local'})
  assert.match(result.blocked[0].reason,/音频不同/)
  assert.equal(result.merge.learned,0)
})
