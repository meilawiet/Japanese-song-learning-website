import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  LEARNING_ONBOARDING_DONE_KEY,
  LEGACY_LEARNING_ONBOARDING_VERSION_KEY,
  shouldShowLearningOnboarding,
  markLearningOnboardingDone,
} from '../src/lib/japaneseLevel.js'

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    raw: key => map.get(key),
  }
}

// 用花括号配平截取完整函数，避免依赖两空格缩进的“}”这种易受格式影响的写法。
function extractFunction(source, signature) {
  const start = source.indexOf(signature)
  if (start === -1) return null
  let depth = 0
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) return source.slice(start, i + 1)
    }
  }
  return null
}

test('全新用户首次弹出，保存或跳过后写入完成标记并不再弹出', () => {
  const storage = createStorage()
  assert.equal(LEARNING_ONBOARDING_DONE_KEY, 'uta-learning-onboarding-done')
  assert.equal(shouldShowLearningOnboarding(storage, {}), true)
  assert.equal(markLearningOnboardingDone(storage), true)
  assert.equal(storage.raw(LEARNING_ONBOARDING_DONE_KEY), 'true')
  assert.equal(shouldShowLearningOnboarding(storage, {}), false)
  // 模拟用户随后保存资料、再升级到任意新版本，仍不再弹出。
  const profile = {japaneseLevel: 'N5', japaneseLevelPrompted: true}
  assert.equal(shouldShowLearningOnboarding(storage, profile), false)
  assert.equal(shouldShowLearningOnboarding(createStorage({[LEARNING_ONBOARDING_DONE_KEY]: 'true'}), {}), false)
})

test('兼容旧版本号标记和个人资料已询问标记的老用户', () => {
  for (const value of [JSON.stringify('2.2.1'), '2.2.1', JSON.stringify('2.1.0-beta')]) {
    assert.equal(shouldShowLearningOnboarding(createStorage({[LEGACY_LEARNING_ONBOARDING_VERSION_KEY]: value}), {}), false, value)
  }
  assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevelPrompted: true}), false)
  for (const value of ['', '""', 'null', JSON.stringify('   '), '   ']) {
    assert.equal(shouldShowLearningOnboarding(createStorage({[LEGACY_LEARNING_ONBOARDING_VERSION_KEY]: value}), {}), true, value)
  }
  assert.equal(shouldShowLearningOnboarding(createStorage({[LEARNING_ONBOARDING_DONE_KEY]: 'false'}), {}), true)
  assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevelPrompted: 'true'}), true)
})

test('L1：旧版本标记仅非空字符串算存在，JSON 字面量视为无旧标记', () => {
  for (const value of ['false', '0', '{}', '[]', 'null', '""', '', '   ']) {
    assert.equal(shouldShowLearningOnboarding(createStorage({[LEGACY_LEARNING_ONBOARDING_VERSION_KEY]: value}), {}), true, JSON.stringify(value))
  }
  for (const value of [JSON.stringify('2.2.1'), '2.2.1', JSON.stringify(' 2.2.1 '), 'legacy-text']) {
    assert.equal(shouldShowLearningOnboarding(createStorage({[LEGACY_LEARNING_ONBOARDING_VERSION_KEY]: value}), {}), false, JSON.stringify(value))
  }
})

test('L2：已有合法等级即视为已询问过，全新安装或非法等级仍弹出', () => {
  for (const level of ['beginner', 'N5', 'N1']) {
    assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevel: level}), false, level)
  }
  assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevel: 'N5', japaneseLevelPrompted: false}), false)
  assert.equal(shouldShowLearningOnboarding(createStorage(), {}), true)
  assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevel: undefined}), true)
  for (const level of ['bogus', '', null, 0]) {
    assert.equal(shouldShowLearningOnboarding(createStorage(), {japaneseLevel: level}), true, String(level))
  }
})

