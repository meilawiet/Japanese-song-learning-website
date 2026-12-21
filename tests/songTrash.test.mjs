import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DEFAULT_TRASH_RETENTION_DAYS,packSongTrash,removeSongState,restoreSongState,restoreTrashPlaylists,isTrashExpired,remainingTrashDays,purgeExpiredTrash,moveSongToTrash,restoreTrashedSong} from '../src/lib/songTrash.js'
import {resetLineTimestamp,shiftLineTimestamp,mergeTimestampChanges} from '../src/lib/timestampTuning.js'
import {saveSongTrash,listSongTrash,deleteSongTrash,clearSongTrash} from '../src/lib/songTrash.js'
import {addRestoredLocalSong,loadLocalSongs} from '../src/lib/localSongStore.js'
import {applyTrashState} from '../src/lib/songTrashData.js'

// 全部使用合成歌词与音频，不接触本机资料。
const id='local-trash-test', now=Date.now()
const song={id,isLocal:true,title:'合成测试',artist:'测试者',createdAt:1,duration:12,audioName:'test.wav',audioBlob:new Blob(['audio-bytes']),lyricsOnly:false,artworkUrl:'data:image/jpeg;base64,YQ==',cloudAudio:{path:'audio/test'},lines:[{id:0,text:'テスト',start:2.2,timestampOriginalStart:2,romaji:'tesuto',translation:'测试'}]}
const state={progress:{learnedBySong:{[id]:[0],other:[1]},songSettings:{[id]:{language:'ja',readingStyle:'both',romajiPosition:'below',showTranslation:false,showSourceReadings:true,showManualReadings:true}},lyricEditsBySong:{[id]:{0:{text:'テスト',readings:'人工'}}},lyricSnapshots:{[id]:{lines:song.lines,manualAnnotations:{0:{id:0,tokens:[{surface:'テスト',reading:'てすと'}]}},unresolvedCorrections:{}}},corrections:{[`${id}:0:0`]:'てすと','other:0:0':'他'},reviewItems:[{songId:id,lineId:0,text:'テスト'},{songId:'other',lineId:1}],favoriteSongIds:[id,'other'],playbackRate:1.2,meaningOverrides:{word:'全局'}},annotations:{[id]:[{id:0,tokens:[{surface:'テスト',reading:'てすと'}]}]},aiReviews:{[id]:{reviewedAt:3,result:'保留'}},sentenceExplanations:{[id]:{0:{explanation:'保留解释'}}}}
const playlists=[{id:'p',songIds:['first',id,'last']},{id:'deleted',songIds:[id]}]
const extras={chats:[{id:'chat',songId:id,messages:[{content:'问题'}]}],reviews:[{id:'review',songId:id,decisions:{a:'adopted'}}],artwork:{artworkUrl:'cover'}}
const entry=()=>packSongTrash(song,state,playlists,extras,now)
function harness(){const trash=new Map(),active=new Map([[id,song]]);let current=state;return {trash,active,get state(){return current},adapters:{saveTrash:async e=>trash.set(e.id,e),removeActive:async id=>active.delete(id),removeState:async e=>{current=removeSongState(current,e.id)},loadActive:async()=>[...active.values()],addActive:async s=>{if(active.has(s.id))throw Error('同 ID');active.set(s.id,s)},restoreState:async e=>{current=restoreSongState(current,e.state,e.id)},removeTrash:async id=>trash.delete(id),rollbackActive:async id=>active.delete(id)}}}
test('完整六类快照往返，Blob 字节、人工保护、AI、偏好与歌单保持',async()=>{
  const h=harness(), e=entry();await moveSongToTrash(e,h.adapters)
  assert.equal(h.active.size,0);assert.equal(h.trash.size,1);assert.equal(h.state.progress.learnedBySong[id],undefined)
  await restoreTrashedSong(e,h.adapters)
  assert.equal(await h.active.get(id).audioBlob.text(),'audio-bytes')
  for(const key of ['audioName','lyricsOnly','lines','artworkUrl','title','artist','duration','createdAt','cloudAudio'])assert.deepEqual(h.active.get(id)[key],song[key])
  // 复习与收藏按当前列表追加恢复项，其他歌曲次序不动。
  assert.deepEqual(h.state,{...state,progress:{...state.progress,reviewItems:[state.progress.reviewItems[1],state.progress.reviewItems[0]],favoriteSongIds:['other',id]}});assert.equal(h.trash.size,0)
  assert.deepEqual(restoreTrashPlaylists([{id:'p',songIds:['first','last']}],e),[{id:'p',songIds:['first',id,'last']}])
  assert.deepEqual(e.extras,extras)
})
test('调整时间与原始基线往返后仍能调整和重置',()=>{const lines=entry().song.lines;assert.equal(resetLineTimestamp(lines,0)[0].start,2);const draft=shiftLineTimestamp(lines,0,200);assert.equal(mergeTimestampChanges(lines,lines,draft)[0].timestampOriginalStart,2);assert.equal(draft[0].start,2.4)})
test('原歌单被删时忽略，不复活已删除歌单',()=>assert.deepEqual(restoreTrashPlaylists([],entry()),[]))
test('歌单其他歌曲与顺序保留，已有成员不重复添加',()=>{const p=[{id:'p',songIds:['new',id]}];assert.deepEqual(restoreTrashPlaylists(p,entry()),p)})
test('同 ID 冲突不覆盖，安全副本保留',async()=>{const h=harness(),e=entry();h.trash.set(id,e);await assert.rejects(restoreTrashedSong(e,h.adapters),/同 ID/);assert.equal(h.active.get(id),song);assert.equal(h.trash.size,1)})
test('检查后出现的同 ID 由原子 add 拦截',async()=>{const h=harness();h.adapters.loadActive=async()=>[];await assert.rejects(restoreTrashedSong(entry(),h.adapters),/同 ID/);assert.equal(h.active.get(id),song)})
test('默认保留 30 天及毫秒边界',()=>{const e=entry();assert.equal(DEFAULT_TRASH_RETENTION_DAYS,30);assert.equal(e.expiresAt-e.deletedAt,30*86400000);assert.equal(isTrashExpired(e,e.expiresAt-1),false);assert.equal(isTrashExpired(e,e.expiresAt),true);assert.equal(remainingTrashDays(e,now),30);assert.equal(remainingTrashDays(e,e.expiresAt-1),1);assert.equal(remainingTrashDays(e,e.expiresAt),0)})
test('自动到期只删除过期项，不清理损坏日期或未过期项',async()=>{const e=entry(),removed=[];assert.equal(await purgeExpiredTrash(e.expiresAt,async()=>[e,{...e,id:'new',expiresAt:e.expiresAt+1},{...e,id:'bad',expiresAt:null}],async id=>removed.push(id)),1);assert.deepEqual(removed,[id])})
test('过期歌曲禁止恢复',async()=>{const h=harness();await assert.rejects(restoreTrashedSong({...entry(),expiresAt:0},h.adapters),/保留期限/)})
test('回收站写入失败不调用活跃删除，原数据不丢',async()=>{const h=harness();h.adapters.saveTrash=async()=>{throw Error('QuotaExceededError')};await assert.rejects(moveSongToTrash(entry(),h.adapters),/Quota/);assert.equal(h.active.get(id),song);assert.equal(h.state,state)})
test('活跃删除失败仍保留安全副本',async()=>{const h=harness();h.adapters.removeActive=async()=>{throw Error('删除失败')};await assert.rejects(moveSongToTrash(entry(),h.adapters));assert.equal(h.trash.size,1);assert.equal(h.active.size,1)})
test('恢复活跃写入失败保留回收站，状态不被修改',async()=>{const h=harness();await moveSongToTrash(entry(),h.adapters);const before=h.state;h.adapters.addActive=async()=>{throw Error('磁盘满')};await assert.rejects(restoreTrashedSong(entry(),h.adapters),/磁盘满/);assert.equal(h.trash.size,1);assert.equal(h.state,before)})
test('状态写回失败回滚活跃歌曲，副本仍可重试',async()=>{const h=harness();await moveSongToTrash(entry(),h.adapters);h.adapters.restoreState=async()=>{throw Error('状态失败')};await assert.rejects(restoreTrashedSong(entry(),h.adapters));assert.equal(h.active.size,0);assert.equal(h.trash.size,1)})
test('恢复成功但副本清理失败明确返回，活跃数据与副本都保留',async()=>{const h=harness();await moveSongToTrash(entry(),h.adapters);h.adapters.removeTrash=async()=>{throw Error('清理失败')};assert.equal((await restoreTrashedSong(entry(),h.adapters)).cleanupPending,true);assert.equal(h.active.size,1);assert.equal(h.trash.size,1)})
test('快照与原状态深隔离，大小包含音频字节',()=>{const e=entry();e.song.lines[0].text='改变';assert.equal(song.lines[0].text,'テスト');assert.equal(e.audioBytes,11);assert.ok(e.estimatedBytes>e.audioBytes)})
test('纯歌词与未来单曲索引字段保留，其他歌曲不变',()=>{const e=packSongTrash({...song,audioBlob:null,lyricsOnly:true},{progress:{songLanguages:{[id]:'ja'},romajiPositions:{[id]:'above'}}});assert.equal(e.audioBytes,0);assert.deepEqual(e.state.progress.songLanguages,{[id]:'ja'});assert.equal(removeSongState(state,id).progress.meaningOverrides.word,'全局')})
test('独立库与云备份隔离，聊天必须从活跃 extras 中移除',()=>{for(const path of ['localSongStore.js','cloudData.js','cloudSongBackup.js'])assert.doesNotMatch(readFileSync(new URL('../src/lib/'+path,import.meta.url),'utf8'),/uta-song-trash-v1|listSongTrash/);const s=readFileSync(new URL('../src/lib/songTrashData.js',import.meta.url),'utf8');assert.match(s,/deleteLyricChat\(chat.id\)/);assert.match(s,/deleteReviewRecord\(review.id\)/)})

