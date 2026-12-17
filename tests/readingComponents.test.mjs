import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let server, AnnotatedLine, SettingsDialog
let AndroidSingAlong
before(async () => {
  // 旧测试服务会监听本机测试浏览器缓存，Windows 锁定的 Cookie 文件会导致测试异常。
  // server = await createServer({ ssr: { external: ['@faanau/kuromoji'] }, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  // 排除不属于源码的工具与虚拟环境目录，避免锁文件干扰组件回归测试。
  server = await createServer({ ssr: { external: ['@faanau/kuromoji'] }, server: { middlewareMode: true, watch: { ignored: ['**/.tools/**', '**/server/.venv/**'] } }, appType: 'custom', logLevel: 'silent' })
  AnnotatedLine = (await server.ssrLoadModule('/src/components/AnnotatedLine.jsx')).default
  SettingsDialog = (await server.ssrLoadModule('/src/components/SettingsDialog.jsx')).default
  AndroidSingAlong = (await server.ssrLoadModule('/src/components/AndroidSingAlong.jsx')).default
})
after(async () => { await server?.close() })

// 同时检查逐句与跟唱的实际标记，避免只验证读音数据却漏掉显示层再次隐藏假名。
test('跨空格相邻汉字各自显示可靠假名，四种模式和上下罗马音共用人工校正',()=>{
 const tokens=[{index:0,surface:'森',reading:'もり'},{index:1,surface:' ',reading:'',is_symbol:true},{index:2,surface:'君',reading:'きみ'}]
 const song={id:'s',title:'原创',language:'ja',lines:[{id:0,text:'森 君',romaji:'mo ri ki mi'}]}
 for(const romajiPosition of ['above','below'])for(const readingStyle of ['hiragana','romaji','both','none']){
  const props={tokens,corrections:{},songId:'s',lineId:0,mode:readingStyle==='none'?'original':'reading',interactive:false,readingStyle,romajiPosition,importedRomaji:'mo ri ki mi'}
  const htmls=[renderToStaticMarkup(createElement(AnnotatedLine,props)),renderToStaticMarkup(createElement(AndroidSingAlong,{...props,song,annotations:[{id:0,tokens}],audioReady:true}))]
  for(const html of htmls){
   if(['hiragana','both'].includes(readingStyle)){assert.match(html,/grid-row:1[^>]*>もり/);assert.match(html,/grid-row:1[^>]*>きみ/)}
   else assert.doesNotMatch(html,/word-han-kana/)
   if(['romaji','both'].includes(readingStyle))assert.match(html,/morikimi/)
  }
 }
 const cleared=renderToStaticMarkup(createElement(AnnotatedLine,{tokens,corrections:{'s:0:0':'','s:0:2':''},songId:'s',lineId:0,mode:'reading',interactive:false,readingStyle:'both',importedRomaji:'mo ri ki mi'}))
 assert.doesNotMatch(cleared,/>もり|>きみ|morikimi/)
})

// 紧凑布局仍保留已有解析的管理入口、生成中禁用及调用费用提示。
test('更多紧凑操作保留独立开关、解析管理与生成状态',async()=>{
  const Actions=(await server.ssrLoadModule('/src/components/StudyMoreActions.jsx')).default
  const props={language:'ja',showTranslation:true,onTranslation(){},timestampEditing:true,onTimestampEditing(){},ready:2,total:10,generating:true,hasAnalyses:true,onRegenerate(){},onDeleteAnalyses(){}}
  const html=renderToStaticMarkup(createElement(Actions,props))
  assert.match(html,/aria-label="显示翻译" aria-pressed="true"/)
  assert.match(html,/aria-label="调试时间戳模式" aria-pressed="true"/)
  assert.match(html,/disabled=""[^>]*>正在后台生成/)
  assert.match(html,/disabled=""[^>]*>重新生成整曲解析/)
  assert.match(html,/删除整曲解析/);assert.match(html,/可能产生调用费用/)
  assert.doesNotMatch(html,/查看读音、分词建议及历史记录/)
  const other=renderToStaticMarkup(createElement(Actions,{...props,language:'other'}))
  assert.doesNotMatch(other,/复核歌词/);assert.match(other,/生成/)
})