test('存储损坏或读写异常不崩溃，保存失败时不关闭引导', () => {
  assert.equal(shouldShowLearningOnboarding(createStorage({[LEARNING_ONBOARDING_DONE_KEY]: '{bad'}), {}), true)
  assert.equal(shouldShowLearningOnboarding(createStorage({[LEGACY_LEARNING_ONBOARDING_VERSION_KEY]: '{bad'}), {}), false)
  const blocked = {getItem() { throw new Error('不可读') }, setItem() { throw new Error('空间不足') }}
  assert.equal(shouldShowLearningOnboarding(blocked, {}), true)
  assert.equal(shouldShowLearningOnboarding(blocked, {japaneseLevelPrompted: true}), false)
  assert.equal(markLearningOnboardingDone(blocked), false)
  assert.equal(shouldShowLearningOnboarding(undefined, {}), true)
  assert.equal(shouldShowLearningOnboarding(createStorage(), null), true)
})

test('App 不再按安装版本号比较，引导完成标记覆盖保存与跳过分支', async () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const active = app.split(/\r?\n/).filter(line => !/^\s*\/\//.test(line)).join('\n')
  assert.doesNotMatch(active, /uta-learning-onboarding-version/)
  assert.doesNotMatch(active, /CapacitorApp\.getInfo\(\)/)
  assert.match(active, /shouldShowLearningOnboarding\(localStorage,\s*readLocalProfile\(\)\)/)
  const handler = extractFunction(app, 'async function completeLearningOnboarding(selection){')
  assert.ok(handler, '应保留 completeLearningOnboarding 处理函数')
  const make = ({profile = {}, saveError, modeSaved = true, markSaved = true} = {}) => {
    const calls = []
    let closed = false
    const run = Function(
      'readLocalProfile', 'saveLocalProfile', 'changeTeachingMode', 'markLearningOnboardingDone', 'localStorage', 'setLearningOnboarding',
      handler + '\nreturn completeLearningOnboarding',
    )(
      () => ({...profile}),
      async next => { if (saveError) throw saveError; calls.push(['profile', next]) },
      mode => { calls.push(['mode', mode]); return modeSaved },
      storage => { calls.push(['mark', storage]); return markSaved },
      'storage-sentinel',
      value => { if (value === false) closed = true },
    )
    return {run, calls, closed: () => closed}
  }
  const save = make()
  await save.run({level: 'N4', mode: 'detailed'})
  assert.deepEqual(save.calls, [['profile', {japaneseLevel: 'N4', japaneseLevelPrompted: true}], ['mode', 'detailed'], ['mark', 'storage-sentinel']])
  assert.equal(save.closed(), true)
  const skip = make()
  await skip.run(undefined)
  assert.deepEqual(skip.calls, [['mark', 'storage-sentinel']])
  assert.equal(skip.closed(), true)
  const failed = make({saveError: new Error('写满')})
  await assert.rejects(failed.run({level: 'N1', mode: 'concise'}), /写满/)
  assert.deepEqual(failed.calls, [])
  assert.equal(failed.closed(), false)
  const modeFailed = make({modeSaved: false})
  await assert.rejects(modeFailed.run({level: 'N1', mode: 'concise'}), /讲解模式/)
  assert.equal(modeFailed.calls.some(([name]) => name === 'mark'), false)
  assert.equal(modeFailed.closed(), false)
  const markFailed = make({markSaved: false})
  await assert.rejects(markFailed.run(undefined), /完成状态/)
  assert.equal(markFailed.closed(), false)
})

test('帮助页与 README 使用首次使用表述，不再写首次打开新版', () => {
  const help = readFileSync(new URL('../src/android-ui/AndroidHelp.jsx', import.meta.url), 'utf8')
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(help, /首次使用时/)
  assert.doesNotMatch(help, /首次打开新版/)
  assert.match(readme, /首次使用时可选择日语水平和 AI 讲解模式/)
  assert.doesNotMatch(readme, /首次打开新版|新版首次启动/)
})
