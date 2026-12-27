// 日语等级只影响教学详略，不影响原文、注音校对或其他语言。
export const JAPANESE_LEVELS = [
  {id:'beginner',label:'没学过日语'},
  ...['N5','N4','N3','N2','N1'].map(id=>({id,label:id})),
]
export const validJapaneseLevel = value => JAPANESE_LEVELS.some(level=>level.id===value)
export const normalizeJapaneseLevel = value => validJapaneseLevel(value) ? value : 'beginner'
export const japaneseLevelLabel = value => JAPANESE_LEVELS.find(level=>level.id===normalizeJapaneseLevel(value)).label

// 学习偏好引导完成标记：只记录是否完成过，不再与安装版本名比较，升级任何版本都不重复弹出。
export const LEARNING_ONBOARDING_DONE_KEY = 'uta-learning-onboarding-done'
// 旧版按安装版本名记录完成状态，仅读取用于兼容历史已完成用户。
export const LEGACY_LEARNING_ONBOARDING_VERSION_KEY = 'uta-learning-onboarding-version'
function readOnboardingStorage(storage, key) {
  try { return storage?.getItem?.(key) ?? null } catch { return null }
}
function hasLegacyOnboardingVersion(raw) {
  if (raw == null || raw === '') return false
  try {
    const parsed = JSON.parse(raw)
    // 仅非空字符串视为旧版本标记；null、false、0、{}、[]、"" 等 JSON 字面量均视为无旧标记。
    return typeof parsed === 'string' && parsed.trim() !== ''
  } catch {
    // 旧键内容损坏时仍视为非首次安装，不因解析失败再次弹出。
    return raw.trim() !== ''
  }
}
export function shouldShowLearningOnboarding(storage, profile) {
  const done = readOnboardingStorage(storage, LEARNING_ONBOARDING_DONE_KEY)
  if (done === 'true') return false
  if (done != null) {
    try { if (JSON.parse(done) === true) return false } catch {}
  }
  if (hasLegacyOnboardingVersion(readOnboardingStorage(storage, LEGACY_LEARNING_ONBOARDING_VERSION_KEY))) return false
  if (profile?.japaneseLevelPrompted === true || validJapaneseLevel(profile?.japaneseLevel)) return false
  return true
}
export function markLearningOnboardingDone(storage) {
  try {
    storage.setItem(LEARNING_ONBOARDING_DONE_KEY, 'true')
    return true
  } catch {
    return false
  }
}

// 旧等级文案保留对照：此前主要调节详略，没有约束日常迁移与诗性解读。
// const instructions = {
//   beginner:'学习者没学过日语。用简明中文先讲整句意思，再拆解必要词语、助词和词序；语法术语第一次出现要解释含义。给关键日语表达可靠的假名读音，不假设认识五十音；不能确定的唱法明确保留不确定性。不要用生僻日语解释日语。',
//   N5:'学习者达到N5。以基础词汇和基础句型为起点，说明本句超出基础的词汇、助词用途、动词原形与实际变形，循序说明省略；不要默认已经掌握N4以上内容。',
//   N4:'学习者达到N4。简述基础内容，重点解释复杂变形、连接关系、口语缩略和超出N4的表达，说明原形到歌词形式的变化。',
//   N3:'学习者达到N3。聚焦句子结构、从句关系、搭配、口语省略和语境含义；重点解释中高级或非常规表达，避免反复讲五十音及初级助词定义。',
//   N2:'学习者达到N2。压缩基础释义，重点比较近义表达、语气强弱、隐含主语、省略、修辞及歌词语境；说明直译和意译的差别，不重复基础语法教程。',
//   N1:'学习者达到N1。提供精炼而深入的语义与语用分析，着重歧义、修辞、文体、言外之意、特殊搭配及可能的多种解释；不给简单词汇堆砌基础定义，不凭空断言作者意图。',
// }
// 教学版本独立于原文绑定版本；旧解析可查看，用户主动重生成才更新内容。
export const JAPANESE_TEACHING_VERSION = 2
const instructions = {
  beginner:'学习者没学过日语。先用一句浅显中文说明意思，再讲理解本句必需的1至2个词和1个结构；第一次使用“助词、原形、活用”等术语须用白话解释。必要时在reading中给出可靠假名并说明词义，不要求认识五十音，不堆叠罗马音或术语。明确哪些词是原文、哪些是推测补全；学习重点优先一个可以迁移的常用词或表达，诗性难点只需看懂。',
  N5:'学习者达到N5。围绕基础句型解释本句中的助词作用、动词原形到实际形式及必要的省略，最多选1至2个重点结构；不默认掌握更高阶段内容。对口语缩略同时说明较完整的说法，学习重点优先日常常用表达，不要求背下整句诗性措辞。',
  N4:'学习者达到N4。基础释义从简，重点解释变形组合、句间连接、授受或语气（仅在本句确实存在时），说明口语缩略如何还原、还原后语气是否变化。区分可以日常使用的搭配和只宜理解的文学表达，选1至2个可迁移重点。',
  N3:'学习者达到N3。聚焦从句修饰、指代与省略、固定搭配和语境含义，解释从字面到本句理解的依据；不重复五十音和初级助词定义。明确表达的场合、对象和语气，必要时给更中性的日常说法，学习重点最多2项。',
  N2:'学习者达到N2。压缩基础释义，分析近义表达在语气、距离感、正式程度上的差别，及倒装、跨句连接、修辞或省略如何影响理解（只讲实际存在的现象）。上下文不足时列出合理解释而不定论；用简短日常例句展示可迁移的搭配，少讲已熟悉基础知识。',
  N1:'学习者达到N1。精炼分析语义与语用、文体混用、修辞和歧义，区分文本证据与可能解读，不假定作者意图。只解释值得注意的词义和搭配，不堆基础词条；说明歌词表达与中性日常表达的语感差别，学习重点可以是辨析或理解而非强行背诵。',
}
export const japaneseTeachingInstruction = value => instructions[normalizeJapaneseLevel(value)]