// 上下位置只改显示布局，来源读音、校正及汉字假名必须完全一致。
test('逐句和跟唱支持上下罗马音且保留汉字上方假名及人工读音', async () => {
  const tokens = [{index:0,surface:'伝え',reading:'つたえ'},{index:1,surface:'は',reading:'は',part_of_speech:'助詞'}]
  const corrections = {'s:0:0':'つたえ'}, snapshot = JSON.stringify({tokens,corrections})
  const song = {id:'s',title:'原创',language:'ja',lines:[{id:0,text:'伝えは'}]}
  for (const position of ['above','below']) {
    for (const readingStyle of ['both','romaji','hiragana','none']) {
      const props = {corrections,readingStyle,romajiPosition:position}
      const lesson = renderToStaticMarkup(createElement(AnnotatedLine,{...props,tokens,songId:'s',lineId:0,mode:readingStyle==='none'?'original':'reading',interactive:false}))
      const sing = renderToStaticMarkup(createElement(AndroidSingAlong,{...props,song,annotations:[{id:0,tokens}],audioReady:true}))
      for (const html of [lesson,sing]) {
        assert.equal(html.includes('romaji-below'),position==='below'&&readingStyle!=='none')
        if (readingStyle==='both') {
          assert.match(html,/grid-row:1[^>]*>つた/)
          assert.match(html,new RegExp(`word-aligned-romaji[^>]*grid-row:${position==='below'?3:2}[^>]*>tsutae`))
          assert.match(html,new RegExp(`grid-row:${position==='below'?2:3}[^>]*>伝`))
        }
        if (readingStyle==='none') assert.doesNotMatch(html,/word-aligned-(romaji|kana)/)
      }
    }
  }
  assert.equal(JSON.stringify({tokens,corrections}),snapshot)
})

// 主列表只列字体名称；颜真卿内置，其余字体及思源八档都显示按需下载入口。
test('主题字体列表显示所有字体粗细并去除刻明朝', async () => {
  const ThemePanel = (await server.ssrLoadModule('/src/components/ThemePanel.jsx')).default
  const originalStorage = globalThis.localStorage
  try {
    for (const font of ['yan', 'flyflower', 'kinghwa', 'sourcehan', 'sourcehan_bold', 'sourcehan_sc_heavy']) {
      globalThis.localStorage = { getItem: () => JSON.stringify({ font }) }
      const html = renderToStaticMarkup(createElement(ThemePanel))
      const main = html.match(/<select aria-label="应用字体"[^>]*>([\s\S]*?)<\/select>/)?.[1]
      assert.ok(main)
      // 加入新的按需圆体预设后，主列表共有八项。
      // assert.equal((main.match(/<option /g) || []).length, 7)
      assert.equal((main.match(/<option /g) || []).length, 8)
      assert.match(main, /霞鹜 975 圆体/)
      assert.ok(main.includes('思源宋体'))
      assert.ok(!main.includes('刻明朝') && !main.includes('思源宋体·'))
      const label = font.startsWith('sourcehan') ? '思源宋体' : font === 'yan' ? '颜真卿多宝塔碑' : font === 'kinghwa' ? '京华老宋体' : '飞花宋体'
      const weight = html.match(new RegExp(`<select aria-label="${label}粗细"[^>]*>([\\s\\S]*?)<\\/select>`))?.[1]
      assert.ok(weight)
      if (!font.startsWith('sourcehan')) {
        assert.equal((weight.match(/<option /g) || []).length, 1)
        assert.match(weight, />常规<\/option>/)
      } else {
        assert.equal((weight.match(/<option /g) || []).length, 8)
        for (const name of ['极细', '细', '常规', '中', '半粗', '粗', '特粗（CN）', '特粗（SC）']) assert.ok(weight.includes(`>${name}</option>`))
        assert.match(weight, new RegExp(`value="${font}" selected=""`))
      }
      // 旧断言仅四档远程字重需要下载；修正包除颜真卿外都从仓库按需获取。
      // assert.equal(html.includes('下载并应用'), font === 'sourcehan_sc_heavy')
      assert.equal(html.includes('下载并应用'), font !== 'yan')
      // 导入入口始终可见；仓库字体未缓存时不显示删除按钮。
      assert.match(html, /从文件导入字体/)
      assert.match(html, /选择本机字体文件/)
      assert.doesNotMatch(html, /删除已下载字体/)
    }
  } finally { globalThis.localStorage = originalStorage }
})

