import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Menu, X } from 'lucide-react'
import { FeedbackFormLink } from '../components/FeedbackInvite.jsx'
import './help.css'

// 帮助内容随应用提供。原目录分为「快速开始」和「使用指南」，现按三个使用阶段编排。
const groups = [
  { title: '快速启动', topics: [
    { id: 'import', title: '导入歌曲', intro: '把音频和歌词放进歌曲库，再从学习首页打开歌曲。', sections: [
      { title: '导入手机文件', text: '在「学习」或「我的」点击「导入歌曲」，选择「从手机文件导入」。可以选取音频和歌词文件，也可以粘贴歌词。' },
      { title: '在线查找歌词', text: '在导入页使用在线查找，按歌名和歌手搜索。选定结果后，先核对歌曲版本和歌词是否对应。' },
      // 本机回收站默认保留 30 天，云端与网页行为保持原约定。
      { title: '找回误删歌曲', text: '删除的本机歌曲保留 30 天。在「我的 → 设置 → 数据管理 → 歌曲回收站」恢复音频、歌词、学习记录、人工注音、AI 对话和仍存在的歌单归属。删除提示里的「查看回收站」可直达该页。到期自动清理，彻底删除和清空需要再次确认。到期清理或彻底删除后不可恢复。回收站不进入云备份，只保存在本机。同 ID 歌曲已存在时不会覆盖。' },
      { title: '稍后补充音频', text: '只有歌词时也可以先导入。之后到歌曲库长按歌曲，进入编辑补充音频。' },
      // 入口名称与紧凑歌曲库保持一致。
//       // 旧入口 { title: '整理歌曲库', text: '点分类查看最近学习或已掌握的歌，左右滑动可找到自建歌单。点加号新建歌单，长按一首歌可加入多个歌单。歌单只保存在这台设备上。' },
      // 旧入口 { title: '整理歌曲库', text: '点分类查看最近学习或已掌握的歌，左右滑动可找到自建歌单。点加号新建歌单，长按一首歌可加入多个歌单。歌单只保存在这台设备上。' },
//       { title: '整理歌曲库', text: '在「我的」直接查看全部歌曲，点放大镜可搜索、筛选和排序。点「我的歌单」旁的加号新建歌单，点歌曲右侧菜单加入歌单。歌单只保存在这台设备上。' },
      // 原加号入口说明 { title: '整理歌曲库', text: '在「我的 → 音乐」打开「我的收藏」查看全部歌曲。点加号新建歌单，点歌曲右侧菜单加入歌单。歌单内可搜索和排序，完整歌曲库从学习页打开。' },
      // 旧版未提及收藏封面 { title: '整理歌曲库', text: '在「我的 → 音乐」打开「我的收藏」查看全部歌曲。点列表末尾的「新建歌单」创建歌单，点歌曲右侧菜单加入歌单。歌单内可搜索和排序，完整歌曲库从学习页打开。' },
      { title: '整理歌曲库', text: '在「我的 → 音乐」打开「我的收藏」查看全部歌曲。点收藏右侧的「⋮」可自选封面或恢复默认。点列表末尾的「新建歌单」，点歌曲右侧菜单加入歌单。歌单内可搜索和排序，完整歌曲库从学习页打开。' },
      // 说明分类依据，区分自动更新与手动整理。
      { title: '按学习进度找歌', text: '「我的收藏」下方有三张自动歌单。全部歌词都掌握的歌在「已掌握」，掌握了一部分的在「学习中」，还没掌握任何一句或没有歌词的在「未开始」。标记或撤销后歌曲会自动换组。自动歌单不能编辑或删除，长按歌曲仍可加入自定义歌单。' },
    ] },
    // 原「逐句学习与跟唱」拆成两个条目，方便直接找到各自的播放操作。
    { id: 'sentence', title: '逐句学习', intro: '每次听一句，边听边看歌词和注音。', sections: [
      // 说明定位与掌握进度的区别，避免用户担心重来会丢失记录。
      { title: '继续上次学习', text: '首页点「继续学习」或重新打开歌曲，会回到上次那一句，恢复模式和倍速，点播放才会出声。每首歌的位置只存在本机，移入回收站时清除。' },
      // 首页和「更多」已移除重来按钮，旧说明仅留作对照。
      // { title: '从头开始', text: '在首页的续学卡片或学习页「更多」里点「从头开始」，会回到第 1 句并暂停。已掌握的句数不会改变。' },
      { title: '播放一句', text: '打开歌曲，选择「逐句学习」，点按任意一句开始播放。播到句尾会停下，再点播放键可重听当前句。' },
      { title: '选段播放', text: '先双击起始句，再双击结束句。选中范围高亮后，点底部播放键即可从段首播放，播到段尾会自动停下。' },
      // 循环次数包含第一遍，停顿只在两遍之间出现。
      { title: '循环跟读', text: '点播放键左侧的「跟读」，选循环次数和句间停顿，点「开启跟读」。再点歌词或播放键开始。选段时整段算一遍。倒计时中点方块可停止本轮，再点跟读可关闭。' },
      { title: '自定义跟读', text: '两行最后一项都可以自定义。循环次数填 2 到 99 的整数，句间停顿填 0 到 60 秒，支持一位小数，例如 1.5 秒。' },
      // 原说明未区分解析卡片和播放操作。
      // { title: '查看注音与解析', text: '在歌曲页的「更多」里选择注音类型。配置 AI 服务后，可以点按歌词旁的解析图标查看单词和语法。' },
      { title: '查看注音与解析', text: '在歌曲页的「更多」里选择注音类型。点歌词旁的星光图标查看单词和语法，再点一次收起。展开或收起解析都不会打断播放。首次生成解析需要配置 AI 服务。' },
      { title: '默认注音方式', text: '在「我的 → 设置 → 学习复习」或歌曲页「更多」修改默认注音。单独选过注音的歌曲保留原选择。想恢复统一设置时，在本曲注音类型里选「跟随默认」。' },
    ] },
    { id: 'sing', title: '跟唱练习', intro: '连续播放歌曲，歌词高亮会跟随播放进度。', sections: [
      { title: '开始跟唱', text: '在歌曲页选择「跟唱练习」，按下播放键即可。可以用倍速按钮放慢音频。' },
      { title: '跳到指定歌词', text: '拖动进度条或点按歌词来定位。双击起始句和结束句可选出一段，再按播放键练习这一段。' },
    ] },
  ] },
  { title: '使用指北', topics: [
    { id: 'about', title: 'UTA 是什么', intro: 'UTA 是一款用歌曲和歌词学习语言的应用。', sections: [
      { title: '从喜欢的歌开始', text: '导入歌曲后，可以查看歌词、注音和歌词文件提供的翻译，逐句听读或跟着原声练习。' },
      { title: '用 Anki 复习', text: '把 AI 讲解中的单词、固定搭配和语法制成 Anki 卡片。' },
    ] },
    { id: 'timing', title: '调整歌词时间戳', intro: '歌词出现得太早或太晚时，可以微调对应的时间点。', sections: [
      { title: '调整一句', text: '在歌曲页打开「更多 → 调整时间戳」，选中歌词。+0.2s 让该句更晚出现，−0.2s 让它更早出现。' },
      { title: '调整一段', text: '在调整模式下，分别双击起始句和结束句，再使用右侧按钮统一微调这段歌词。' },
    ] },
    // 安卓用熟词本管理已掌握单词，复习在 AnkiDroid 中完成。
    { id: 'review', title: '熟词本与 Anki', intro: '在 UTA 管理已掌握单词，把想复习的单词、搭配和语法加入 Anki。', sections: [
//       { title: '管理已掌握的单词', text: '在整句解析的单词旁点「熟」，即可加入熟词本。点主导航的「熟词本」查看或移出单词。' },
      { title: '管理已掌握的单词', text: '在整句解析的单词旁点「熟」，即可加入熟词本。点「我的 → 熟词本」查看或移出单词。' },
      { title: '连接 AnkiDroid', text: '先安装并打开 AnkiDroid，再进入「我的 → 设置 → 学习复习 → 复习配置 · Anki」。点「测试连接」并允许访问。看到「连接成功」后，可以选择或创建默认牌组。' },
      { title: '预览并添加卡片', text: '打开歌词的整句解析，在想复习的单词、固定搭配或语法旁点「加入 Anki」。可以选择牌组、预览卡面和卡背，并修改讲解。歌曲有封面时会带上封面，有可用原唱片段时可选择带上音频。' },
      { title: '试听与裁剪原唱', text: '在制卡预览点「试听」可检查要附上的音频。遇到句尾间奏，展开「裁剪」并向前拖动终点，也可以调整起点或恢复原片段。裁剪只用于这次制卡。' },
      { title: '补充已有卡片', text: '再次遇到已保存的词形或同一原形的其他变形时，可按提示补充例句和讲解，也可独立保存一张卡片。保存后到 AnkiDroid 的对应牌组复习。' },
    ] },
    { id: 'readings', title: '手动注音', intro: '发现自动读音与实际唱法不一致时，可以手动修改。', sections: [
      { title: '只修改这一句', text: '在学习页长按歌词，进入「编辑这一句」，校正对应词的读音后点「保存修改」。' },
      { title: '同步到整首歌', text: '点「保存并同步整首歌」，可把本句的人工注音应用到这首歌里其他相同的完整词。如果相同写法在不同句里读法不同，可以逐句保存。' },
    ] },
    { id: 'appearance', title: '个性化', intro: '从「我的」调整个人资料和显示效果。', sections: [
      { title: '个人资料', text: '进入「个人资料」可修改昵称、上传并裁剪头像，也可以调整用于 AI 讲解的日语水平。' },
      { title: '主题配色与背景', text: '进入「外观」可选择浅色、深色或跟随系统，调整主题配色，或从相册选择背景图片。' },
      { title: '字体与字号', text: '展开「外观」里的「字体与字号」，选择字体，分别调整应用字号和歌词字号。' },
    ] },
  ] },
  { title: '进阶使用', topics: [
    { id: 'ai', title: '配置 AI 服务', intro: '配置自己的服务后，可使用歌词解析和「问 AI」。', sections: [
      { title: '填写并测试', text: '进入「我的 → 设置 → AI 服务」，选择服务或填写兼容服务的 API 地址、API Key 和模型名称。点「测试连接」，成功后点「保存设置」。' },
      { title: '开始解析', text: '返回歌曲页点按歌词旁的解析图标，也可以使用「问 AI」。测试和解析可能产生调用费用。' },
    ] },
    { id: 'ai-teaching', title: 'AI 讲解模式', intro: '根据日语水平和希望了解的细节，选择适合自己的歌词讲解。', sections: [
      { title: '选择日语水平', text: '首次使用时会弹出学习设置。已有的选择会预先选中，也可以点「稍后设置」，设置或关闭一次后升级版本不再重复弹出。以后可以在「我的 → 设置 → 学习复习」调整日语水平和 AI 讲解模式。' },
      { title: '简略模式', text: '先解释整句意思，再挑重点讲解。每句的单词和语法各最多 2 项。' },
      { title: '详细模式', text: '同样分为整句意思、单词和语法。单词和语法没有固定条数，可以按这句歌词补充更多细节。' },
      { title: '何时生效', text: '设置用于之后生成的讲解。若要用新设置查看已解析的句子，可以手动重新生成。' },
    ] },
    // 原「备份与恢复」纳入「数据同步」，同步方式仍以实际的云备份与恢复为准。
    { id: 'backup', title: '数据同步', intro: '通过 WebDAV 在设备间备份和恢复 UTA 资料。', sections: [
      // 旧入口 { title: '打开云同步', text: '从「我的 → 设置 → 数据管理 → WebDAV 云备份」进入，填写服务地址和账号信息。' },
//       { title: '打开云同步', text: '点「我的 → 云同步」，在右上角设置 WebDAV 地址、账号和应用密码。电脑上传后点「立即同步」，核对差异并预览，默认只添加新歌。' },
      { title: '打开云同步', text: '点「我的 → 云同步」，在右上角设置 WebDAV 地址、账号、应用密码和上传范围。点「立即同步」检查云端，出现「查看变更」时点开核对新歌。' },
      // 原提示保留对照。
      // { title: '上传与恢复', text: '先在有最新资料的设备上传备份，再在目标设备连接同一目录，选中备份并查看预览。确认恢复会替换目标设备的本地数据。' },
//       { title: '选择模式', text: '默认手动。实时模式在前台修改后约 30 秒同步，空闲每 10 分钟检查。定时模式按秒设置。两种自动模式都可开启启动检查。' },
//       { title: '选择模式', text: '在云同步首页切换模式，选中即保存。实时模式在前台修改后约 30 秒同步，空闲每 10 分钟检查。定时可自定义间隔。两种自动模式都可开启启动检查。' },
      { title: '选择模式', text: '点选模式即保存。实时模式下，应用在前台时会在最后一次修改约 15 秒后同步，空闲时每 10 分钟检查。定时模式可自定义间隔。两种自动模式都支持启动检查。' },
      { title: '查看进度', text: '「我的」云朵图标上，绿勾表示已同步，橙点表示等待同步，转动的箭头表示正在同步，红色叹号表示失败，蓝点表示云端有变更待核对。' },
      { title: '继续学习', text: '实时上传期间可以继续学习。新修改会合并，上传成功后接着同步。退出时会保留待上传标记，回到前台并联网后继续检查。' },
      // S2 保留原来的只添加入口，合并需独立确认。
//       { title: '合并记录', text: '查看导入详情后可以选择添加新歌并合并记录。先核对撤销、熟词和歌单变化。无法确认的同曲会跳过，歌词不一致时保留本机进度。旧快照不含熟词和歌单。' },
//       { title: '合并记录', text: '展开「查看可合并的学习记录」，先核对撤销、熟词和歌单变化，再确认合并。无法确认的同曲会跳过，歌词不一致时保留本机进度。旧快照不含熟词和歌单。' },
      // 已有歌曲只保留本机记录，不再提供合并操作。
      { title: '只添加新歌', text: '歌曲编号都已存在时会自动略过。发现新歌可确认添加，疑似重复的歌曲会跳过。手机原有的学习进度、熟词和歌单会保留。' },
//       { title: '上传与恢复', text: '发现云端新快照后，自动上传会暂停。核对后可只添加新歌或跳过，学习记录保留。单独选择整份覆盖才会替换本机数据。' },
      { title: '上传与恢复', text: '有待核对的备份时自动上传会暂停。可只添加新歌或跳过，保留手机记录。单独上传需要确认。整份覆盖入口在「历史备份 → 下载并预览」里。' },
      // 精简格式需要新版设备，专门说明附件和旧版本的关系。
//       { title: '精简备份', text: '所有设备都支持后，可在「云同步 → 连接设置 → 上传范围」开启。新快照会压缩，封面、头像、歌曲目录和音频单独复用。历史备份里可查看各项用量。请保留同目录的附件，精简快照单独下载不能恢复。关闭后下次上传使用兼容格式。' },
      // 根据 WebView 能力决定缺省格式，提示首传与后续差异。
      { title: '精简备份', text: '支持压缩的设备默认开启，可在「云同步 → 连接设置 → 上传范围」关闭。精简主文件与目录、图片分开保存，第一次仍需上传附件。只改学习进度时会复用未变附件。旧备份不会自动转换。旧版或未适配的电脑端需要兼容格式。迁移请复制整个云端目录。' },
      // 自动清理和同步是两个独立开关。说明复核操作与删除分开。
//       { title: '备份清理', text: '在连接设置中开启「上传后自动清理」。除最近几份外，还保留近 7 天每日、近 30 天每周的备份及手动保留项。清理暂停时到「历史备份 → 备份管理」查看原因。若出现「复核本机备份」，可下载核对，每次最多 5 份，只更新本机记录。云盘无法提供可靠版本时仍可备份和下载。' },
      // 清理授权与定时上传相互独立。
//       { title: '备份清理', text: '在连接设置开启「上传后自动清理」，默认保留最近 10 份，每次最多删除 10 份。默认还留近 7 天每日、近 30 天每周备份。坚果云若返回无引号版本号，可单独开启「坚果云兼容清理」，仅按份数轮换。校验后同名文件被替换可能误删。始终保留手动保留项及每种格式最新一份，不清理其他设备和音频。到「历史备份 → 备份管理」查看结果或确认手动清理。复核只更新本机记录。' },
      // 手选不扩大上传后自动删除范围。
      { title: '删除旧版或其他设备备份', text: '在「云同步 → 历史备份」顶部点「旧版与其他设备备份」，选择一个来源，勾选后点「核对所选」。确认时间、大小、来源和剩余份数，再点「删除所选」并确认。所有设备都将无法从这些备份恢复。其他设备的保留标记在这里不可见。自动清理仍只处理本机快照，不删除音频或图片。' },
      { title: '备份清理', text: '坚果云默认启用兼容清理，可在连接设置关闭。自动删除仍需单独开启「上传后自动清理」，每次最多 10 份。到「历史备份 → 备份管理」可一次确认清理全部符合条件的旧备份。默认保留本机最近 10 份，额外保护手动保留和每种格式最新一份。其他设备及音频不动。坚果云普通删除无法防止校验后同名文件被替换。严格模式另留近 7 天每日及近 30 天每周代表。' },
    ] },
    { id: 'lyric-sources', title: '在线歌词源配置', intro: '可为在线查找添加来源，并在导入时选择使用哪个来源。', sections: [
      { title: '添加来源', text: '进入「我的 → 设置 → 数据管理 → 歌曲与歌词来源」，填写来源名称和网址，然后点「添加来源」。' },
      { title: '在导入页使用', text: '打开「导入歌曲」里的在线查找，选择已配置的来源，再按歌名和歌手搜索。标记为支持应用内歌词搜索的来源可直接搜索，其他网址会在浏览器中打开。' },
      { title: 'UtaTen 搜索', text: '当前网络无法直连 UtaTen 时，需要先开启网络代理（魔法），再返回 UTA 选择 UtaTen 搜索歌词。' },
    ] },
  ] },
]