// 各等级共用的歌词阅读边界：艺术表达不能直接当成日常会话范本。
export const JAPANESE_LYRIC_CONTEXT = [
  '先理解本条原文，再结合相邻歌词判断；一行歌词不一定是完整句子，跨行未完句要说明，不擅自补成确定事实。提供的翻译和词典分析只是参考，可能有误。',
  '省略主语、宾语或助词并不自动意味着语法错误。只有有依据时才指出省略；推测补出的成分必须标注“可能/例如/推测”，不能断言说话者、对象、性别、关系或作者意图。歧义须说明依据及不能确定之处。',
  '按实际情况解释口语缩略、倒装、文艺/书面表达、比喻和特殊读法，没有的现象不硬凑。常规读音不等于原唱唱法；仅有文本不能确认演唱、节奏、音调或歌手的发音。',
]
// 原先词句共用全部规则；新整句模式共用前三条，按所选模式单独约束教学篇幅。
export const JAPANESE_LYRIC_GUIDANCE = [
  ...JAPANESE_LYRIC_CONTEXT,
  // 原文将整句JSON字段写进共用规则；改为语义描述，选词释义也可复用而不要求多余字段。
  // 'usage_note必须说明是否适合日常使用及场合、对象或语气；口语化不等于不规范，文学表达也不等于错误，不建议照搬粗鲁或强烈亲密的措辞到不合适场合。',
  // 'everyday_example是帮助迁移的原创日常例句/改写及中文意思，必须明确标为示例，不冒充歌词原文、唯一补全或等义翻译。无法可靠给出时两个字段都留空，不伪造“原始完整句”。',
  // 'learning_focus选1至2项，区分建议主动掌握的常用表达和只需理解的艺术表达；等级仅用于调整讲解，不给词汇或语法编造官方JLPT归属，不强行在每句里找高级语法。全文用中文讲解并保持简明。',
  '日常使用建议须说明是否适合日常使用及场合、对象或语气；口语化不等于不规范，文学表达也不等于错误，不建议照搬粗鲁或强烈亲密的措辞到不合适场合。',
  '日常例句/改写及中文意思是帮助迁移的原创示例，必须明确标为示例，不冒充歌词原文、唯一补全或等义翻译。无法可靠给出时留空，不伪造“原始完整句”。',
  '学习重点选1至2项，区分建议主动掌握的常用表达和只需理解的艺术表达；等级仅用于调整讲解，不给词汇或语法编造官方JLPT归属，不强行在每句里找高级语法。全文用中文讲解并保持简明。',
].join('\n')