// 重新打开有效结果即可试听，不能因查看缓存而再次调用AI；无音频时禁用播放。
test('AI复核缓存结果提供对应句试听和暂停，关闭重开无需重新复核',async()=>{
  const Review=(await server.ssrLoadModule('/src/components/LyricAiReview.jsx')).default
  const song={id:'test',lines:[{id:10,text:'歌'},{id:20,text:'夢'}]}
  const initialResult={suggestions:[{line_id:20,token_index:0,surface:'夢',suggested_reading:'ゆめ',reason:'待校对'}],issues:[]}
  const html=renderToStaticMarkup(createElement(Review,{song,initialResult,audioReady:true,playingLineId:20}))
  assert.match(html,/暂停第 2 句/)
  assert.match(html,/暂停试听/)
  assert.match(html,/重新复核/)
  assert.ok(!html.includes('开始复核'))
  const disabled=renderToStaticMarkup(createElement(Review,{song,initialResult,audioReady:false}))
  assert.match(disabled,/disabled=""[^>]*aria-label="试听第 2 句"/)
})

// 空读音不输出 ruby，歌词仍在；再次打开编辑器时输入框保持留空。
test('取消注音在逐句、跟唱和再次编辑中一致', async () => {
  const tokens = [{ index: 0, surface: '明日', reading: 'あした' }]
  const corrections = { 'test:0:0': '' }
  // 原样本未声明语言；纯汉字样本现在需明确为日语，继续验证主动留空的旧行为。
  // const song = { id: 'test', title: '测试', artist: 'UTA', lines: [{ id: 0, text: '明日' }] }
  const song = { id: 'test', title: '测试', artist: 'UTA', language:'ja', lines: [{ id: 0, text: '明日' }] }
  for (const readingStyle of ['hiragana', 'romaji', 'both']) {
    for (const interactive of [true, false]) {
      const lesson = renderToStaticMarkup(createElement(AnnotatedLine, { tokens, corrections, songId: 'test', lineId: 0, mode: 'reading', readingStyle, interactive }))
      assert.ok(lesson.includes('明日') && !lesson.includes('<ruby>') && !lesson.includes('あした'))
    }
    const sing = renderToStaticMarkup(createElement(AndroidSingAlong, { song, corrections, annotations: [{ id: 0, tokens }], readingStyle, audioReady: true }))
    assert.ok(sing.includes('明日') && !sing.includes('<ruby>') && !sing.includes('あした'))
  }
  const Editor = (await server.ssrLoadModule('/src/components/LyricLineEditor.jsx')).default
  const markup = renderToStaticMarkup(createElement(Editor, { song, line: song.lines[0], annotation: { tokens }, corrections }))
  assert.match(markup, /value=""/)
  assert.ok(!markup.includes('value="あした"'))
  // 编辑器显示传入的 LRC 翻译，同时支持空字段。
  assert.match(markup, /这一句的翻译/)
  const translated = renderToStaticMarkup(createElement(Editor, { song, line: { ...song.lines[0], translation: '来自 LRC 的翻译' }, annotation: { tokens }, corrections }))
  assert.match(translated, /来自 LRC 的翻译/)
})

function lyric(style, mode = 'reading') {
  return renderToStaticMarkup(createElement(AnnotatedLine, {
    tokens: [{ index: 0, surface: '帰る', reading: 'かえる' }], corrections: { 'test:0:0': 'かえる' },
    songId: 'test', lineId: 0, mode, readingStyle: style,
  }))
}

test('ruby display switches scripts without changing original lyrics or kana suffixes', () => {
  assert.match(lyric('hiragana'), /<ruby>帰<rt lang="ja">かえ<\/rt><\/ruby>る/)
  assert.match(lyric('romaji'), /<ruby>帰<rt lang="ja-Latn">kae<\/rt><\/ruby>る/)
  assert.match(lyric('romaji'), /読音|读音 kaeru/)
})

test('original and hidden practice modes still hide ruby in both scripts', () => {
  for (const style of ['hiragana', 'romaji']) {
    for (const mode of ['original', 'practice']) assert.ok(!lyric(style, mode).includes('<rt'))
  }
})

test('settings offers both options and reflects persisted selection', () => {
  for (const style of ['hiragana', 'romaji']) {
    const markup = renderToStaticMarkup(createElement(SettingsDialog, { initialTab: 'reading', readingStyle: style, onReadingStyleChange: () => {} }))
    assert.match(markup, /注音显示/)
    assert.match(markup, /平假名/)
    assert.match(markup, /罗马音/)
    assert.match(markup, new RegExp(`checked="" value="${style}"`))
  }
})