// 最小事务测试驱动：提交后才可见，失败事务不提交；真实 IndexedDB 另有隔离浏览器检查。
function indexedDbFixture(){
  const databases=new Map()
  globalThis.indexedDB={open(name){const request={};setTimeout(()=>{
    const fresh=!databases.has(name);if(fresh)databases.set(name,new Map())
    request.result={objectStoreNames:{contains:()=>!fresh},createObjectStore(){},close(){},transaction(){
      const draft=new Map(databases.get(name));let failure
      const tx={error:null,objectStore(){return {
        add(value){if(draft.has(value.id))failure=Error('ConstraintError');else draft.set(value.id,structuredClone(value));return {}},
        put(value){draft.set(value.id,structuredClone(value));return {}},
        getAll(){return {result:[...draft.values()]}},delete(id){draft.delete(id);return {}},clear(){draft.clear();return {}},
      }},abort(){failure=Error('AbortError')}}
      setTimeout(()=>{if(failure){tx.error=failure;tx.onabort?.()}else{databases.set(name,draft);tx.oncomplete?.()}},0)
      return tx
    }}
    if(fresh)request.onupgradeneeded?.();request.onsuccess?.()
  },0);return request}}
  globalThis.window={indexedDB:globalThis.indexedDB,dispatchEvent(){}}
}
test('独立回收站事务：单首彻底删除与清空实际释放记录',async()=>{
  indexedDbFixture();await saveSongTrash(entry());await saveSongTrash({...entry(),id:'local-second'})
  assert.equal((await listSongTrash()).length,2);await deleteSongTrash(id)
  assert.deepEqual((await listSongTrash()).map(e=>e.id),['local-second']);await clearSongTrash();assert.deepEqual(await listSongTrash(),[])
})
test('事务新增冲突中止不覆盖已保存的安全副本',async()=>{
  indexedDbFixture();await saveSongTrash(entry());await assert.rejects(saveSongTrash({...entry(),song:{...song,title:'覆盖'}}),/Constraint/)
  assert.equal((await listSongTrash())[0].song.title,song.title)
})
test('真实存储入口仅返回活跃库，回收站不进入 loadLocalSongs',async()=>{
  indexedDbFixture();await saveSongTrash(entry());assert.deepEqual(await loadLocalSongs(),[])
  await addRestoredLocalSong(song);assert.equal((await loadLocalSongs()).length,1)
  await assert.rejects(addRestoredLocalSong({...song,title:'覆盖'}),/Constraint/)
  assert.equal((await loadLocalSongs())[0].title,song.title)
  await clearSongTrash();assert.equal((await loadLocalSongs()).length,1)
})
test('自动过期通过独立存储清理，活跃库不受影响',async()=>{
  indexedDbFixture();await addRestoredLocalSong(song);await saveSongTrash({...entry(),expiresAt:0});await saveSongTrash({...entry(),id:'keep'})
  assert.equal(await purgeExpiredTrash(),1);assert.equal((await listSongTrash())[0].id,'keep');assert.equal((await loadLocalSongs()).length,1)
})
test('关联状态持久化失败回滚已写键，安全副本不被清理',async()=>{
  indexedDbFixture();const values=new Map([['uta-pronunciation-progress-v2','原状态']]);let writes=0
  const storage={getItem:key=>values.get(key)??null,setItem(key,value){if(++writes===3)throw Error('QuotaExceededError');values.set(key,value)},removeItem:key=>values.delete(key)}
  await saveSongTrash(entry());await assert.rejects(applyTrashState(entry(),true,{progress:{}},[],{},storage),/Quota/)
  assert.deepEqual([...values],[['uta-pronunciation-progress-v2','原状态']]);assert.equal((await listSongTrash()).length,1)
})
test('软删除关联状态失败可回滚活跃歌曲且保留安全副本',async()=>{
  const h=harness();h.adapters.removeState=async()=>{throw Error('状态失败')};h.adapters.rollbackActive=async record=>h.active.set(record.id,record)
  await assert.rejects(moveSongToTrash(entry(),h.adapters),/状态失败/);assert.equal(h.active.size,1);assert.equal(h.trash.size,1)
})
