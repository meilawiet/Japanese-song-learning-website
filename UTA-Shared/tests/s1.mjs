// 跨端共用行为测试。安卓直接加载实现，Windows 传入自己的测试适配文件。
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const entry=process.argv[2]==='android'?'src/lib/cloudSync.js':process.argv[2]
if(!entry)throw Error('请传 android 或 Windows 端测试适配文件的路径')
const {synchronize,acceptSnapshot,readSyncState,REVISION,nextSyncDelay}=await import(pathToFileURL(resolve(entry)))
const data=new Map([[REVISION,'r1']])
const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)}
const config={url:'https://example.invalid/dav/',username:'test',auto:true,mode:'realtime',syncSeconds:60}
const files=[],sent=[],received=[]
const song={id:'a',title:'Test',artist:'Sample'}
const local={songs:[song],state:{progress:{learnedBySong:{a:[1]}}},extras:{}}
const options={storage,config,automatic:true,list:async()=>files.slice(),create:async()=>local,
  upload:async()=>{
    const name='UTA-phone-'+(sent.length+1)+'.uta-backup'
    sent.push(name)
    files.push({name,size:512,modified:'2026-01-01'})
    return name
  },
  download:async name=>{received.push(name);return name},
  inspect:async()=>({cloudCatalog:true,manifest:{songs:[song,{...song,id:'b',title:'New'},{...song,id:'c'}]}})
}
assert.equal(nextSyncDelay({...config,auto:false},1,100),null)
// 实时模式按最后一次编辑延迟 15 秒（150 + 15000 - 200 = 14950）。
assert.equal(nextSyncDelay(config,100,200,150),14950)
assert.equal(nextSyncDelay({...config,mode:'scheduled'},1,100),59901)
await synchronize(options)
await synchronize(options)
assert.equal(sent.length,1)
files.push({name:'UTA-pc.uta-backup',size:1024,modified:'2026-01-02'})
await assert.rejects(synchronize({...options,download:async()=>{throw Error('offline')}}))
const result=await synchronize(options)
assert.deepEqual(result.diff.added.map(x=>x.id),['b','c'])
assert.deepEqual(result.diff.similar,['c'])
assert.equal(sent.length,1)
await synchronize(options)
assert.equal(received.length,1)
assert.deepEqual(local.state.progress.learnedBySong.a,[1])
assert.equal(acceptSnapshot(config,result.pending.key,storage),true)
local.state.progress.learnedBySong.a.push(2)
storage.setItem(REVISION,'r2')
await synchronize({...options,upload:async backup=>{
  storage.setItem(REVISION,'r3')
  return options.upload(backup)
}})
assert.equal(readSyncState(config,storage).revision,'r2')
local.state.progress.learnedBySong.a.push(3)
await synchronize(options)
assert.equal(sent.length,3)
console.log('PASS S1 scheduling / offline / remote changes / no overwrite / concurrent edit')