// 两个模式必须使用同一人工读音，跟唱不输出翻译文或修改颜色标记。
test('跟唱与逐句同步人工注音并隐藏译文和校正变色标记', () => {
  const tokens = [{ index: 0, surface: '明日', reading: 'あした' }]
  const corrections = { 'test:0:0': 'あす' }
  const song = { id: 'test', title: '原创测试', artist: 'UTA', lines: [{ id: 0, text: '明日', translation: '不应显示的译文' }] }
  for (const readingStyle of ['hiragana', 'romaji']) {
    const shared = { tokens, corrections, songId: 'test', lineId: 0, readingStyle }
    const lesson = renderToStaticMarkup(createElement(AnnotatedLine, { ...shared, mode: 'reading' }))
    const sing = renderToStaticMarkup(createElement(AndroidSingAlong, { song, corrections, annotations: [{ id: 0, tokens }], readingStyle, audioReady: true }))
    const expected = readingStyle === 'romaji' ? 'asu' : 'あす'
    assert.match(lesson, new RegExp(`>${expected}</rt>`))
    // 原断言使用 rt；新版安卓按完整词组显示注音层。
    assert.match(sing, new RegExp(`lang="${readingStyle==='romaji'?'ja-Latn':'ja'}">${expected}</span>`))
    assert.ok(!sing.includes('不应显示的译文'))
    assert.ok(!lesson.includes('corrected'))
  }
})

// 安卓静态歌词不能残留可拖选的单词按钮，且原文不显示注音。
test('逐句关闭选词后保留人工注音但不输出选词按钮', () => {
  const props = { tokens:[{ index:0, surface:'明日', reading:'あした' }], corrections:{ 's:0:0':'あす' }, songId:'s', lineId:0, interactive:false }
  const reading = renderToStaticMarkup(createElement(AnnotatedLine, { ...props, mode:'reading' }))
  assert.match(reading, /あす/)
  assert.ok(!reading.includes('<button') && !reading.includes('range-selected'))
  const original = renderToStaticMarkup(createElement(AnnotatedLine, { ...props, mode:'original' }))
  assert.match(original, /明日/)
  assert.ok(!original.includes('<rt'))
})

// 模拟服务验证手机实际请求结构与响应读取，不调用用户付费服务。
test('歌词问答将上下文和追问发送给已配置服务并读取回答', async () => {
  const { postMobileAi } = await server.ssrLoadModule('/src/lib/mobileAi.js')
  const previous = globalThis.fetch
  let received
  globalThis.fetch = async (url, options) => { received = JSON.parse(options.body); return new Response(JSON.stringify({ choices:[{ message:{ content:JSON.stringify({ answer:'结合上下文，这里表示明天。' }) } }] }), { status:200, headers:{ 'Content-Type':'application/json' } }) }
  try {
    const payload = { context:{ current_line:{ text:'明日も歌う', readings:[{ word:'明日', reading:'あす' }] } }, conversation:[{ role:'user', content:'明日什么意思？' },{ role:'assistant', content:'明天' }], question:'为什么读あす？' }
    const answer = await postMobileAi('/api/ai/lyric-chat', payload, { base_url:'https://test.invalid/v1', model:'test', useServerDefault:false })
    assert.equal(answer.answer, '结合上下文，这里表示明天。')
    assert.ok(received.messages[1].content.includes(JSON.stringify(payload)))
  } finally { globalThis.fetch = previous }
})

// 联网开关必须真实走搜索工具，并保留可查看来源，不能只修改提示词。
test('DeepSeek联网问答使用服务端搜索并读取来源', async () => {
  const { postMobileAi } = await server.ssrLoadModule('/src/lib/mobileAi.js')
  const previous = globalThis.fetch
  let received
  globalThis.fetch = async (url, options) => { received={url,body:JSON.parse(options.body)};return new Response(JSON.stringify({ content:[{type:'server_tool_use',name:'web_search'},{type:'web_search_tool_result',content:[{type:'web_search_result',title:'词典来源',url:'https://example.org/dictionary'}]},{type:'text',text:'依据词典与歌词上下文的回答。'}],stop_reason:'end_turn' }),{status:200,headers:{'Content-Type':'application/json'}}) }
  try {
    const result=await postMobileAi('/api/ai/lyric-chat',{context:{current_line:{text:'明日も歌う'}},conversation:[],question:'查询词义'}, {base_url:'https://api.deepseek.com',model:'deepseek-flash',web_search_enabled:true})
    assert.equal(received.url,'https://api.deepseek.com/anthropic/v1/messages')
    assert.equal(received.body.tools[0].type,'web_search_20250305')
    assert.equal(received.body.tools[0].max_uses,2)
    assert.ok(received.body.system.includes('明日も歌う'))
    assert.equal(result.searchUsed,true)
    assert.equal(result.sources[0].url,'https://example.org/dictionary')
    assert.ok(result.answer.includes('歌词上下文'))
  } finally {globalThis.fetch=previous}
})