export default function AndroidHelp({ onBack }) {
  const [topicId, setTopicId] = useState(groups[0].topics[0].id)
  const [directoryOpen, setDirectoryOpen] = useState(false)
  const body = useRef(null)
  const menuButton = useRef(null)
  const directory = useRef(null)
  const topic = groups.flatMap(group => group.topics).find(item => item.id === topicId)

  // 打开目录后，返回键和 Esc 先关闭侧栏，键盘焦点留在目录内。
  useEffect(() => {
    if (!directoryOpen) return
    directory.current?.querySelector('button')?.focus()
    const close = event => {
      event.preventDefault()
      event.stopImmediatePropagation()
      setDirectoryOpen(false)
    }
    const onKey = event => {
      if (event.key === 'Escape') close(event)
      if (event.key !== 'Tab') return
      const buttons = directory.current?.querySelectorAll('button')
      const first = buttons?.[0], last = buttons?.[buttons.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('uta:navigate-back', close, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('uta:navigate-back', close, true)
      window.removeEventListener('keydown', onKey, true)
      menuButton.current?.focus({ preventScroll: true })
    }
  }, [directoryOpen])

  function selectTopic(id) {
    setTopicId(id)
    setDirectoryOpen(false)
    if (body.current) body.current.scrollTop = 0
  }

  return <section className="uta-help" aria-labelledby="uta-help-title">
    <header className="uta-help-header">
      <button className="refined-icon" type="button" onClick={onBack} aria-label="返回我的"><ArrowLeft size={22} /></button>
      <h1 id="uta-help-title">帮助</h1>
      <FeedbackFormLink />
      <button ref={menuButton} className="refined-icon" type="button" aria-label="打开帮助目录" aria-haspopup="dialog" aria-expanded={directoryOpen} aria-controls={directoryOpen ? 'uta-help-directory' : undefined} onClick={() => setDirectoryOpen(true)}><Menu size={24} /></button>
    </header>
    <div className="uta-help-body" ref={body}>
      <div className="uta-help-layout">
        {/* 原窄屏下拉目录由右侧抽屉统一接管。
        <label className="uta-help-mobile-directory">
          主题目录
          <select value={topicId} onChange={event => selectTopic(event.target.value)}>
            {groups.map(group => <optgroup label={group.title} key={group.title}>
              {group.topics.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
            </optgroup>)}
          </select>
        </label> */}
        <article className="uta-help-article">
          <h2>{topic.title}</h2>
          <p>{topic.intro}</p>
          {topic.sections.map((section, index) => <section key={section.title} id={`uta-help-section-${index}`}>
            <h3>{section.title}</h3>
            <p>{section.text}</p>
          </section>)}
        </article>
        <nav className="uta-help-index" aria-label="本页内容">
          <h2>本页内容</h2>
          {topic.sections.map((section, index) => <button type="button" key={section.title} onClick={() => document.getElementById(`uta-help-section-${index}`)?.scrollIntoView({ block: 'start' })}>{section.title}</button>)}
        </nav>
      </div>
    </div>
    {directoryOpen && <div className="uta-help-drawer-backdrop" onClick={event => { if (event.target === event.currentTarget) setDirectoryOpen(false) }}>
      <aside id="uta-help-directory" className="uta-help-drawer" ref={directory} role="dialog" aria-modal="true" aria-labelledby="uta-help-directory-title">
        <div className="uta-help-drawer-header">
          <h2 id="uta-help-directory-title">帮助目录</h2>
          <button className="refined-icon" type="button" aria-label="关闭帮助目录" onClick={() => setDirectoryOpen(false)}><X size={22} /></button>
        </div>
        <nav className="uta-help-directory" aria-label="帮助章节">
          {groups.map(group => <div className="uta-help-group" key={group.title}>
            <h3>{group.title}</h3>
            {group.topics.map(item => <button type="button" key={item.id} aria-current={topicId === item.id ? 'page' : undefined} onClick={() => selectTopic(item.id)}>{item.title}</button>)}
          </div>)}
        </nav>
      </aside>
    </div>}
  </section>
}
