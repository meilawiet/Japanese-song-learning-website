import test from 'node:test'
import assert from 'node:assert/strict'
import { StudyTransport } from '../src/lib/studyTransport.js'
import { normalizeRepeat, parseRepeatInput, REPEAT_COUNTS, REPEAT_GAPS } from '../src/lib/studyRepeat.js'

// 以可控时钟覆盖真实媒体、仅歌词计时和异步取消，不使用个人歌曲。
const song = { lines: [{ id: 0, start: 1 }, { id: 4, start: 3 }, { id: 2, start: 6 }] }
const settle = () => new Promise(resolve => setImmediate(resolve))
function fixture(audio, count = 3, gap = 2) {
  let now = 0
  const t = new StudyTransport({ now: () => now, getAudio: () => audio })
  t.configure({ song, audioUrl: audio ? 'blob:sample' : '', enabled: true })
  t.setRepeat({ count, gap })
  return { t, pass(ms) { now += ms; t.tick() } }
}
function media() {
  return {
    duration: 9, readyState: 1, paused: true, starts: [],
    set currentTime(time) { this.time = time; this.ended = false },
    get currentTime() { return this.time },
    async play() { this.starts.push(this.time); this.paused = false },
    pause() { this.paused = true },
  }
}

test('默认三遍两秒，非法配置回退，允许零停顿', () => {
  assert.deepEqual(normalizeRepeat({ count: Infinity, gap: -1 }), { count: 3, gap: 2 })
  assert.deepEqual(normalizeRepeat({ count: 10, gap: 0 }), { count: 10, gap: 0 })
})
// 自定义入口替换最后一格，不影响旧记录的兼容性。
test('自定义次数和间隔严格校验，兼容旧版 10 遍 5 秒及全角数字', () => {
  assert.deepEqual(REPEAT_COUNTS, [2,3,4,5])
  assert.deepEqual(REPEAT_GAPS, [0,1,2,3])
  assert.deepEqual(normalizeRepeat({count:10,gap:5}), {count:10,gap:5})
  assert.deepEqual(normalizeRepeat({count:99,gap:60}), {count:99,gap:60})
  assert.deepEqual(normalizeRepeat({count:1.1,gap:60.1}), {count:3,gap:2})
  for (const value of ['', '-1', '0', '1', '2.5', '1e1', '100', 'abc']) assert.equal(parseRepeatInput('count', value), null)
  for (const value of ['', ' ', '-0.1', '0.01', '1.', '0x12', '1e1', '60.1']) assert.equal(parseRepeatInput('gap', value), null)
  assert.equal(parseRepeatInput('count','７'), 7)
  assert.equal(parseRepeatInput('gap','１．５'), 1.5)
  assert.equal(parseRepeatInput('gap','1。5'), 1.5) // 真机中文输入法的小数点。
  assert.equal(parseRepeatInput('gap','0'), 0)
  assert.equal(parseRepeatInput('gap',',5'), .5)
})
test('六遍半秒间隔不会四舍五入成整秒，最后一遍立即停止', () => {
  const { t, pass } = fixture(null, 6, .5)
  t.toggle()
  for (let i=1; i<=6; i++) {
    assert.equal(t.state.round, i)
    pass(2000)
    if (i === 6) break
    assert.equal(t.state.gapLeft, .5)
    pass(499)
    assert.equal(t.state.playing, false)
    pass(1)
  }
  assert.equal(t.state.gapLeft, null)
  assert.equal(t.state.playing, false)
})
test('原声播三遍只停顿两次，倍速不改变间隔，结束后可从头开始新一轮', async () => {
  const audio = media(), { t, pass } = fixture(audio)
  t.setRate(.5)
  assert.equal(audio.starts.length, 0)
  t.toggle()
  for (let i = 1; i <= 3; i++) {
    await settle()
    assert.equal(t.state.round, i)
    assert.equal(audio.playbackRate, .5)
    audio.currentTime = 3.01
    t.tick()
    assert.equal(audio.paused, true)
    if (i < 3) {
      assert.equal(t.state.gapLeft, 2)
      pass(1999)
      assert.equal(t.state.gapLeft, 1)
      assert.equal(audio.starts.length, i)
      pass(1)
    }
  }
  pass(20000)
  assert.deepEqual(audio.starts, [1, 1, 1])
  assert.equal(t.state.gapLeft, null)
  t.toggle()
  await settle()
  assert.equal(t.state.round, 1)
  assert.equal(audio.currentTime, 1)
})
test('反向选段整段算一遍，中间的句子不停，零间隔立即从段首重播', () => {
  const { t, pass } = fixture(null, 2, 0)
  t.doubleTapLine(4); t.doubleTapLine(0)
  t.playRange()
  pass(2500)
  assert.equal(t.selected, 4)
  assert.equal(t.state.round, 1)
  pass(2500)
  assert.equal(t.selected, 0)
  assert.equal(t.state.time, 1)
  assert.equal(t.state.round, 2)
  pass(5000)
  assert.equal(t.selected, 4)
  assert.equal(t.state.playing, false)
  assert.equal(t.state.gapLeft, null)
})
test('最后一句的 pause 和 ended 乱序或重复也只重播一次', async () => {
  const audio = media(), { t, pass } = fixture(audio, 2, 1)
  t.playLine(2)
  for (let i = 0; i < 2; i++) {
    await settle()
    audio.currentTime = 9
    audio.ended = true
    t.handleMediaEnd(); t.handleMediaEnd()
    pass(1000)
    t.handleMediaEnd()
  }
  await settle()
  assert.deepEqual(audio.starts, [6, 6])
  assert.equal(t.state.playing, false)
})
test('停顿期间可以停止、切歌、拖动、改变模式、关闭循环或退出，不会迟到重播', () => {
  for (const cancel of [t => t.pause(), t => t.toggle(), t => t.playLine(0), t => t.seek(4),
    t => t.setMode('continuous'), t => t.setRepeat(null), t => t.doubleTapLine(4),
    t => t.configure({ song, enabled: false }), t => t.configure({ song: { ...song, id: 'next' }, enabled: true })]) {
    const { t, pass } = fixture()
    t.playLine(0); pass(2000)
    assert.equal(t.state.gapLeft, 2)
    cancel(t)
    pass(20000)
    assert.equal(t.state.gapLeft, null)
    assert.equal(t.state.playing, false)
  }
})
test('停顿期间改点别句立即重计，播放时暂停恢复保留遍数', () => {
  const { t, pass } = fixture()
  t.playLine(0); pass(2000); t.playLine(4); pass(2100)
  assert.equal(t.selected, 4)
  assert.equal(t.state.round, 1)
  pass(1000); pass(2000); pass(500); t.toggle()
  assert.equal(t.state.playing, false)
  t.toggle()
  assert.equal(t.state.round, 2)
  assert.equal(t.state.time, 3.5)
})
test('AI 单句试听、缺失时间戳以及仅歌词的零长度尾句不会循环', () => {
  const { t, pass } = fixture()
  t.playLine(0, true); pass(2000)
  assert.equal(t.state.gapLeft, null)
  t.playLine(2)
  assert.equal(t.state.gapLeft, null)
  t.configure({ song: { lines: [{ id: 0, start: null }] }, enabled: true })
  t.setRepeat({ count: 5, gap: 2 }); t.toggle()
  assert.equal(t.state.repeat, null)
  assert.equal(t.state.playing, false)
})
test('循环载入过程中取消，旧音频 Promise 返回也不会重新激活', async () => {
  const audio = media(), { t, pass } = fixture(audio)
  t.playLine(0); await settle()
  let resolve
  audio.play = () => new Promise(done => { resolve = done })
  audio.currentTime = 3
  t.tick(); pass(2000); await settle()
  assert.equal(t.state.busy, true)
  t.pause(); resolve(); await settle(); pass(30000)
  assert.equal(t.state.playing, false)
  assert.equal(t.state.busy, false)
  assert.equal(t.state.gapLeft, null)
})
