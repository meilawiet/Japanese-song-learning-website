import {test} from 'node:test'
import assert from 'node:assert/strict'
import {historyPlan,remember,receipts,ownerId,pruneHistory,deviceLabel,keepCount,sourceId} from '../src/lib/cloudHistory.js'
import {protectedImport,recoverPending} from '../src/lib/cloudRecovery.js'
import {retryDelay,retryWait} from '../src/lib/cloudSync.js'
import {backupName} from '../src/lib/webDav.js'
import {restoreCloudData} from '../src/lib/cloudData.js'

// 完全隔离的模拟目录。断网、服务端变更和空间不足都不能授权新的删除。
// const config={url:'https://example.org/uta/',username:'demo'},now=Date.UTC(2026,11,16,12),day=86400000
const config={url:'https://example.org/uta/',username:'demo',keepRecent:5},now=Date.UTC(2026,11,16,12),day=86400000
function memory(){
  const data=new Map()
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
}
function fixture(){
  const storage=memory(),owner=ownerId(storage,true),files=[],deleted=[]
  const add=(age,source=owner)=>{
    const time=new Date(now-age*day),etag='"rev-'+files.length+'"'
    const name='UTA-'+time.toISOString().replace(/[:.]/g,'-')+'-'+source+'-'+String(files.length).padStart(8,'0')+'.uta-backup'
    const file={name,etag,size:100,modified:time.toUTCString()}
    files.push(file)
    remember(config,storage,name,{verified:true,size:100,sha256:'b'.repeat(64),etag})
    return file
  }
  const plan=()=>historyPlan(files,config,storage,now)
  const run=overrides=>pruneHistory({config,storage,now,list:async()=>files,active:()=>true,verify:async()=>{},
    remove:async f=>deleted.push(f),...overrides})
  return {owner,storage,add,plan,files,deleted,run}
}
test('S3 新旧命名兼容，安装标识稳定，按目录和账号隔离',()=>{
  const {owner,storage,add}=fixture()
  const name=backupName(owner)
  assert.equal(ownerId(storage,true),owner)
  assert.equal(sourceId(name),owner)
  assert.equal(deviceLabel(name,owner),'本机')
  assert.equal(sourceId(backupName()),'')
  assert.equal(sourceId('../'+name),'')
  add(0)
  assert.deepEqual(receipts({...config,username:'other'},storage),{})
  assert.deepEqual(receipts({...config,url:'https://example.org/b'},storage),{})
  assert.equal(keepCount({keepRecent:'2'}),2)
//   assert.equal(keepCount({keepRecent:0}),5)
  // 缺省改为十份，旧策略用例显式指定原有的五份。
  assert.equal(keepCount({keepRecent:0}),10)
  assert.equal(keepCount({}),10)
})
test('分层保留、手动保留和来源统计，超过一个月的快照不会误删其他设备',async()=>{
  const {storage,add,files,plan,run,deleted}=fixture()
  for(let i=0;i<6;i++)add(i/1000)
  for(const age of [1,2,3,4,5,6,9,10,18,24,31])add(age)
  const pinned=add(32)
  remember(config,storage,pinned.name,{...receipts(config,storage)[pinned.name],pinned:true})
  add(35,'w'+'1'.repeat(32))
  files.push({name:'UTA-legacy.uta-backup',size:100,modified:'2026-01-01'})
  const result=plan()
  // 12 月 7 日周一与 10 日同一周；周日 6 日属于前一周。原预期 files[13] 跨周。
  assert.deepEqual(result.remove,[files[5],files[12],files[16]])
  assert.equal(result.total,2000)
  assert.equal(result.bytes,300)
  assert.equal(result.devices.length,3)
  assert.equal(result.pinned.has(pinned.name),true)
  assert.equal(await run({expected:result.remove}),3)
  assert.deepEqual(deleted,result.remove)
  assert.equal(plan().remove.length,0)
})
test('无强版本、未校验、时间异常及重复目录项一律不清理',async()=>{
  for(const code of ['weak','missing','future','duplicate','invalid','unverified']){
    const {add,storage,files,run}=fixture()
    const f=add(0)
    for(let i=1;i<=8;i++)add(i*31)
    if(code==='weak')f.etag='W/"a"'
    if(code==='missing')delete f.etag
    if(code==='future')f.modified=new Date(now+day).toUTCString()
    if(code==='invalid')f.modified='?'
    if(code==='duplicate')files.push(f)
    if(code==='unverified')remember(config,storage,f.name,{verified:false})
    assert.equal(await run(),0,code)
  }
})
test('重读失败、最新快照变化、清理范围变更或账号切换时停止',async()=>{
  const {add,run,deleted,plan}=fixture()
  for(let i=1;i<=7;i++)add(30+i)
  const expected=plan().remove
  await assert.rejects(run({verify:async()=>{throw Error('断网')}}),/断网/)
  await assert.rejects(run({verify:async()=>add(0)}),/变化/)
  await assert.rejects(run({expected}),/范围/)
  assert.equal(await run({active:()=>false}),0)
  assert.equal(await run({requiredLatest:'尚未列出的最新文件'}),0)
  assert.deepEqual(deleted,[])
})
// 按反馈的来源构成创建合成目录，同一天上传的本机备份只留最近五份。
test('87 份混合备份只分批处理 59 份本机中的未保留项',async()=>{
  const {add,files,run,plan,deleted}=fixture()
  const mine=Array.from({length:59},(_,i)=>add(i/1000))
  for(const f of mine)f.etag=f.etag.slice(1,-1)
  for(let i=0;i<8;i++)add(i+40,'a'+'c'.repeat(32))
  for(let i=0;i<20;i++)files.push({name:'UTA-old-'+i+'.uta-backup',size:500,modified:'2026-01-01'})
  assert.equal(files.length,87)
  assert.equal(plan().verified.length,59)
  assert.equal(plan().remove.length,54)
  assert.equal(await run({requiredLatest:mine[0].name}),10)
  assert.deepEqual(deleted,mine.slice(5,15))
})
// 坚果云合成积压，复列时真实移除已删项目，验证跨批次不会动附件和他端文件。
test('坚果云 59 份跨日本机备份按默认十份轮换，重复运行收敛且保留手动标记',async()=>{
  const {add,files,storage}=fixture()
  const scoped={url:'https://dav.jianguoyun.com/dav/uta/',username:'test',nutstorePrune:true}
  for(let i=0;i<59;i++){
    const f=add(i)
    f.etag='tag-'+i
    remember(scoped,storage,f.name,{verified:true,size:f.size,etag:f.etag,sha256:'d'.repeat(64),pinned:i===32})
  }
  const protectedNames=[...files.slice(0,10),files[32],add(60,'w'+'c'.repeat(32)),{name:'UTA-old.uta-backup'},
    ...['audio','cover','catalog','avatar'].map(type=>({name:'_uta-'+type+'-'+'d'.repeat(64)+'.bin'}))].map(f=>f.name)
  let remote=[...files,...protectedNames.slice(-5).map(name=>({name}))]
  const run=()=>pruneHistory({storage,config:scoped,now,active:()=>true,list:async()=>remote,verify:async()=>{},
    remove:async f=>{assert.ok(!protectedNames.includes(f.name));remote=remote.filter(x=>x.name!==f.name)}})
  for(const n of [10,10,10,10,8,0])assert.equal(await run(),n)
  assert.deepEqual(remote.map(f=>f.name),protectedNames)
})
// 无论目录和原回执如何组合，均不能把裸回读、弱版本或错误版本变为强版本。
test('无效回读和冲突版本不能通过目录格式兼容获得清理权',async()=>{
  for(const etag of ['rev-0','W/"rev-0"','"Rev-0"','']){
    const {add,storage,run,plan}=fixture(),f=add(0)
    f.etag='rev-0'
    remember(config,storage,f.name,{...receipts(config,storage)[f.name],etag})
    for(let i=1;i<=8;i++)add(31+i)
    assert.equal(plan().safe,false)
    if(etag==='"Rev-0"')assert.equal(plan().recheck.length,0)
    assert.equal(await run(),0)
  }
})
test('断网和版本冲突保留待清理回执，单批最多十份',async()=>{
  const {add,run,plan}=fixture()
  for(let i=0;i<17;i++)add(i+31)
  await assert.rejects(run({remove:async()=>{throw Error('412')}}),/412/)
  assert.equal(plan().remove.length,12)
  assert.equal(await run(),10)
  assert.equal(plan().remove.length,2)
})
test('定时模式发生失败以重试时间为准，退避封顶，预览期间暂停',()=>{
  assert.deepEqual([0,1,2,6,10].map(retryDelay),[30000,60000,120000,900000,900000])
  assert.equal(retryWait(day,now+30000,now,false),30000)
  assert.equal(retryWait(day,now,now,true),15000)
  assert.equal(retryWait(day,0,now,false),day)
})
// 使用可重开的事务接口，模拟进程退出后只剩持久数据。
function device(){
  const storage=memory()
  const db={songs:[{id:'a'}],pending:null}
  const store=async(action,point)=>{
    if(!action)return db.pending
    if(action==='begin')db.pending=structuredClone(point)
    if(action==='finish')db.pending=null
  }
  const replaceSongs=async songs=>{db.songs=songs}
  const options={storage,store,replaceSongs,saveSecret:async()=>{},clearSecret:async()=>{},restoreExtras:async()=>{}}
  return {db,options,storage}
}
test('恢复点空间不足时不会执行导入',async()=>{
  const {options}=device()
  let changed=false
  options.store=async action=>{if(action)throw new DOMException('full','QuotaExceededError')}
  await assert.rejects(protectedImport(async prepare=>{
    await prepare({songs:null,before:{}});changed=true
  },options),/空间不足/)
  assert.equal(changed,false)
})
test('恢复点不含明文凭据，重启后恢复原曲库和进度，可重复启动',async()=>{
  const {db,options,storage}=device()
  storage.setItem('progress','old')
  const before={progress:'old',extra:null}
  let durable,restores=0
  options.restoreExtras=async()=>{restores++}
  await protectedImport(async prepare=>{
    await prepare({before,songs:db.songs,previous:{extras:{ai:{api_key:'synthetic',rememberKey:true}}}})
    durable=db.pending
    assert.ok(!JSON.stringify(durable).includes('synthetic'))
  },options)
  assert.equal(db.pending,null)
  db.pending=durable;db.songs=[];storage.setItem('progress','new');storage.setItem('extra','new')
  await assert.rejects(recoverPending({...options,replaceSongs:async()=>{throw Error('full')}}))
  assert.ok(db.pending)
  assert.equal(await recoverPending(options),true)
  assert.equal(await recoverPending(options),false)
  assert.equal(storage.getItem('progress'),'old')
  assert.equal(storage.getItem('extra'),null)
  assert.equal(db.songs[0].id,'a')
  assert.equal(restores,1)
})
test('真实导入流程预览不建恢复点，新增前先存恢复点，提交失败仍可还原',async()=>{
  const {db,options,storage}=device()
  db.songs=[]
  const inspection={cloudCatalog:true,manifest:{songs:[{id:'one',title:'甲',artist:'测试',lines:[{text:'甲'}],lyricsOnly:true}]},extras:{}}
  const adapters={storage,loadSongs:async()=>db.songs,replaceSongs:async songs=>{assert.ok(db.pending);db.songs=songs}}
  const preview=await restoreCloudData(inspection,{mode:'preview',adapters})
  assert.equal(preview.added,1)
  assert.equal(db.pending,null)
  await assert.rejects(protectedImport(async prepare=>{
    await restoreCloudData(inspection,{mode:'add',adapters:{...adapters,prepare}})
    assert.equal(db.songs.length,1)
    throw Error('模拟中断')
  },options),/模拟中断/)
  assert.deepEqual(db.songs,[])
  assert.equal(db.pending,null)
})
