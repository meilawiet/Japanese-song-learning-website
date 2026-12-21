import React from 'react'
import {createRoot} from 'react-dom/client'
import SongTrashPanel from '../src/components/SongTrashPanel.jsx'
import {packSongTrash,moveSongToTrash,restoreTrashedSong,listSongTrash,saveSongTrash,deleteSongTrash,clearSongTrash,purgeExpiredTrash} from '../src/lib/songTrash.js'
import {collectTrashExtras,applyTrashState} from '../src/lib/songTrashData.js'
import {loadLocalSongs,addRestoredLocalSong,deleteLocalSong} from '../src/lib/localSongStore.js'
import {listLyricChats,saveLyricChat} from '../src/lib/lyricChatStore.js'
import {listReviewRecords,saveReviewRecord} from '../src/lib/lyricReviewHistory.js'
import {collectCloudExtras} from '../src/lib/cloudData.js'
// 隔离浏览器真实 IndexedDB 验证，不连接原生桥或远程服务。
const checks=[]
function check(value,label){if(!value)throw Error(label);checks.push(label)}
const tick=()=>new Promise(resolve=>setTimeout(resolve,30))
async function run(){
  const id='local-browser-trash',song={id,isLocal:true,title:'合成回收站测试',artist:'测试',createdAt:1,audioName:'synthetic.wav',audioBlob:new Blob(['test-audio']),lines:[{id:0,text:'テスト',start:1.2,timestampOriginalStart:1}]}
  const state={progress:{learnedBySong:{[id]:[0]},corrections:{[`${id}:0:0`]:'てすと'},reviewItems:[],favoriteSongIds:[id],songSettings:{[id]:{language:'ja',romajiPosition:'below'}},lyricSnapshots:{[id]:{lines:song.lines,manualAnnotations:{0:{text:'テスト'}}}}},annotations:{[id]:[{id:0,text:'テスト',tokens:[]}]},aiReviews:{[id]:{reviewedAt:1}},sentenceExplanations:{[id]:{0:{explanation:'解析'}}}}
  const playlists=[{id:'p',songIds:[id]}]
  await addRestoredLocalSong(song)
  await saveLyricChat({id:'chat',songId:id,updatedAt:1,messages:[{content:'测试'}]})
  await saveReviewRecord({id:'review',songId:id,createdAt:1,result:{}})
  const extras=await collectTrashExtras(id,{[id]:{artworkUrl:'test'}})
  check(extras.chats.length===1&&extras.reviews.length===1,'捕获对话与复核历史')
  const entry=packSongTrash(song,state,playlists,extras)
  let removed
  await moveSongToTrash(entry,{removeActive:deleteLocalSong,removeState:async e=>{removed=await applyTrashState(e,false,state,playlists,{})}})
  check((await loadLocalSongs()).length===0,'活跃库不包含回收站歌曲')
  check((await listSongTrash()).length===1,'独立回收站库已提交')
  check((await listLyricChats()).length===0,'活跃聊天不包含回收站对话')
  check((await listReviewRecords(id)).length===0,'活跃复核历史已移出')
  check(!JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')).learnedBySong[id],'学习进度从活跃存储移出')
  const cloud=await collectCloudExtras(false,{storage:localStorage,loadAiSettingsFromDevice:async()=>({}),readLocalProfile:()=>({}),loadAvatarBlob:async()=>null})
  check(cloud.extras.chats.length===0,'真实云 extras 不含回收站聊天')
  let restored
  await restoreTrashedSong((await listSongTrash())[0],{loadActive:loadLocalSongs,addActive:addRestoredLocalSong,rollbackActive:deleteLocalSong,restoreState:async e=>{restored=await applyTrashState(e,true,removed.state,[],{})}})
  const record=(await loadLocalSongs())[0]
  check(await record.audioBlob.text()==='test-audio','IndexedDB Blob 完整往返')
  check(record.lines[0].timestampOriginalStart===1&&record.lines[0].start===1.2,'调整值与时间基线保持')
  const url=URL.createObjectURL(record.audioBlob);check(await (await fetch(url)).text()==='test-audio','恢复音频可通过新 object URL 读取');URL.revokeObjectURL(url)
  check(restored.playlists.length===0,'已删除歌单安全忽略')
  check(restored.state.progress.corrections[`${id}:0:0`]==='てすと','人工读音恢复')
  check((await listLyricChats()).length===1&&(await listReviewRecords(id)).length===1,'对话与复核历史恢复')
  check((await listSongTrash()).length===0,'活跃写回后安全移除副本')
  await saveSongTrash(entry)
  try{await restoreTrashedSong(entry,{loadActive:loadLocalSongs,addActive:addRestoredLocalSong});throw Error('未拒绝冲突')}catch(error){check(error.message.includes('同 ID'),'真实同 ID 冲突保护')}
  check((await listSongTrash()).length===1,'冲突时保留回收站副本')
  try{await addRestoredLocalSong({...song,title:'覆盖'});throw Error('覆盖成功')}catch{check((await loadLocalSongs())[0].title===song.title,'原子 add 不覆盖已有歌曲')}
  await deleteSongTrash(id);check((await listSongTrash()).length===0,'单首彻底删除')
  await saveSongTrash({...entry,expiresAt:Date.now()-1});await purgeExpiredTrash();check((await listSongTrash()).length===0,'真实过期清理')
  await saveSongTrash(entry);await saveSongTrash({...entry,id:'local-second'});await clearSongTrash();check((await listSongTrash()).length===0,'清空全部条目')
  await saveSongTrash(entry)
  const root=createRoot(document.getElementById('root'));root.render(<SongTrashPanel onRestore={async()=>{}}/>);await tick();await tick()
  check(document.body.textContent.includes('剩余 30 天'),'界面显示保留期')
  const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='彻底删除');button.click();await tick()
  check(document.querySelector('[role="alertdialog"]')&&document.activeElement.hasAttribute('data-cancel'),'二次确认与安全焦点')
  window.dispatchEvent(new Event('uta:navigate-back',{cancelable:true}));await tick()
  check(!document.querySelector('[role="alertdialog"]')&&document.activeElement===button,'返回先退出确认并恢复焦点')
  root.unmount()
  return checks
}
run().then(checks=>fetch('/result',{method:'POST',body:JSON.stringify({checks})})).catch(error=>fetch('/result',{method:'POST',body:JSON.stringify({error:error.stack,checks})}))
