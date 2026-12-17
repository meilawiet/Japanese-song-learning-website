import assert from 'node:assert/strict'
import {before,after,test} from 'node:test'
import {createServer} from 'vite'
import {createElement as h} from 'react'
import {renderToStaticMarkup as render} from 'react-dom/server'

// 用真实歌曲库渲染个人页，验证不包含示例数据或已失效的歌词记录。
let server,Mine,Library,Cloud,Panel,History,Review
before(async()=>{
  server=await createServer({server:{middlewareMode:true,watch:null},appType:'custom',logLevel:'silent'})
  const load=async path=>(await server.ssrLoadModule('/src/'+path+'.jsx')).default
  Mine=await load('android-ui/AndroidMine')
  Library=await load('components/AndroidSongLibrary')
  Cloud=await load('android-ui/CloudPage')
  History=(await server.ssrLoadModule('/src/android-ui/CloudPage.jsx')).CloudHistory
  Review=(await server.ssrLoadModule('/src/android-ui/CloudSheets.jsx')).CloudReview
  Panel=await load('components/WebDavPanel')
})
after(async()=>server?.close())

test('我的默认显示音乐歌单、熟词本和最近入口',()=>{
  // 明确模拟歌曲已加载，未加载时展示占位文案。
  const props={songsReady:true,songs:[{id:'x',title:'歌曲甲',lines:[{id:'a'}]}],search:'',artworkFor:()=>null,learnedBySong:{x:['a','old']},playlists:[]}
  const html=render(h(Library,{...props,renderMine:a=>h(Mine,{...props,...a,words:9,level:'N4',recent:props.songs[0]})}))
//   for(const label of ['最近','全部歌曲','我的歌单','云同步','1/1 句','继续学习 · 歌曲甲'])assert.ok(html.includes(label),label)
  for(const label of ['<h1>我的</h1>','最近','音乐','熟词本','我的收藏','1 首歌曲','云同步','继续学习 · 歌曲甲'])assert.ok(html.includes(label),label)
  assert.doesNotMatch(html,/全部歌曲|我的歌单|更多操作：歌曲甲/)
  assert.doesNotMatch(html,/>已掌握<|>最近学习</)
})

