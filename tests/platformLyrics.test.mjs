import assert from 'node:assert/strict'
import test from 'node:test'
import { searchPlatformSongs, fetchPlatformLyrics, parsePlatformJson, mergePlatformTracks, timedTrack, LYRIC_SOURCES } from '../src/lib/platformLyrics.js'
import { lyricsRecordToFile, searchSyncedLyrics } from '../src/lib/onlineLyrics.js'
import { parseLrcFile } from '../src/lib/localSongStore.js'
import { createLearningBackup, inspectLearningBackup, songsFromLearningBackup } from '../src/lib/learningBackup.js'

// 模拟巡检中的单次连接超时，验证重试继承关键词，取消和限流不会重试。
test('LRCLIB 暂时超时可恢复，取消和 HTTP 429 直接结束', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const result = [{ id: 7, trackName: '测试歌', plainLyrics: '测试歌词' }]
  const seen = []
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    seen.push(url)
    if (seen.length > 1) return Promise.resolve(Response.json(result))
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      reject(new DOMException('超时', 'AbortError'))
    }, { once: true }))
  })
  const pending = searchSyncedLyrics('测试歌')
  t.mock.timers.tick(10000)
  assert.equal((await pending)[0].id, 'lrclib:7')
  assert.equal(seen.length, 2)
  assert.equal(seen[0], seen[1])
  t.mock.restoreAll()

  let requests = 0
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    if (requests === 1) return new Response(null, { status: 429 })
    controller.abort()
    throw new TypeError('网络连接中断')
  })
  await assert.rejects(searchSyncedLyrics('测试歌'), /请求过多/)
  await assert.rejects(searchSyncedLyrics('测试歌', controller.signal), { name: 'AbortError' })
  assert.equal(requests, 2)
})

// 只用自创歌词与模拟平台，不把实际返回的商业歌词加入仓库。
test('网易云三轨获取到文件导入保留纯汉字原文及英语，不以翻译语言猜测轨道', async () => {
  const requests = []
  const request = async url => {
    requests.push(url)
    return url.includes('search/get') ? { code: 200, result: { songs: [{ id: 123, name: '原创测试', artists: [{ name: 'UTA' }], duration: 10000 }] } }
      : { code: 200, lrc: { lyric: '[00:01]空を見よう\n[00:02]星光 夜空\n[00:03]Sing with me' }, tlyric: { lyric: '[00:01]看天空\n[00:02]ほしの光\n[00:03]和我一起唱' }, romalrc: { lyric: '[00:01]so ra wo mi yo u\n[00:02]sei kou yo zo ra' } }
  }
  const [song] = await searchPlatformSongs('netease', '原创测试', undefined, request)
  const fetched = await fetchPlatformLyrics(song, undefined, request)
  assert.deepEqual(fetched.trackSummary, { original: 3, translation: 3, romaji: 2, unmatched: 0 })
  const parsed = await parseLrcFile(lyricsRecordToFile(fetched))
  assert.deepEqual(parsed.lines.map(row => [row.text, row.translation, row.romaji || '']), [['空を見よう', '看天空', 'so ra wo mi yo u'], ['星光 夜空', 'ほしの光', 'sei kou yo zo ra'], ['Sing with me', '和我一起唱', '']])
  assert.ok(!parsed.lines.some(row => row.text.includes('[uta-')))
  // 生成的预览数据仍沿用现有备份格式，恢复后罗马音和翻译不丢失。
  const backupSong = { ...parsed, id: 'local-platform-test', isLocal: true, audioBlob: new Blob(['test'], { type: 'audio/ogg' }), audioName: 'test.ogg' }
  const state = { progress: { learnedBySong: {}, reviewItems: [], favoriteSongIds: [], corrections: {}, meaningOverrides: {} }, annotations: {}, aiReviews: {}, sentenceExplanations: {} }
  const restored = songsFromLearningBackup(await inspectLearningBackup(createLearningBackup([backupSong], state)))[0]
  assert.deepEqual(restored.lines, parsed.lines)
  assert.equal(new URL(requests[1]).searchParams.get('rv'), '-1')
})

