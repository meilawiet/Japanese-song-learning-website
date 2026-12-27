import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { StudyTransport } from '../src/lib/studyTransport.js'
import { visibleSentenceEntry } from '../src/lib/sentenceAnalysis.js'

// 直接运行歌曲页的点击处理函数，播放器使用正式控制器，音频和 AI 均用本地模拟。
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const handler = app.match(/^  async function showSentenceExplanation\(line\)\s*\{[\s\S]*?^  \}/m)[0]
const song = { id: 'demo', lines: [{ id: 1, start: 0, text: '甲' }, { id: 2, start: 3, text: '乙' }] }
const line = song.lines[0]
const cache = { 1: { text: line.text, language: 'zh', explanation: { meaning: '测试释义' } } }

function fixture(generate) {
  let opened = null
  const audio = { duration: 6, readyState: 1, currentTime: 0, paused: true,
    pause() { this.paused = true }, async play() { this.paused = false } }
  const transport = new StudyTransport({ getAudio: () => audio })
  transport.configure({ song, enabled: true, audioUrl: 'blob:demo' })
  const context = {
    activeSong: song, activeLanguage: 'zh', unifiedStudy: true, IS_ANDROID_APP: true,
    study: { transport }, stopLinePlayback: () => transport.pause(),
    sentenceExplanationsBySong: { demo: generate ? {} : cache },
    visibleSentenceEntry, hasCachedSentenceExplanation: (entries, row, lang) => visibleSentenceEntry(entries[row.id], row, lang),
    generateSentenceExplanations: generate, setSentenceExplanationOpen: value => { opened = value },
  }
  // 每次点击都传入最新展开状态，模拟 React 重渲染后再次点按。
  const show = Function(...Object.keys(context), 'sentenceExplanationOpen', handler + '\nreturn showSentenceExplanation')
  return { audio, transport, click: () => show(...Object.values(context), opened)(line), opened: () => opened }
}

test('逐句播放中展开和收起缓存解析，保持原进度并在句尾自然停下', async () => {
  const { audio, transport, click, opened } = fixture()
  await transport.start()
  audio.currentTime = 1.5
  await click()
  assert.equal(opened().line, line)
  assert.equal(audio.paused, false)
  await click()
  assert.equal(opened(), null)
  assert.equal(audio.currentTime, 1.5)
  assert.equal(transport.state.playing, true)
  audio.currentTime = 3.1
  transport.tick()
  assert.equal(audio.paused, true)
  assert.equal(transport.state.time, 3)
})

test('跟唱时等待 AI 仍可跨句，解析返回不抢回原句，也不解除手动暂停', async () => {
  const pending = Promise.withResolvers()
  const { audio, transport, click, opened } = fixture(() => pending.promise)
  transport.setMode('continuous')
  await transport.start()
  const result = click()
  assert.equal(audio.paused, false)
  audio.currentTime = 3.5
  transport.tick()
  assert.equal(transport.selected, 2)
  transport.pause()
  pending.resolve({ cache })
  await result
  assert.equal(opened().line, line)
  assert.equal(transport.selected, 2)
  assert.equal(audio.paused, true)
})