// 双层汉字注音和完整读音行必须在两种练习中采用相同人工读音。
test('双注音在逐句与跟唱同步，跟唱提供更多入口', () => {
  const tokens = [{ index:0, surface:'明日', reading:'あした' }, { index:1, surface:'は', reading:'は', part_of_speech:'助詞・係助詞' }]
  const corrections = { 's:0:0':'あす' }
  const song = { id:'s', title:'测试', artist:'UTA', lines:[{ id:0, text:'明日は', translation:'不能显示' }] }
  const lesson = renderToStaticMarkup(createElement(AnnotatedLine, { tokens, corrections, songId:'s', lineId:0, readingStyle:'both', mode:'reading', interactive:false }))
  const sing = renderToStaticMarkup(createElement(AndroidSingAlong, { song, annotations:[{ id:0, tokens }], corrections, readingStyle:'both', audioReady:true }))
  for (const html of [lesson, sing]) {
    assert.match(html, /lang="ja">あす<\/span>/)
    assert.match(html, /lang="ja-Latn">asu<\/span>/)
    assert.ok(!html.includes('あした') && !html.includes('corrected'))
  }
  assert.match(sing, /更多跟唱选项/)
  // 原整句行断言：/あす は\nasu wa/；现在逐词对齐显示助词 wa。
  assert.match(sing, /lang="ja-Latn">wa<\/span>/)
  assert.ok(!sing.includes('不能显示'))
  const original = renderToStaticMarkup(createElement(AnnotatedLine, { tokens, corrections, songId:'s', lineId:0, readingStyle:'both', mode:'original', interactive:false }))
  assert.ok(!original.includes('<rt'))
})

test('共用注音菜单包含三种选项并反映当前选择', async () => {
  const ReadingStyleOptions = (await server.ssrLoadModule('/src/components/ReadingStyleOptions.jsx')).default
  for (const readingStyle of ['hiragana', 'romaji', 'both']) {
    const html = renderToStaticMarkup(createElement(ReadingStyleOptions, { readingStyle, onReadingStyle:()=>{} }))
    assert.match(html, /假名＋罗马音/)
    assert.equal((html.match(/type="radio"/g)||[]).length, 3)
    assert.match(html, new RegExp(`checked="" value="${readingStyle}"`))
  }
})

// 自带罗马音同时用于 ruby，整句行保留平台拼写，继续隐藏译文。
test('跟唱自带罗马音优先用于 ruby 与整句行', () => {
  const song = {id:'s',title:'原创',artist:'UTA',lines:[{id:0,text:'夢',translation:'不要显示',romaji:'yu me'}]}
  const tokens = [{index:0,surface:'夢',reading:'ゆめ'}]
  for (const readingStyle of ['romaji','both']) {
    const html = renderToStaticMarkup(createElement(AndroidSingAlong,{song,annotations:[{id:0,tokens}],corrections:{},readingStyle,audioReady:true}))
    // 来源音节拼写合并为词级罗马音，原有整句重复行取消。
    assert.ok(html.includes('yume') && !html.includes('不要显示'))
    if(readingStyle==='both')assert.match(html, /lang="ja">ゆめ/)
    else assert.match(html, /lang="ja-Latn">yume/)
  }
})

// 显示偏好不能删除人工读音，重新切换时仍使用原有校正。
test('不注音保留纯原文与人工校正，字典未就绪时也可阅读',async()=>{
  const Reading=(await server.ssrLoadModule('/src/components/ReadingLyric.jsx')).default
  const tokens=[{index:0,surface:'庭',reading:'にわ'}],corrections={'test:0:0':'その'}
  const plain=renderToStaticMarkup(createElement(Reading,{tokens,corrections,songId:'test',lineId:0,readingStyle:'none',stacked:true}))
  assert.ok(plain.includes('庭')&&!plain.includes('にわ')&&!plain.includes('その')&&!plain.includes('<ruby'))
  assert.equal(corrections['test:0:0'],'その')
  const fallback=renderToStaticMarkup(createElement(AnnotatedLine,{text:'庭（にわ）で',interactive:false,mode:'original',readingStyle:'none'}))
  assert.ok(fallback.includes('庭で')&&!fallback.includes('にわ'))
})