test('独立时间偏移、多时间戳与缺失辅助轨不会按行号误配', () => {
  assert.deepEqual(timedTrack('[offset:100]\n[00:01][00:02]a'), [{ time: 1100, text: 'a' }, { time: 2100, text: 'a' }])
  const merged = mergePlatformTracks('[00:01]空を見よう\n[00:02]星光', '[00:03]不应误配', '[offset:100]\n[00:00.900]so ra')
  assert.deepEqual(merged.trackSummary, { original: 2, translation: 0, romaji: 1, unmatched: 1 })
  assert.ok(!merged.lyrics.includes('不应误配'))
  assert.equal(mergePlatformTracks('[00:01]空を見よう').trackSummary.romaji, 0)
  assert.throws(() => mergePlatformTracks('无时间轴'), /时间轴/)
})

test('酷我非标准 JSON 只解析数据，拒绝脚本与不完整字符串', () => {
  assert.deepEqual(parsePlatformJson("{'NAME':'it\\'s','count':1,'list':[]}"), { NAME: "it's", count: 1, list: [] })
  assert.throws(() => parsePlatformJson("{'x':function(){return 1}}"))
  assert.throws(() => parsePlatformJson("{'x':'未闭合}"))
})

test('酷狗与酷我按有效歌曲标识获取实际歌词，缺失翻译罗马音不伪造', async () => {
  const hash = 'a'.repeat(32)
  const requests = []
  const kugou = async url => {
    requests.push(url)
    if (url.includes('search/song')) return { status: 1, data: { info: [{ hash, songname: '原创', singername: 'UTA', duration: 10 }] } }
    if (url.includes('/search?')) return { candidates: [{ id: 1, accesskey: 'ABC', duration: 9900 }, { id: 2, accesskey: 'DEF', duration: 50000 }] }
    return { content: Buffer.from('[00:01]空を見よう').toString('base64') }
  }
  const [record] = await searchPlatformSongs('kugou', '原创', undefined, kugou)
  const ready = await fetchPlatformLyrics(record, undefined, kugou)
  assert.equal(ready.trackSummary.original, 1); assert.equal(ready.trackSummary.romaji, 0)
  assert.equal(new URL(requests.at(-1)).searchParams.get('id'), '1')
  const kuwo = async url => url.includes('r.s') ? "{'abslist':[{'MUSICRID':'MUSIC_12','NAME':'原创','ARTIST':'UTA','DURATION':'10'}]}" : { data: { lrclist: [{ time: '1.25', lineLyric: '空を見よう' }] } }
  const [kwRecord] = await searchPlatformSongs('kuwo', '原创', undefined, kuwo)
  assert.equal((await fetchPlatformLyrics(kwRecord, undefined, kuwo)).lyrics, '[00:01.250]空を見よう')
})

test('取消后的平台响应不能继续导入，错误数据不能冒充空成功', async () => {
  const controller = new AbortController()
  const record = { provider: 'netease', platformId: '123' }
  await assert.rejects(fetchPlatformLyrics(record, controller.signal, async () => { controller.abort(); return { code: 200, lrc: { lyric: '[00:01]空を見よう' } } }), { name: 'AbortError' })
  await assert.rejects(searchPlatformSongs('netease', '原创', undefined, async () => ({ code: 403 })), /受限/)
  await assert.rejects(fetchPlatformLyrics({ provider: 'netease', platformId: '../x' }), /标识/)
  // 原来 QQ 尚未接入：assert.ok(LYRIC_SOURCES.find(source => source.id === 'qq').disabled)
  // 新接口已接通，配置可用性仍由用户保存的来源决定。
  assert.ok(!LYRIC_SOURCES.find(source => source.id === 'qq').disabled)
})

// 酷我实际可能在同一时间混排原文和译文，界面数量必须使用最终预览结果。
test('混排平台歌词的三轨数量与导入预览一致', async () => {
  const result = await fetchPlatformLyrics({provider:'kuwo',platformId:'12',title:'原创',artist:'UTA'},undefined,async()=>({data:{lrclist:[{time:'1',lineLyric:'空を見よう'},{time:'1',lineLyric:'看看天空'},{time:'2',lineLyric:'星光 夜空'},{time:'2',lineLyric:'星光和夜空'}]}}))
  const parsed = await parseLrcFile(lyricsRecordToFile(result))
  assert.deepEqual(result.trackSummary,{original:2,translation:2,romaji:0,unmatched:0})
  assert.deepEqual(parsed.lines.map(line=>[line.text,line.translation]),[['空を見よう','看看天空'],['星光 夜空','星光和夜空']])
})

