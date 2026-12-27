# Windows / Android 跨端互通

当前实现对照 [UTA-Shared f1449b0](https://github.com/meilawiet/Japanese-song-learning-website/blob/f1449b0d52ce951b2c8a592ebe737482e895a9e1/UTA-Shared/WINDOWS_HANDOFF.md)。Windows 1.4.5 兼容 v3 并支持精简 v4。安卓公开版 2.2.1 仍写 v3，支持精简的安卓开发版可写 v4。产品版本与协议版本分开核对。

## 使用

1. 在 Windows 的“设置 → 数据管理 → 云同步”填写 HTTPS WebDAV 目录、账号与应用密码，保存配置、测试连接。安卓填写同一目录；上级目录需已存在，UTA 可创建最后一级目录。
2. 在作为资料来源的设备点击“单独上传”。首次传音频，以后只补传缺失的原始音频；改歌词、封面或学习记录不会重新上传同一音频。
3. 另一端刷新云端快照列表，下载并预览。Windows 按编号、原始音频摘要或纯歌词身份核对，只添加新歌，并带入这些新歌的学习记录。预览会列出新增和跳过数。需要恢复整份资料时，展开「整份覆盖恢复」并确认。
4. 新歌音频可在该设置页按歌曲下载。整份恢复会先保存本机恢复点，同 ID 且实际大小、SHA256 均匹配的音频直接复用。纯歌词歌曲无需下载；未设置时间的句子可以学习和编辑。
5. 下载失败可重试；传输过程可取消。恢复进入本机提交阶段后不能取消，请等待完成。网络异常不会自动删除云文件。

## Windows 同步与历史

- 升级后原有的「仅自动上传新歌」配置继续生效。可改用手动、实时或定时同步。开启自动同步前请确认上传范围，完整快照可含个人资料、对话和 AI 配置，自动同步不含 API Key。
- 「查看变更」只预览。日常同步保留已有歌曲、学习记录、熟词和歌单，识别疑似同曲时提示核对。只改进度的快照校验后略过。保留 syncV2 的映射、撤销和合并内核，界面没有手动合并按钮。添加与整份恢复前重新下载核对，快照内容变化时需重新预览。
- 扫描与预览都按原始音频 SHA-256 唯一匹配异号同曲。没有音频匹配且至少一方是纯歌词时，还要求歌手非空、规范化后的歌名和歌手组合唯一、逐行原文和顺序一致。多个候选、同名证据不足或同编号音频摘要不同均需核对。同曲与新歌并存时，只计入真正的新歌。
- 未带 `identityChecked` 的旧待核对项在下一次检查时重新判断。失败保留待核对状态，取消不会确认。该标记只保存在本机，不改变 v3 或 v4。手动模式、关闭启动检查和定时暂停仍按原设置执行。
- 默认上传 v3。勾选「上传精简快照 v4」并保存后，下次允许上传时即使学习内容没有变化也会按新格式写入。旧设备需要读取时取消勾选，再传一份 v3。保留已有 v4 和附件，迁移时复制完整目录。学习统计 studyStats 只在整份恢复且字段存在时替换，缺失则保留，后续完整云快照可带回。
- 默认保留最近 10 份，已有设置沿用。始终保护每种格式最新的本机已验证快照和手动标记项。严格模式另保留近 7 天每日、近 30 天每周代表。自动清理默认关闭，新上传回读通过后每批最多 10 份。手动清理按确认的完整清单逐份复核，目录变化或无法确认删除结果即停止。
- 仅官方 HTTPS 默认端口 `dav.jianguoyun.com` 缺省启用兼容清理，按份数保留，可关闭。强 ETag 始终用 If-Match，失败停止。兼容模式允许无引号版本经 GET 比对版本、大小与 SHA-256 后删除。**最后一次复核后同名文件被替换仍有误删风险。** 兼容设置与自动清理开关独立。
- 「旧版与其他设备备份」仅支持按单一来源手选，默认全不选，切换来源清空选择。核对名单、二次确认后逐份处理，所有设备都将失去所删云端恢复点。不会把这些文件纳入自动轮换。附件不参与任何快照清理。

API Key 默认不上传；每次选择包含密钥都会再确认。恢复时可选“保留本机 AI 配置和密钥”（Windows 默认）或“使用快照中的 AI 配置”（快照无 Key 时会清空本机 Key）。这是 Windows 的显式选择，不表示旧安卓已经采用相同默认策略。云快照本身没有内容加密；WebDAV 密码只在本机 Windows 加密存储中保存。

主题、字体、字号、窗口布局、托盘偏好和完整的快速打开顺序留在 Windows。按歌语言、注音方式、译文开关、来源/人工注音开关、罗马音位置与绝对时间覆盖按协议保存和使用。Windows 自有的隐藏词注音只在原句、词索引、词面和读音仍匹配时保留，不向安卓假定扩展字段支持。

Windows 内置词典仍只负责日语自动注音。互通的其他语言歌曲保留原文、来源/人工标注和已保存资料，不会交给日语词典重新生成。此接口不等于移植了安卓的全部多语言学习功能。

## 数据与恢复约定

- `UTA-` 开头的 v3 主文件含完整非音频资料。`UTA4-` 开头的 v4 主文件是 GZIP JSON，关联 `_uta-catalog-`、`_uta-cover-`、`_uta-avatar-` 附件。两种格式共用 `_uta-audio-` 原始音频。附件按存储字节的 SHA-256 命名，先写附件、最后写快照，PUT 使用 If-None-Match 星号，回读通过后才确认。
- v4 主文件压缩上限 33 MiB，解压上限 32 MiB。目录分别为 17 和 16 MiB。缺件、损坏或超限会阻止导入。封面单件最多 375000 字节，按引用累计最多 24 MiB。
- 网络在 Electron 主进程进行；渲染进程只调用受限 IPC。仅 HTTPS、Basic 认证、白名单文件名；不跟随重定向。目录使用 PROPFIND，不用 HEAD 猜测音频大小。
- 音频经 256 KiB 分块暂存、流式 SHA256、限额校验。下载在完整大小及摘要正确后才写入歌曲库。切换云目录后，待下载引用不能直接迁移；需先从原目录取得真实音频。
- 只添加新歌时，通过本机回滚记录保护新增歌曲和学习资料。异常退出后，Windows 会先撤销中断的导入，再加载学习界面。
- ID、原文、词元、空人工读音、字面注音、时间原点及共享学习字段保留。相同音频不代表相同歌曲，不按歌名或音频自动合并记录。
- 跨库恢复涉及歌曲库、学习状态、头像、对话和加密凭据，不是单一数据库事务。先写入完整恢复点与持久恢复日志，失败后回滚。中断时下次启动显示恢复提示，暂停后台学习状态写入；从“数据管理”选择恢复点恢复。旧 AI 配置在中断恢复期间另存于 Windows 加密文件，不写明文 Key 到恢复点。
- 现有本地学习备份 v1 继续可读。有纯歌词、待下载歌曲或空时间的新本地备份使用本地 v2；这不是云协议版本。v3 内嵌空 songs 的核心 v1，v4 的 state 在读取时还原为相同核心。
- 跨端设置明确拒绝旧云版本。普通数据管理仍能恢复旧本地备份和本机完整恢复点；不能把只含音频引用的云目录文件冒充完整离线备份。
- 限制：单个云文件 500 MiB、云头及核心 JSON 各 16 MiB、头像 10 MiB、1000 首歌曲、每首 2000 行。未知合法附加字段尽量保留，但安卓歌曲根字段采用白名单，未共同约定的 Windows 扩展不能承诺任意往返。

## 接口定位

| 模块 | 责任 |
| --- | --- |
| `src/components/DesktopCrossPlatformPanel.jsx` | 设置、快照列表、预览、AI 范围、进度、取消、按首下载 |
| `src/lib/desktopCrossPlatform.js` | 固定上传资料视图、原始音频去重、恢复点、恢复与回滚 |
| `src/lib/cloudAudioCatalog.js` | 目录 v2、音频引用、仅音频复用、共享与设备偏好分离 |
| `src/lib/cloudCompact.js` | v4 压缩、流式限额、目录和图片摘要校验、还原 v3 |
| `src/lib/cloudBackup.js` | v3 外层解析、空核心校验、个人资料/对话/头像校验 |
| `desktop/webDav.cjs` | 受限网络、加密凭据、分块暂存、摘要校验、持久恢复日志 |
| `desktop/main.cjs` / `desktop/preload.cjs` | 可信窗口校验及 WebDAV IPC 桥 |

调用 `window.utaDesktop.webDav(action, payload)`：连接 `load/save/clear`；网络 `directory/stat/upload/download`，清理 `pruneSnapshot/deleteSelectedSnapshot`；暂存 `begin/append/digest/read/release`；取消 `cancel`；本机恢复 `recoveryStatus/restoreBegin/loadRecoveryAi/restoreFinish`。暂存只返回随机会话 ID，不接受任意本机路径；恢复点只接受应用自动生成的名称。`onWebDavProgress` 提供字节进度，快照回读校验后才视为上传成功。

## 验证边界

使用附件原创样例和隔离的实际 Windows EXE 验证，没有复制真实用户歌曲或使用真实账号。网络由本机模拟 WebDAV 提供，测试期间注入传输目标，生产代码的 HTTPS 与证书校验没有放宽。Windows 加密凭据在实际 EXE 中验证。

覆盖协议字节长度、纯歌词、null 时间、稀疏 ID、人工空读音、按歌设置、重复音频、未知长度、HTTP 错误、重定向、取消、同长损坏、恢复回滚、中断重启、同音频新歌词及旧备份读取。

2026-12-25 Windows 基线 `4b6709c`，共享 `f1449b0`，共享资料记录的安卓公开提交 `9b62040`。在客户端根目录将 $shared 指向该提交的 UTA-Shared，只使用合成样例。反向生成命令要求输出文件尚不存在。

```powershell
node "$shared/tests/check.mjs" windows
node "$shared/tests/s1.mjs" ./tests/windowsSyncAdapter.mjs
node "$shared/tests/s2.mjs" ./tests/windowsMergeAdapter.mjs
node "$shared/tests/s3.mjs" ./tests/windowsHistoryAdapter.mjs
node "$shared/tests/pair.mjs" ./tests/windowsCompactAdapter.mjs
node "$shared/tests/s4.mjs" ./tests/windowsCompactAdapter.mjs
node tests/windowsCompactPair.mjs "$shared" work/windows-pair-f1449b0.json
node "$shared/tests/pair.mjs" ./tests/windowsCompactAdapter.mjs work/windows-pair-f1449b0.json
```

上述 Windows 离线验证通过。共享交接单记录 Windows 1.4.4 测试包与安卓开发版的隔离互读，以及安卓端单独在坚果云合成目录进行的真机试验。当时的 Windows 本地测试基于 1.4.3，相关改动已纳入 1.4.5。安卓可用 `pair.mjs android` 读回本轮 Windows 反向样例。**本机 Windows 完整客户端与安卓真机在真实 WebDAV 同目录双向往返仍待验收。** 不自动合并已有记录，也不跨端同步删歌。