test('统一学习页的学习进度在歌曲封面下方独立成行',async()=>{
  const {AndroidStudyHeader}=await server.ssrLoadModule('/src/components/AndroidStudyPlayer.jsx')
  const html=renderToStaticMarkup(createElement(AndroidStudyHeader,{song:{title:'原创测试',artist:'UTA',lines:[{id:0}]},learned:0}))
  assert.match(html,/<\/button><\/div><div class="android-study-progress">/)
  assert.match(html,/0 \/ 1 句已掌握/)
})

// 统一播放器两侧按钮要在两种模式都可见，当前模式的按钮直接提示下一次切换目标。
test('学习播放器直接切换模式并显示三横线选歌入口',async()=>{
  const Player=(await server.ssrLoadModule('/src/components/AndroidStudyPlayer.jsx')).default
  const {StudyTransport}=await import('../src/lib/studyTransport.js')
  const transport=new StudyTransport()
  const props={transport,rate:1,song:{title:'原创测试',language:'ja',lines:[]},ready:0,total:0}
  const sentence=renderToStaticMarkup(createElement(Player,props))
  assert.match(sentence,/aria-label="切换到跟唱练习"/)
  // 原三横线在左侧打开完整选歌页；新版入口应在播放键之后。
  assert.match(sentence,/class="study-central-play"[\s\S]*class="study-song-trigger" aria-label="快捷选歌"/)
  assert.doesNotMatch(sentence,/aria-label="选择练习模式"/)
  transport.setMode('continuous')
  const continuous=renderToStaticMarkup(createElement(Player,props))
  assert.match(continuous,/aria-label="切换到逐句学习"/)
  assert.match(continuous,/>跟唱练习<\/button>/)
  assert.match(continuous,/aria-label="快捷选歌"/)
})

// 跟读设置与播放器使用同一个状态源，停顿中播放键变为停止，时间戳调试隐藏入口。
test('跟读面板默认数值、停顿反馈与计时调试入口互斥',async()=>{
  const Player=(await server.ssrLoadModule('/src/components/AndroidStudyPlayer.jsx')).default
  const Panel=(await server.ssrLoadModule('/src/components/StudyRepeatPanel.jsx')).default
  const {StudyTransport}=await import('../src/lib/studyTransport.js')
  const song={lines:[{id:0,start:1},{id:3,start:3}]}
  let clock=0
  const transport=new StudyTransport({now:()=>clock})
  transport.configure({enabled:true,song})
  const render=(props={})=>renderToStaticMarkup(createElement(Player,{transport,song,rate:1,...props}))
  assert.match(render(),/aria-label="循环跟读" aria-pressed="false"/)
  assert.doesNotMatch(render({timestampEditing:true}),/aria-label="循环跟读"/)
  const controls=renderToStaticMarkup(createElement(Panel,{transport}))
  assert.match(controls,/aria-pressed="true">3遍/)
  assert.match(controls,/aria-pressed="true">2秒/)
  // 两个自定义入口替代 10 遍和 5 秒，旧值进入面板仍可编辑。
  assert.equal((controls.match(/>自定义<\/button>/g)||[]).length,2)
  assert.doesNotMatch(controls,/>10遍<|>5秒</)
  transport.setRepeat({count:10,gap:5})
  const previous=renderToStaticMarkup(createElement(Panel,{transport}))
  assert.match(previous,/aria-label="自定义循环次数"[^>]+value="10"/)
  assert.match(previous,/aria-label="自定义句间停顿"[^>]+value="5"/)
  transport.setRepeat({count:3,gap:2})
  transport.playLine(0)
  assert.match(render(),/第 1 \/ 3 遍/)
  clock=2200
  transport.tick()
  assert.match(render(),/2 秒后播放第 2 遍/)
  assert.match(render(),/aria-label="停止本轮跟读"/)
})

