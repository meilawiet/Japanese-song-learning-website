import test from 'node:test'
import assert from 'node:assert/strict'
import {historyPlan,ownerId,remember,pruneHistory,keepCount,setPinned,sourceId} from '../src/lib/desktopHistory.js'
import {readSyncState,setRetry,markDirty,saveReceiptCursor} from '../src/lib/desktopSync.js'

const config={url:'https://example.invalid/dav/',username:'test',keepRecent:1}
const now=Date.UTC(2026,11,16,12)
function fixture() {
  const map=new Map()
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)}
  const id=ownerId(storage,true)
  const files=[]
  function add(days,seconds=0) {
    const date=new Date(now-days*86400000-seconds*1000)
    const name='UTA-'+date.toISOString().replace(/[:.]/g,'-')+'-'+id+'-00aa00bb.uta-backup'
    const file={name,modified:date.toUTCString(),size:2048,etag:'"'+date.getTime()+'"'}
    remember(config,storage,name,{size:file.size,sha256:'0'.repeat(64),verified:true,etag:file.etag})
    files.push(file)
    return file
  }
  return {storage,files,add,id}
}
test('UTC retention union, account isolation, invalid dates and duplicate names',()=>{
  const {storage,files,add}=fixture()
  add(0);const old=add(0,10)
  add(1);add(2);add(3);add(6);const sameWeek=add(7)
  add(10);const another=add(11);add(19);add(27);const expired=add(31)
  const plan=()=>historyPlan(files,config,storage,now)
  assert.deepEqual(plan().remove,[old,sameWeek,another,expired])
  assert.equal(plan().total,files.length*2048)
  assert.equal(historyPlan(files,{...config,username:'other'},storage,now).remove.length,0)
  assert.equal(historyPlan(files,{...config,url:config.url+'other'},storage,now).remove.length,0)
  assert.equal(historyPlan([...files,old],config,storage,now).remove.length,0)
  setPinned(config,old,true,storage)
  assert.ok(!plan().remove.includes(old))
  expired.modified='bad'
  assert.equal(plan().remove.length,0)
  assert.equal(keepCount({keepRecent:0}),10)
  assert.equal(keepCount({keepRecent:101}),10)
  assert.equal(sourceId('UTA-legacy.uta-backup'),'')
})
test('batch limit, directory changed, required latest mismatch and stop on partial failure',async()=>{
  const {storage,files,add}=fixture()
  for(let i=0;i<20;i++)add(0,i)
  let removed=0
  const opts={config,storage,now,list:async()=>files,active:()=>true,verify:async()=>{},remove:async()=>{removed++}}
  assert.equal(await pruneHistory({...opts,requiredLatest:'other'}),0)
  let calls=0
  await assert.rejects(pruneHistory({...opts,list:async()=>++calls===1?files:files.slice(0,-1)}),/变化/)
  assert.equal(removed,0)
  await assert.rejects(pruneHistory({...opts,remove:async()=>{if(++removed===2)throw Error('offline')}}))
  assert.equal(removed,2)
  assert.equal(await pruneHistory(opts),10)
})
test('persistent backoff and resume of an older revision leave new local edits pending',()=>{
  const {storage}=fixture()
  for(const seconds of [30,60,120,240,480,900,900]){
    const at=setRetry(config,true,storage)
    assert.equal(readSyncState(config,storage).retry,seconds*1000)
    assert.equal(readSyncState(config,storage).retryAt,at)
  }
  markDirty(config,storage)
  const edit=readSyncState(config,storage).outbox
  saveReceiptCursor(config,'UTA-test.uta-backup',{revision:'older',fingerprint:'test'},storage)
  assert.deepEqual(readSyncState(config,storage).outbox,edit)
  assert.equal(setRetry(config,false,storage),0)
})