// 移动站查询不到时，官网应请求同一个 ID，且不重试明确拒绝或取消的请求。
test('酷我官网补取同一歌曲，保留找不到和取消状态', async () => {
  const record = { provider:'kuwo', platformId:'12', title:'原创', artist:'UTA' }
  const requests = []
  const missing = { status:301, msg:'音乐查询失败', data:null }
  const result = await fetchPlatformLyrics(record, undefined, async url => {
    const address = new URL(url)
    requests.push([address.hostname, address.searchParams.get('musicId')])
    // 网页接口成功但歌词为空时，仍能从同一歌曲的旧入口补取。
    if (address.pathname.includes('/openapi/')) return { code:200, data:null }
    return address.hostname === 'm.kuwo.cn' ? missing : { status:200, data:{ lrclist:[{time:'1.25',lineLyric:'空を見よう'}] } }
  })
  assert.deepEqual(requests, [['www.kuwo.cn','12'],['m.kuwo.cn','12'],['www.kuwo.cn','12']])
  assert.equal(result.lyrics, '[00:01.250]空を見よう')
  const thirdHost = []
  const recovered = await fetchPlatformLyrics(record, undefined, async url => {
    const address = new URL(url)
    assert.equal(address.searchParams.get('musicId'), '12')
    thirdHost.push(address.hostname)
    if (address.pathname.includes('/openapi/')) return { code:200, data:{lrclist:[]} }
    if (address.hostname === 'm.kuwo.cn') return missing
    if (address.hostname === 'www.kuwo.cn') return '网关返回了非 JSON 文本'
    return { status:200, data:{ lrclist:[{time:'2',lineLyric:'テスト'}] } }
  })
  assert.deepEqual(thirdHost, ['www.kuwo.cn','m.kuwo.cn','www.kuwo.cn','kuwo.cn'])
  assert.equal(recovered.lyrics, '[00:02.000]テスト')
  let missingRequests = 0
  await assert.rejects(fetchPlatformLyrics(record, undefined, async () => {
    missingRequests++
    return missing
  }), /没有返回可用歌词/)
  assert.equal(missingRequests, 4)
  let deniedRequests = 0
  await assert.rejects(fetchPlatformLyrics(record, undefined, async () => {
    deniedRequests++
    return { code:403 }
  }), /没有返回可用歌词/)
  assert.equal(deniedRequests, 1)
  const controller = new AbortController()
  let cancelledRequests = 0
  await assert.rejects(fetchPlatformLyrics(record, controller.signal, async () => {
    cancelledRequests++
    controller.abort()
    return missing
  }), {name:'AbortError'})
  assert.equal(cancelledRequests, 1)
})

test('酷我优先读取网页播放器接口的同一歌曲，旧接口不可用也可导入', async () => {
  const requests = []
  const result = await fetchPlatformLyrics({ provider:'kuwo', platformId:'12', title:'原创', artist:'UTA' }, undefined, async url => {
    requests.push(url)
    if (!url.includes('/openapi/')) return {status:301}
    return {code:200, data:{lrclist:[{time:'1.75',lineLyric:'空を見よう'}]}}
  })
  assert.deepEqual(requests, ['https://www.kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=12'])
  assert.equal(result.lyrics, '[00:01.750]空を見よう')
})

// 模拟酷我旧参数只返回一个翻奏版本，网页参数返回完整候选；同名不同 ID 不能误去重。
test('酷我完整搜索参数保留原唱及同名不同版本的全部候选',async()=>{
  const candidates=Array.from({length:8},(_,index)=>({MUSICRID:`MUSIC_${100+index}`,NAME:index<2?'原创测试歌':`原创测试歌 版本${index+1}`,ARTIST:index<2?'原创歌手':`测试演奏者${index}`,DURATION:'180'}))
  const requests=[]
  const found=await searchPlatformSongs('kuwo','原创测试歌',undefined,async url=>{
    const params=new URL(url).searchParams;requests.push(params)
    return {TOTAL:params.get('vipver')==='1'?'8':'1',abslist:params.get('vipver')==='1'?candidates:candidates.slice(3,4)}
  })
  assert.equal(found.length,8)
  assert.equal(new Set(found.map(row=>row.id)).size,8)
  assert.deepEqual(found.slice(0,2).map(row=>row.artist),['原创歌手','原创歌手'])
  assert.equal(requests[0].get('all'),'原创测试歌')
  assert.equal(requests[0].get('rn'),'20')
})
