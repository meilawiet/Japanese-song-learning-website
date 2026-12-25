// 仅验证内存中的合成文件。桌面端提供同名适配函数，调用自己客户端的真实读写器。
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
const target=process.argv[2]
if(!target)throw Error('参数为 android 或 Windows 适配模块路径')
const load=path=>import(pathToFileURL(resolve(path)).href)
const api=target==='android'?{...await load('src/lib/cloudCompact.js'),...await load('src/lib/cloudBackup.js')}:await load(target)
const {packCompact,expandCompact,inspectCloudBackup}=api
const bytes=async blob=>Buffer.from(await blob.arrayBuffer())
const hash=buffer=>createHash('sha256').update(buffer).digest('hex')
const state={progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},
  annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}
const extra={profile:{nickname:'Demo'},ai:{base_url:'',model:''},chats:[]}
// 原占位字节不能通过带图片签名检查的读入器。
// const avatar=new Blob(['test-avatar'],{type:'image/png'})
// const cover=Buffer.from('synthetic-cover')
import {readFileSync} from 'node:fs'
const {files}=JSON.parse(readFileSync(new URL('../fixtures/android-pair.json',import.meta.url)))
const image=kind=>Buffer.from(files.find(f=>f.name.startsWith('_uta-'+kind+'-')).base64,'base64')
const avatar=new Blob([image('avatar')],{type:'image/png'})
const cover=image('cover')
const song={id:'local-synthetic',title:'Test',artist:'Example',lyricsOnly:true,audio:null,
  artworkUrl:'data:image/jpeg;base64,'+cover.toString('base64'),lines:[{id:0,text:'sample',translation:'example',start:null}]}
const make=()=>packCompact({state,extras:extra,avatar},[song])
const first=await make()
state.progress.learnedBySong[song.id]=[0]
const second=await make()
assert.equal(second.assets.size,3)
assert.deepEqual([...first.assets.keys()].sort(),[...second.assets.keys()].sort())
const root=JSON.parse(gunzipSync(await bytes(second.file)))
assert.equal(root.version,4)
assert.deepEqual(root.state.progress.learnedBySong[song.id],[0])
for(const [name,blob] of second.assets)assert.ok(name.endsWith('-'+hash(await bytes(blob))+'.bin'))
const catalog=JSON.parse(gunzipSync(await bytes(second.assets.get('_uta-catalog-'+root.catalog.sha256+'.bin'))))
assert.deepEqual(catalog.songs[0].artworkUrl,{sha256:hash(cover),size:cover.length})
const read=async(file,lookup)=>inspectCloudBackup(await expandCompact(file,lookup))
const get=name=>second.assets.get(name)
const result=await read(second.file,get)
assert.equal(result.manifest.songs[0].artworkUrl,song.artworkUrl)
// 图片按二进制比较，避免文本解码丢失差异。
// assert.equal(await result.avatar.text(),await avatar.text())
assert.deepEqual(await bytes(result.avatar),await bytes(avatar))
await assert.rejects(read(second.file,name=>name.startsWith('_uta-cover-')?null:get(name)))
await assert.rejects(read(second.file,name=>name.startsWith('_uta-cover-')?new Blob([Buffer.alloc(cover.length)]):get(name)))
await assert.rejects(read(second.file.slice(0,-2),get))
// 独立构造其他客户端的 GZIP，不依赖压缩级别、时间戳或 JSON 键顺序。
const foreign=gzipSync(JSON.stringify({version:2,songs:[song].map(({artworkUrl,...s})=>s)}),{level:1})
const mixed=new Blob([gzipSync(JSON.stringify({...root,avatar:null,catalog:{size:foreign.length,sha256:hash(foreign)}}))])
const other=await read(mixed,name=>name==='_uta-catalog-'+hash(foreign)+'.bin'?new Blob([foreign]):null)
assert.equal(other.manifest.songs[0].title,song.title)
console.log('PASS S4 · 精简快照、附件复用、异构 GZIP、缺件及损坏拒绝')
