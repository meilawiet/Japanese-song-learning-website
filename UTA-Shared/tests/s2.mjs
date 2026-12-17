// Windows 传真实实现的适配模块路径。两份独立内存存储，不需要真实 WebDAV。
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const load=file=>import(pathToFileURL(resolve(file)))
const target=process.argv[2]
if(!target)throw Error('传入 android 或 Windows 测试适配模块路径')
const api=target==='android'?{
  ...await load('src/lib/cloudMerge.js'),...await load('src/lib/cloudSongImport.js'),
  ...await load('src/lib/songLibrary.js'),...await load('src/lib/learningBackup.js'),
  ...await load('src/lib/cloudBackup.js')
}:await load(target)
const {WORD_KEY,PLAYLISTS_STORAGE_KEY:lists,createCloudBackup,inspectCloudBackup,createLearningBackup,
  captureMerge,importCloudSongs,BACKUP_STORAGE_KEYS:{progress:key}}=api
function endpoint(id,first){
  const memory=new Map()
  const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)}
  const read=k=>JSON.parse(storage.getItem(k)),write=(k,v)=>storage.setItem(k,JSON.stringify(v))
  const lines=['测试甲','测试乙'].map((text,i)=>({id:first+i,text,start:i,translation:''}))
  let songs=[{id,title:'合成曲',artist:'Test',lyricsOnly:true,audio:null,lines}]
  const store={storage,loadSongs:async()=>songs,replaceSongs:async next=>{songs=next}}
  const apply=(file,options={merge:true})=>importCloudSongs(file,{...store,...options})
  function edit(ids,words=[],playlists=[]){
    write(key,{learnedBySong:{[id]:ids},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}})
    write(WORD_KEY,words)
    write(lists,playlists)
    captureMerge(songs,read(key),storage,true)
  }
  async function snapshot(){
    const progress=read(key)
    const core=createLearningBackup([],{progress,annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
    const syncV2=captureMerge(songs,progress,storage,true)
    return inspectCloudBackup(createCloudBackup(core,{profile:{nickname:'Test'},ai:{base_url:'',model:''},chats:[],catalog:{version:2,songs},syncV2}))
  }
  return {edit,apply,snapshot,read,learned:()=>read(key).learnedBySong[id].slice().sort((a,b)=>a-b),count:()=>songs.length}
}
const a=endpoint('local-a',0),b=endpoint('local-b',10)
a.edit([0])
b.edit([11],[{surface:'空',reading:'そら',dictionary_form:'空',meaning:'天空',language:'ja'}],
  [{id:'pl-test',name:'练习',createdAt:1,songIds:['local-b'],customCoverUrl:''}])
const old=await b.snapshot()
assert.equal(old.extras.syncV2.version,1)
const summary=await a.apply(old,{preview:true})
assert.equal(summary.added,0)
assert.equal(summary.merge.learned,1)
await a.apply(old,{})
assert.deepEqual(a.learned(),[0])
await a.apply(old)
assert.deepEqual(a.learned(),[0,1])
assert.equal(a.count(),1)
assert.equal(a.read(WORD_KEY).length,1)
assert.deepEqual(a.read(lists)[0].songIds,['local-a'])
await b.apply(await a.snapshot())
assert.deepEqual(b.learned(),[10,11])
b.edit([10])
const newer=await b.snapshot()
await a.apply(newer)
await a.apply(old)
assert.deepEqual(a.learned(),[0])
assert.deepEqual(a.read(WORD_KEY),[])
assert.deepEqual(a.read(lists),[])
assert.equal(a.count(),1)
console.log('PASS S2 alias / add only / merge / reverse / removal / stale replay')