// 空列表和多个自定义歌单都只在音乐列表末尾显示一个新建入口。
test('新建歌单位于最后一张歌单之后，加载期间禁用',()=>{
  const music=(playlists,songsReady=true)=>render(h(Mine,{visibleSongs:[],playlists,songsReady,artworkFor:()=>null}))
  for(const lists of [[],[{id:'a',name:'通勤',songIds:[]},{id:'b',name:'夜晚',songIds:[]}]]) {
    const html=music(lists)
    assert.equal(html.split('新建歌单').length,2)
    assert.ok(html.indexOf('新建歌单')>html.indexOf('我的收藏'))
    for(const list of lists)assert.ok(html.includes(list.name)&&html.indexOf('新建歌单')>html.lastIndexOf(list.name))
    assert.match(html,/新建歌单<\/span><\/button><\/div><\/div>/)
  }
  assert.match(music([],false),/mine-create"><button[^>]*disabled/)
})

test('独立云备份页面与设置表单共用传输组件，未加载时不显示已连接',()=>{
  const html=render(h(Panel,{onBack(){}}))
  // 新配置按钮明确标记服务类型。原 assert.match(html,/配置云同步/)
  assert.match(html,/配置 WebDAV/)
  assert.doesNotMatch(html,/已连接|type="password"/)
  assert.match(render(h(Panel)),/type="password"/)
})

test('备份只展示下载预览，最新在前，保留学习记录提示',()=>{
  const html=render(h(History,{connected:true,ready:true,config:{auto:true,syncSeconds:86400,url:'https://dav.jianguoyun.com/dav/'},files:[
    {name:'a',modified:'2026-12-01',size:1048576},{name:'b',modified:'2026-12-02',size:2097152}
  ]}))
  assert.ok(html.indexOf('2.0 MB')<html.indexOf('1.0 MB'))
  assert.equal(html.match(/下载并预览/g).length,2)
  assert.match(html,/保留本机学习记录/)
  // 周期只在首页展示。原 assert.match(html,/24 小时/)
  assert.match(render(h(Cloud,{files:[],config:{url:"test",username:"test",password:"test",auto:true,syncSeconds:86400}})),/24 小时/)
  assert.doesNotMatch(html,/覆盖当前数据/)
})

// 核对本机播放顺序、去重及历史页独立于旧库。
test('播放历史仅列本机已播放的在库歌曲',async()=>{
  const {readPlayedIds,updatePlayedIds}=await import('../src/lib/recentSongs.js')
  const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
  for(const id of ['a','b','c','b'])updatePlayedIds(storage,id)
  assert.deepEqual(readPlayedIds(storage),['b','c','a'])
  updatePlayedIds(storage,'c',true)
  assert.deepEqual(readPlayedIds(storage),['b','a'])
  const {PlayHistory}=await server.ssrLoadModule('/src/android-ui/AndroidMine.jsx')
  const props={songs:[{id:'b',title:'播放过'},{id:'x',title:'未听'}],artworkFor:()=>null}
  const html=render(h(PlayHistory,{...props,ids:readPlayedIds(storage)}))
  assert.match(html,/播放过/)
  assert.doesNotMatch(html,/未听|导入|歌单|最近学习|歌曲库/)
  assert.match(render(h(PlayHistory,{...props,ids:[]})),/还没有播放记录/)
})

// 云同步按模式展示；手动时不误显示定时，自动发现后需用户再次确认。
// test('手动模式与待核对快照保留独立的预览和跳过入口',()=>{
//   const pending={count:1,similar:1,remaining:1}
//   const html=render(h(Cloud,{connected:true,ready:true,config:{url:'https://example.test/',username:'test',password:'fake'},
//     files:[],state:{pending,log:[{time:1,message:'已检查'}]},review:{diff:{added:[{id:'b',title:'歌曲乙'}]}}}))
//   for(const label of ['手动','立即同步','待核对','可能重复','歌曲乙','跳过本次','同步记录','已检查'])assert.ok(html.includes(label),label)
//   assert.doesNotMatch(html,/24 小时|整份覆盖/)
// })
//
//
// 首页只显示状态，核对面板展示通过身份识别的结果。
test('待核对入口直接查看变更，未展开时不显示明细和覆盖操作',()=>{
  const html=render(h(Cloud,{connected:true,ready:true,config:{url:'https://example.test/',username:'test',password:'fake'},
    files:[],state:{pending:{count:2,similar:1},log:[{time:1,message:'已检查'}]}}))
  for(const label of ['手动','实时','定时','待核对','可能重复','查看变更','历史备份','同步记录'])assert.ok(html.includes(label),label)
  assert.doesNotMatch(html,/立即同步|已检查|整份覆盖|启动时检查|跳过本次/)
  const preview={manifest:{songs:[]},summary:{newSongs:[{title:'歌曲乙',id:'b'}],added:1,blocked:[{id:'c',title:'歌曲丙',learned:38,reason:'疑似同曲'}],matched:[]}}
  const sheet=render(h(Review,{preview:{...preview,syncReview:{source:'sync'}}}))
  for(const text of ['核对云端变更','只添加 1 首新歌','歌曲乙','歌曲丙','本机已掌握 38 句','疑似重复','跳过本次'])assert.ok(sheet.includes(text),text)
  assert.doesNotMatch(sheet,/整份覆盖/)
  assert.match(render(h(Review,{preview})),/整份覆盖恢复/)
})

// 使用不同服务时入口名称一致，设置表单继续提供三种调度选项。
test('WebDAV 名称不绑定服务商，连接设置共享主题和敏感内容开关',()=>{
  for(const host of ['dav.jianguoyun.com','cloud.example.test']){
    const html=render(h(Cloud,{connected:true,ready:true,files:[],config:{url:'https://'+host+'/dav/',username:'test',password:'test'}}))
    assert.match(html,/WebDAV 已连接/)
    assert.doesNotMatch(html,/坚果云|jianguoyun|cloud\.example\.test|class="coast/)
    assert.match(html,/立即同步/)
  }
  const fields=render(h(Panel))
  for(const label of ['服务器连接','同步方式','上传范围','手动','实时','定时','包含 API Key'])assert.ok(fields.includes(label))
  assert.match(fields,/type="password"/)
})

// S3 管理不影响原来的手动预览，每份快照是否可保留由本机回执决定。
test('S3 快照展示本机来源、容量、保留和清理入口',()=>{
  const owner='a'+'1'.repeat(32)
  const f={name:'UTA-2026-12-16T01-00-00-000Z-'+owner+'-11111111.uta-backup',size:1048576,modified:'2026-12-16'}
  const plan={owner,devices:[],total:f.size,bytes:f.size,remove:[f],pinned:new Set(),verified:[f]}
  const html=render(h(History,{files:[f],config:{url:'https://example.org/',username:'x',password:'test'},connected:true,ready:true,plan}))
  for(const label of ['备份管理','本机','保留最近 5 份','清理历史备份','下载并预览'])assert.ok(html.includes(label),label)
  assert.match(render(h(Panel)),/上传后自动清理/)
})

// 真实分类、查询和渲染一起检查，防止自定义歌单又打开完整歌曲库。
test('我的收藏包含全部歌曲，自定义歌单独立筛选和管理',async()=>{
  const {MinePlaylist}=await server.ssrLoadModule('/src/android-ui/AndroidMine.jsx')
  const songs=[{id:'x',title:'歌曲甲',lines:[{id:'a'}],lyricsOnly:true},{id:'y',title:'歌曲乙',cloudPending:true}]
  const playlists=[{id:'p',name:'通勤',songIds:['x','已删除']},{id:'q',name:'夜晚',songIds:[]}]
  const base={songs,playlists,learnedBySong:{x:['a','old']},artworkFor:()=>null,songsReady:true}
  const detail=(playlistId,search='')=>render(h(Library,{...base,search,initialTab:playlistId?'playlist:'+playlistId:'all',
    renderMine:actions=>h(MinePlaylist,{...base,...actions,playlistId,search,allSongs:songs})}))
  const all=detail(null),custom=detail('p')
  for(const label of ['我的收藏','2 首歌曲','待下载','仅歌词','歌曲甲','歌曲乙','导入歌曲'])assert.ok(all.includes(label),label)
  for(const label of ['通勤','1 首歌曲','歌曲甲','1/1 句','搜索歌单','排序','管理歌单','添加歌曲'])assert.ok(custom.includes(label),label)
  assert.doesNotMatch(all+custom,/歌曲库|最近学习|android-library-tabs/)
  assert.doesNotMatch(custom,/歌曲乙|我的收藏|导入歌曲/)
  assert.match(detail('p','歌曲乙'),/没有匹配的歌曲/)
  assert.match(detail('q'),/这张歌单还没有歌曲/)
  assert.doesNotMatch(detail('missing'),/歌曲甲|歌曲乙/)
})

// 底栏和熟词本的内嵌模式分别检查。
test('底栏只保留学习和我的，嵌入的熟词本仍能移出单词',async()=>{
  const {AndroidBottomNav}=await server.ssrLoadModule('/src/android-ui/AndroidHome.jsx')
  const {default:Words}=await server.ssrLoadModule('/src/components/MasteredWords.jsx')
  const nav=render(h(AndroidBottomNav,{activeTab:'mine'}))
  assert.deepEqual([...nav.matchAll(/<small>(.*?)<\/small>/g)].map(m=>m[1]),['学习','我的'])
  const book=render(h(Words,{embedded:true,words:[{surface:'君',dictionary_form:'君',language:'ja',reading:'きみ'}]}))
  assert.match(book,/君.*移出/)
  assert.doesNotMatch(book,/<h1>/)
})

// 收藏行保留打开全库的主按钮，右侧可单独调整封面。
test('收藏封面在我的页显示最新歌曲图，无图时保留爱心',()=>{
  const props={visibleSongs:[{id:'a',createdAt:1},{id:'b',createdAt:2}],artworkFor:s=>({artworkUrl:s.id+'.jpg'})}
  const html=render(h(Mine,props))
  assert.match(html,/aria-label="我的收藏的封面"/)
  assert.match(html,/src="b.jpg"/)
  assert.match(html,/aria-label="设置我的收藏封面"/)
  const empty=render(h(Mine,{visibleSongs:[]}))
  assert.match(empty,/lucide-heart/)
  assert.doesNotMatch(empty,/<img /)
})

// 上传是独立按钮，只有设置行保留跳转图标。
test('云同步单独上传入口不带导航箭头，无配置时不能上传',()=>{
  const config={url:'https://example.org/dav',username:'test',password:'fake'}
  const row=props=>render(h(Cloud,{files:[],config,ready:true,...props})).split('dav-manual-upload">')[1].split('</div>')[0]
  assert.doesNotMatch(render(h(Cloud,{files:[],config:{}})),/dav-manual-upload/)
  assert.match(row({}),/aria-haspopup="dialog"[^>]*>上传</)
  assert.doesNotMatch(row({}),/chevron-right|disabled/)
  for(const props of [{busy:'同步'},{loading:true},{ready:false} ])assert.match(row(props),/disabled/)
})