// 来源、字典、括号及人工读音先确定优先级，再映射汉字显示；保存数据不可被显示层改写。
test('所有来源最终只在汉字上显示假名，来源和人工读音仍优先',async()=>{
  const Reading=(await server.ssrLoadModule('/src/components/ReadingLyric.jsx')).default
  const cases=[
    {surface:'伝え',reading:'つたえ',source:'tsutae',han:'つた'},
    {surface:'抱きしめ',reading:'ほうきしめ',source:'dakishime',han:'だ'},
    {surface:'抱（だ）きしめ',reading:'ほうきしめ',source:'',han:'だ'},
    {surface:'抱きしめ',reading:'だきしめ',source:'',han:'だ'},
  ]
  for(const c of cases){
    const tokens=[{index:0,surface:c.surface,reading:c.reading}],snapshot=JSON.stringify(tokens)
    for(const readingStyle of ['hiragana','both']){
      const html=renderToStaticMarkup(createElement(Reading,{tokens,corrections:{},songId:'test',lineId:0,readingStyle,stacked:true,importedRomaji:c.source}))
      assert.ok(html.includes(`>${c.han}</span>`));assert.ok(!html.includes('>つたえ</span>')&&!html.includes('>だきしめ</span>'))
      assert.equal(JSON.stringify(tokens),snapshot)
    }
  }
  const corrections={'test:0:0':'かかえ'},tokens=[{index:0,surface:'抱え',reading:'ほうえ'}],snapshot=JSON.stringify(corrections)
  const html=renderToStaticMarkup(createElement(Reading,{tokens,corrections,songId:'test',lineId:0,readingStyle:'both',stacked:true,importedRomaji:'houe'}))
  assert.ok(html.includes('>かか</span>'));assert.equal(JSON.stringify(corrections),snapshot)
})

// 来源无法对齐时，假名模式仍显示词典假名，但歌词下方没有提示。
test('假名模式隐藏未对齐提示并保留词典假名',async()=>{
  const Reading=(await server.ssrLoadModule('/src/components/ReadingLyric.jsx')).default
  const props={tokens:[{index:0,surface:'君',reading:'きみ'},{index:1,surface:'は',reading:'は'},{index:2,surface:'夢',reading:'ゆめ'}],songId:'test',lineId:0,stacked:true,importedRomaji:'to ra wa re ta'}
  const hiragana=renderToStaticMarkup(createElement(Reading,{...props,readingStyle:'hiragana'}))
  assert.match(hiragana,/>きみ<\/span>/)
  assert.doesNotMatch(hiragana,/word-aligned-unresolved/)
  const both=renderToStaticMarkup(createElement(Reading,{...props,readingStyle:'both'}))
  assert.match(both,/word-aligned-unresolved.*to ra wa re ta/)
})

// 使用手机同款词典验证真实分类，再校验最终汉字段显示，避免只靠手写助词标签掩盖问题。
test('手机词典把本当は收作副词时，新旧分词的汉字假名均能显示',async()=>{
  const {default:kuromoji}=await import('@faanau/kuromoji')
  const {toHiragana}=await import('wanakana')
  const {splitKanjiOkuriganaTokens}=await import('../src/lib/defaultSegmentation.js')
  const tokenizer=await new Promise((resolve,reject)=>kuromoji.builder({dicPath:'node_modules/@faanau/kuromoji/dict/'}).build((error,result)=>error?reject(error):resolve(result)))
  const raw=tokenizer.tokenize('本当は誰が救われたくて').map((token,index)=>({index,surface:token.surface_form,reading:toHiragana(token.reading||token.surface_form),dictionary_form:token.basic_form,part_of_speech:[token.pos,token.pos_detail_1].filter(value=>value&&value!=='*').join('・')}))
  const Reading=(await server.ssrLoadModule('/src/components/ReadingLyric.jsx')).default
  for(const input of [raw,splitKanjiOkuriganaTokens(raw)]){
    const snapshot=JSON.stringify(input)
    const html=renderToStaticMarkup(createElement(Reading,{tokens:input,corrections:{},songId:'test',lineId:13,readingStyle:'hiragana',stacked:true,importedRomaji:'ho n to u wa da re ga su ku wa re ta ku te'}))
    for(const reading of ['ほんとう','だれ','すく'])assert.ok(html.includes(`>${reading}</span>`),`缺少汉字假名：${reading}`)
    assert.ok(!html.includes('>ほんとうわ</span>')&&!html.includes('>ほんとうは</span>'))
    assert.equal(JSON.stringify(input),snapshot)
  }
})
