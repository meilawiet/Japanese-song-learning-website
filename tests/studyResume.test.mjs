import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STUDY_RESUME_KEY, readStudyResume, saveStudyResume, forgetStudyResume,
  resolveStudyResume, studyResumeSummary,
} from '../src/lib/studyResume.js'
import { StudyTransport } from '../src/lib/studyTransport.js'

// 用非连续编号、零编号和字符串编号，防止把歌词标识误作数组下标。
const song = { id: 'a', lines: [{ id: 0, start: 1 }, { id: 9, start: 5 }, { id: 'end', start: 8 }] }
const point = { lineId: 9, mode: 'sing', playbackRate: 0.75 }
function memory(raw) {
  const values = new Map([[STUDY_RESUME_KEY, raw]])
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
}

test('本机位置按歌曲独立保存，移入回收站仅清理对应歌曲', () => {
  const storage = memory()
  assert.equal(STUDY_RESUME_KEY, 'uta-study-resume-v1')
  assert.equal(readStudyResume('a', storage), null)
  assert.equal(saveStudyResume(song, point, storage), true)
  const other = { ...song, id: 'b' }
  saveStudyResume(other, { lineId: 0, mode: 'sentence', playbackRate: 0.25 }, storage)
  const saved = readStudyResume('a', storage)
  assert.ok(Number.isSafeInteger(saved.updatedAt) && saved.updatedAt > 0)
  assert.deepEqual(saved, { ...point, lineNumber: 2, lineIndex: 1, updatedAt: saved.updatedAt })
  assert.equal(saveStudyResume(song, { lineId: 45 }, storage), false)
  assert.equal(forgetStudyResume('a', storage), true)
  assert.equal(readStudyResume('a', storage), null)
  const second = readStudyResume('b', storage)
  assert.equal(second.lineId, 0)
  assert.equal(second.playbackRate, 0.25)
  assert.equal(second.mode, 'sentence')
})

test('损坏数据、读写异常及不支持的模式和倍速安全降级', () => {
  for (const raw of ['{', 'null', '[]', '{"a":{}}', '{"a":{"lineId":1,"updatedAt":-1}}']) {
    assert.equal(readStudyResume('a', memory(raw)), null)
  }
  const storage = memory('{')
  assert.ok(saveStudyResume(song, { lineId: 9, mode: 'x', playbackRate: 3 }, storage))
  assert.equal(readStudyResume('a', storage).mode, 'sentence')
  assert.equal(readStudyResume('a', storage).playbackRate, 1)
  for (const playbackRate of [0.25, 0.5, 0.75, 1]) {
    saveStudyResume(song, { ...point, playbackRate }, storage)
    assert.equal(readStudyResume('a', storage).playbackRate, playbackRate)
  }
  const blocked = { getItem() { throw new Error('不可读') } }
  assert.equal(readStudyResume('a', blocked), null)
  assert.equal(saveStudyResume(song, point, blocked), false)
  assert.equal(saveStudyResume(song, point, { ...storage, setItem() { throw new Error('空间不足') } }), false)
})

test('歌词重排优先匹配标识，旧标识丢失按索引或句号回退并限制边界', () => {
  assert.equal(resolveStudyResume(song, { ...point, lineIndex: 2 }).lineNumber, 2)
  assert.equal(resolveStudyResume(song, { lineId: 42, lineIndex: 23 }).lineId, 'end')
  assert.equal(resolveStudyResume(song, { lineId: 42, lineNumber: 2 }).lineId, 9)
  assert.equal(resolveStudyResume(song, { lineId: 42, lineIndex: -1 }).lineId, 0)
  assert.equal(resolveStudyResume({ lines: [] }, point).lineId, null)
})

test('继续与从头开始都保持暂停，重来只更新位置并保留偏好和掌握进度', () => {
  const storage = memory()
  const learned = { a: [0, 9] }
  const resume = resolveStudyResume(song, point)
  assert.deepEqual(resume, { ...point, lineIndex: 1, lineNumber: 2, time: 5, playing: false })
  const start = resolveStudyResume(song, point, true)
  assert.deepEqual(start, { ...point, lineId: 0, lineIndex: 0, lineNumber: 1, time: 0, playing: false })
  saveStudyResume(song, start, storage)
  const summary = studyResumeSummary(song, learned, readStudyResume('a', storage))
  assert.equal(summary.position, '上次学到第 1 / 3 句')
  assert.equal(summary.learned, 2)
})

// 直接检验真实播放器的初始化路径，避免仅断言纯函数中的暂停字段。
test('恢复有声跟唱和播放中重来均不调用 play，缺时间戳也能定位文字', () => {
  let plays = 0
  const audio = { duration: 12, pause() { this.paused = true }, play() { plays++ } }
  const transport = new StudyTransport({ getAudio: () => audio })
  for (const restart of [false, true]) {
    audio.paused = false
    transport.publish({ playing: true })
    transport.configure({ enabled: true, song, audioUrl: 'blob:test', resume: resolveStudyResume(song, point, restart) })
    assert.equal(audio.paused, true)
    assert.equal(transport.state.playing, false)
    assert.equal(transport.state.mode, 'continuous')
    assert.equal(transport.selected, restart ? 0 : 9)
    assert.equal(transport.segmentId, transport.selected)
    assert.equal(audio.currentTime, restart ? 0 : 5)
    assert.equal(plays, 0)
  }
  const untimed = { lines: [{ id: 0, start: null }, { id: 9, start: null }] }
  transport.configure({ enabled: true, song: untimed, resume: resolveStudyResume(untimed, point) })
  assert.equal(transport.selected, 9)
  assert.equal(transport.state.ready, false)
  assert.equal(transport.state.playing, false)
})

test('首页句号与掌握进度分别计算，去重并排除已删除行，覆盖空歌与全部掌握', () => {
  assert.deepEqual(studyResumeSummary(song, { a: [9, 9, 99] }, null),
    { position: '共 3 句 · 从第 1 句开始', learned: 1, percent: 33, hasHistory: false })
  assert.deepEqual(studyResumeSummary(song, { a: [0, 9, 'end'] }, point),
    { position: '上次学到第 2 / 3 句', learned: 3, percent: 100, hasHistory: true })
  assert.deepEqual(studyResumeSummary({ id: 'a', lines: [] }, { a: [0] }, point),
    { position: '暂无歌词', learned: 0, percent: 0, hasHistory: false })
})
