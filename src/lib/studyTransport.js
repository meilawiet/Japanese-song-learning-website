import { hasLyricTimeline, lyricDuration } from './lyricDocument.js'
import { normalizeRepeat } from './studyRepeat.js'

// 有声与静音共用同一时间轴，时间戳缺失时只允许阅读，绝不把 null 当作零秒。
export function studyLineAt(lines, time) {
  let current = lines[0]
  for (const line of lines) { if (line.start > time + 0.001) break; current = line }
  return current
}
export function studyLineEnd(lines, id, duration) {
  const index = lines.findIndex(line => line.id === id), line = lines[index]
  return lines.slice(index + 1).find(next => next.start > line?.start)?.start ?? duration
}

// 时间状态独立于 React 歌词列表；仅播放器订阅每次计时，整页只在换句/播放状态变化时更新。
export class StudyTransport {
  constructor(options = {}) {
    this.options = options
    this.listeners = new Set()
    // 原状态不含选段：{ time: 0, duration: 0, playing: false, busy: false, mode: 'sentence', ready: false, silent: true }
    // 原有播放字段不变。跟读只在当前学习页生效，停顿计时不依赖音频倍速。
    this.state = { time: 0, duration: 0, playing: false, busy: false, mode: 'sentence', ready: false, silent: true, range: null, rangeAnchorId: null,
      repeat: null, round: 0, gapLeft: null }
    this.version = 0
    this.lastTick = 0
    this.finished = false
    this.segmentId = null
    this.selected = null
  }
  getSnapshot = () => this.state
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  publish(patch = {}) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach(listener => listener())
    // 原父层仅订阅 playing/busy/mode；增加低频的选段状态，不订阅每次时间刷新。
    // this.options.onStatus?.({ playing: this.state.playing, busy: this.state.busy, mode: this.state.mode })
    this.options.onStatus?.({ playing: this.state.playing, busy: this.state.busy, mode: this.state.mode, range: this.state.range, rangeAnchorId: this.state.rangeAnchorId })
  }
  now() { return (this.options.now || (() => performance.now()))() }
  audio() { return this.options.getAudio?.() }
  select(id) { if (id != null && id !== this.selected) { this.selected = id; this.options.onSelect?.(id) } }
  // 原 configure({ song, audioUrl, enabled })。初始化直接落在目标句，不调用会启动播放的 playLine。
  configure({ song, audioUrl, enabled, resume }) {
    this.pause()
    this.song = song
    this.enabled = enabled
    this.hasAudio = Boolean(audioUrl)
    // this.segmentId = song.lines[0]?.id
    this.segmentId = resume?.lineId ?? song.lines[0]?.id
    this.selected = null
    this.finished = false
    // this.audioTime(0)
    const time = resume?.time ?? 0
    this.audioTime(time)
    const duration = this.hasAudio && Number.isFinite(this.audio()?.duration) ? this.audio().duration : lyricDuration(song.lines)
    // 切歌、离页或时间轴修改都丢弃临时选段，不写入歌曲及学习数据。
    // this.publish({ time: 0, duration, ready: enabled && hasLyricTimeline(song), silent: !this.hasAudio })
    this.singleOverride = false
    // 每次重新配置都取消上一首的跟读，数值偏好由播放器单独保存。
    // 原 time: 0，模式沿用上一首。跟唱在本机记录中称为 sing，播放器仍用 continuous。
    const mode = resume ? (resume.mode === 'sing' ? 'continuous' : 'sentence') : this.state.mode
    this.publish({ time, mode, playing: false, busy: false, duration, ready: enabled && hasLyricTimeline(song), silent: !this.hasAudio, range: null, rangeAnchorId: null,
      repeat: null, round: 0, gapLeft: null })
    // if (enabled) this.select(song.lines[0]?.id)
    if (enabled) this.select(this.segmentId)
  }
  refreshDuration() {
    const duration = this.hasAudio && Number.isFinite(this.audio()?.duration) ? this.audio().duration : lyricDuration(this.song?.lines || [])
    if (duration !== this.state.duration) this.publish({ duration })
  }
  audioTime(time) { if (this.hasAudio && this.audio()) { try { this.audio().currentTime = time } catch { /* 元数据载入后再定位。 */ } } }
  pause = () => {
    this.version++
    this.cancelWait?.()
    this.audio()?.pause()
    // 停顿时按暂停直接取消待播轮次，原播放中暂停仍可继续本遍。
    // if (this.state.playing || this.state.busy) this.publish({ playing: false, busy: false })
    if (this.state.gapLeft != null) this.publish({ gapLeft: null, round: 0 })
    else if (this.state.playing || this.state.busy) this.publish({ playing: false, busy: false })
  }
  // 开启时从当前句或选段开头准备，等待用户点播，不在设置面板中突然出声。
  setRepeat(options) {
    if (options && !this.state.ready) return
    this.pause()
    this.singleOverride = false
    const repeat = options ? normalizeRepeat(options) : null
    if (repeat) {
      this.segmentId = this.state.range?.startId ?? this.selected
      this.finished = true
    }
    this.publish({ repeat, round: 0, mode: repeat ? 'sentence' : this.state.mode })
  }
  repeatStart() {
    return this.rangeBounds()?.start ?? this.song.lines.find(line => line.id === this.segmentId)?.start ?? 0
  }
  // 复用播放器的时钟，不另建可能在离页后唤醒旧歌曲的定时器。
  resumeRepeat() {
    const { repeat, gapLeft, round } = this.state
    if (!repeat || gapLeft == null || !this.enabled) return
    // 原整秒倒计时向上取整；小数停顿先显示精确设定值，不把 0.5 秒写成 1 秒。
    const left = Math.min(repeat.gap, Math.max(0, Math.ceil((this.gapUntil - this.now()) / 1000)))
    if (left > 0) {
      if (left !== gapLeft) this.publish({ gapLeft: left })
      return
    }
    this.segmentId = this.state.range?.startId ?? this.segmentId
    this.select(this.segmentId)
    void this.start(this.repeatStart(), round + 1)
  }
  // 按歌词数组位置判断范围，兼容不连续、非数字句子标识及反向选择。
  inRange(id) {
    const range = this.state.range
    if (!range) return false
    const index = this.song.lines.findIndex(line => line.id === id)
    return index >= range.startIndex && index <= range.endIndex
  }
  rangeBounds() {
    const range = this.state.range
    return range ? { start: this.song.lines[range.startIndex].start, end: studyLineEnd(this.song.lines, range.endId, this.state.duration) } : null
  }
  clearRange(pause = true) {
    if (!this.state.range && this.state.rangeAnchorId == null) return
    if (pause) this.pause()
    this.singleOverride = false
    this.finished = false
    this.segmentId = this.selected
    this.publish({ range: null, rangeAnchorId: null, round: 0 }) // 新选区重新计数。
  }
  // 第一次双击仅选起点；第二次双击仅确定并高亮范围，按用户要求不自动播放。
  doubleTapLine = id => {
    // 原来无完整时间戳时不能选段：if (!this.state.ready) return
    // 阅读收藏只依赖歌词顺序；播放与音频定位仍需完整时间轴，离页禁用时不能新建选区。
    if (!this.enabled) return
    const index = this.song.lines.findIndex(line => line.id === id)
    if (index < 0) return
    if (this.inRange(id) || this.state.rangeAnchorId === id) { this.clearRange(); return }
    this.pause()
    const anchor = this.song.lines.findIndex(line => line.id === this.state.rangeAnchorId)
    if (anchor < 0 || this.state.range) {
      this.publish({ range: null, rangeAnchorId: id })
      this.select(id)
      return
    }
    const startIndex = Math.min(anchor, index), endIndex = Math.max(anchor, index)
    const range = { startIndex, endIndex, startId: this.song.lines[startIndex].id, endId: this.song.lines[endIndex].id }
    this.singleOverride = false
    this.finished = false
    this.segmentId = range.startId
    this.select(range.startId)
    // 原无条件定位：this.audioTime(this.song.lines[startIndex].start)
    // this.publish({ range, rangeAnchorId: null, time: this.song.lines[startIndex].start })
    if (this.state.ready) this.audioTime(this.song.lines[startIndex].start)
    this.publish({ range, rangeAnchorId: null, round: 0, ...(this.state.ready ? { time: this.song.lines[startIndex].start } : {}) })
  }
  // 段内任一句都是同一热区，未开启跟读时仍只播一次。
  playRange = () => {
    if (!this.state.range || !this.state.ready) return
    if (this.state.gapLeft != null) { this.pause(); return } // 段内轻点也能停止等待。
    if (this.state.playing || this.state.busy) { this.pause(); return }
    this.singleOverride = false
    this.segmentId = this.state.range.startId
    this.select(this.segmentId)
    void this.start(this.rangeBounds().start)
  }
  // 等待真实媒体元信息，取消、离页或换歌后旧 Promise 不得重新启动播放。
  waitMetadata(audio) {
    // 原来只看 readyState。媒体保留错误状态时，重试需要重新载入源。
    if (audio.readyState >= 1 && !audio.error) return Promise.resolve(true)
    return new Promise(resolve => {
      let timer
      const finish = success => { clearTimeout(timer); audio.removeEventListener('loadedmetadata', loaded); audio.removeEventListener('error', failed); this.cancelWait = null; resolve(success) }
      const loaded = () => finish(true), failed = () => finish(false)
      this.cancelWait = () => finish(false)
      audio.addEventListener('loadedmetadata', loaded, { once: true })
      audio.addEventListener('error', failed, { once: true })
      timer = setTimeout(failed, 12000)
      audio.load()
    })
  }
  // 原签名 async start(time = this.state.time)，默认从第一遍开始。
  async start(time = this.state.time, round = 1) {
    if (!this.state.ready) return
    this.pause()
    const version = ++this.version
    this.finished = false
    this.publish({ busy: this.hasAudio, round: this.state.repeat && !this.singleOverride ? round : 0 })
    try {
      if (this.hasAudio) {
        const audio = this.audio()
        if (!audio || !await this.waitMetadata(audio)) { if (version === this.version) throw new Error('音频暂时无法载入，请重试或检查歌曲文件。'); return }
        if (version !== this.version) return
        this.refreshDuration()
        // 元信息就绪后再按真实时长校正选段位置，最后一句以真实媒体尾部为界。
        const bounds = this.rangeBounds()
        if (bounds && (time < bounds.start || time >= bounds.end)) time = bounds.start
        audio.currentTime = Math.min(time, this.state.duration)
        audio.playbackRate = this.options.rate || 1
        await audio.play()
        // 旧播放请求结束时不得暂停已经启动的新请求。
        if (version !== this.version) return
      }
      this.lastTick = this.now()
      this.publish({ time, playing: true, busy: false })
      this.options.onError?.('')
      this.tick()
    } catch (error) {
      if (version !== this.version) return
      this.publish({ playing: false, busy: false })
      // 原来直接显示 WebView 的英文错误；格式或来源错误给出明确的中文提示。
      this.options.onError?.(error.name === 'NotSupportedError' ? '音频来源不可用或格式不受支持，请重试或检查歌曲文件。' : error.message || '未能开始播放，请重试。')
    }
  }
  toggle = () => {
    if (this.state.gapLeft != null) { this.pause(); return }
    if (this.state.playing || this.state.busy) { this.pause(); return }
    let time = this.state.time
    this.singleOverride = false
    // 原完成后仅按练习模式重置：if (this.finished) time = this.state.mode === 'sentence' ? this.song.lines.find(line => line.id === this.segmentId)?.start || 0 : 0
    if (this.state.rangeAnchorId != null) return // 尚未选终点时等待用户完成或点其他句退出。
    // 原来仅凭 finished 判断。手动拖到曲末也应从整曲、选段或当前句的起点重播。
    const atEnd = this.hasAudio && (this.audio()?.ended || (this.state.duration > 0 && time >= this.state.duration))
    if (this.finished || atEnd) time = this.rangeBounds()?.start ?? (this.state.mode === 'sentence' ? this.song.lines.find(line => line.id === this.segmentId)?.start || 0 : 0)
    // 原 void this.start(time)，暂停后仍从当前遍继续，完成后从第一遍重播。
    if (this.state.repeat && (this.finished || atEnd)) this.select(this.state.range?.startId ?? this.segmentId)
    void this.start(time, this.finished || atEnd ? 1 : this.state.round || 1)
  }
  seek = value => {
    if (!this.state.ready || !Number.isFinite(Number(value))) return
    // 手动跳转使旧倒计时失效，不让旧选区在拖动后重新播放。
    if (this.state.gapLeft != null || (this.state.repeat && this.state.busy)) this.pause()
    const time = Math.max(0, Math.min(this.state.duration, Number(value)))
    // 段内拖动仍受段尾约束，拖到段外或选点时拖动则恢复普通播放。
    const bounds = this.rangeBounds()
    if (this.state.rangeAnchorId != null || bounds && (time < bounds.start || time >= bounds.end)) this.clearRange(false)
    this.finished = false
    this.lastTick = this.now()
    this.audioTime(time)
    const line = studyLineAt(this.song.lines, time)
    this.segmentId = line?.id
    this.select(line?.id)
    this.publish({ time, round: this.state.repeat && this.state.playing && !this.singleOverride ? 1 : 0 })
  }
  playLine = (id, once = false) => {
    const line = this.song?.lines.find(item => item.id === id)
    if (!line || !this.state.ready) return
    // 原规则：正常段内点击复用整段，段外点击先退出再播放单句。
    // 修正为段外单击只退出并暂停，不跳转或启动被点句；下一次单击再走普通播放。
    if (!once && this.inRange(id)) { this.playRange(); return }
    if (!once && (this.state.range || this.state.rangeAnchorId != null)) { this.clearRange(); return }
    if (!once && this.state.gapLeft != null && this.selected === id) { this.pause(); return }
    // AI 复核的明确单句试听仍允许清除范围后按原逻辑启动。
    this.clearRange()
    if (this.state.playing && this.selected === id) { this.pause(); return }
    // AI 复核试听始终只播当前句，不受连续跟唱模式影响。
    this.singleOverride = once
    this.segmentId = id
    this.select(id)
    void this.start(Math.max(0, line.start))
  }
  setMode = mode => {
    if (!['sentence', 'continuous'].includes(mode) || mode === this.state.mode) return
    // 连续跟唱不受逐句循环的次数限制。
    if (this.state.repeat) this.setRepeat(null)
    // 主动切换练习模式时结束临时选段，避免隐藏的段尾继续限制普通播放。
    this.clearRange()
    this.segmentId = this.selected
    this.finished = false
    this.publish({ mode })
  }
  setRate(rate) { this.tick(); this.options.rate = rate; if (this.hasAudio && this.audio()) this.audio().playbackRate = rate }
  playbackEnd() {
    // 选段优先，其次为单句试听或整曲的边界。
    return this.rangeBounds()?.end ?? (this.state.mode === 'sentence' || this.singleOverride ? studyLineEnd(this.song.lines, this.segmentId, this.state.duration) : this.state.duration)
  }
  finishPlayback(time, atMediaEnd) {
    // 只有实际播放到末尾才能进入下一遍。媒体 pause / ended 乱序时不得复活已取消的任务。
    const { repeat, round, playing } = this.state
    const again = playing && repeat && !this.singleOverride && round > 0 && round < repeat.count && time > this.repeatStart()
    // 选段停止时保留段尾高亮；跟唱停在实际播放到的最后一句。
    if (this.state.range) this.select(this.state.range.endId)
    else if (this.state.mode === 'continuous') this.select(studyLineAt(this.song.lines, time)?.id)
    this.finished = true
    this.pause()
    // 原来每次停止都会回写 currentTime。自然播完时保留媒体自身的结束状态。
    if (!atMediaEnd) this.audioTime(time)
    // 原 this.publish({ time })。最后一遍立即结束，零秒间隔直接从句首重播。
    if (again) {
      this.gapUntil = this.now() + repeat.gap * 1000
      this.publish({ time, gapLeft: repeat.gap })
      if (!repeat.gap) this.resumeRepeat()
    } else this.publish({ time, round: 0 })
  }
  handleMediaEnd = () => {
    const audio = this.hasAudio ? this.audio() : null
    // pause 可能早于 ended 到达。允许在已暂停时结算，但忽略切歌或重播后的旧事件。
    if (!this.enabled || !audio?.ended || this.finished || this.state.busy) return
    this.finishPlayback(Math.min(audio.currentTime, this.playbackEnd()), true)
  }
  tick = () => {
    if (this.state.gapLeft != null) { this.resumeRepeat(); return }
    if (!this.state.playing || !this.enabled) return
    const now = this.now(), elapsed = Math.max(0, (now - this.lastTick) / 1000)
    this.lastTick = now
    const audio = this.hasAudio ? this.audio() : null
    const time = this.hasAudio ? audio?.currentTime ?? this.state.time : this.state.time + elapsed * (this.options.rate || 1)
    // 原边界仅分单句与整曲。选段包含结束句，有限次重播统一在 finishPlayback 结算。
    // const end = this.state.mode === 'sentence' || this.singleOverride ? studyLineEnd(this.song.lines, this.segmentId, this.state.duration) : this.state.duration
    const end = this.playbackEnd()
    if (audio?.ended) {
      this.handleMediaEnd()
      return
    }
    if (time >= end) {
      // 到达真实曲末时无需重复定位；媒体时钟若越过目标边界，仍按原规则校正。
      this.finishPlayback(end, Boolean(audio && end === audio.duration && time === end))
      return
    }
    // 选段时按真实播放位置跟随段内当前句，段外高亮不会被误选中。
    // if (this.state.mode === 'continuous') this.select(studyLineAt(this.song.lines, time)?.id)
    if (this.state.range || this.state.mode === 'continuous') this.select(studyLineAt(this.song.lines, time)?.id)
    this.publish({ time })
  }
}
