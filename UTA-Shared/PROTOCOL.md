# 当前跨端快照基线

## 2026-12-24 可选精简快照

支持 GZIP 压缩、解压和 SHA-256 的安卓 S4 开发版默认写精简 v4。未设置 compact 时按设备能力选择，显式 false 保持兼容 v3，缺少能力时使用 v3。新增 [S4](tasks/S4.md) 使用 UTA4-、GZIP JSON v4 和按内容独立保存的目录、封面、头像。读取必须先校验关联文件。目录与学习记录还原后沿用 v3 业务语义，不执行手动合并。两种格式分别保护最新已校验本机快照，附件永不进入快照清理。安卓本地已验，Windows 未验。

## v3 兼容格式

范围仅限跨端 WebDAV 快照。不要把桌面专用的本机导出通道与跨端通道混用。

- 依次写入 UTF-8 标记 UTA-CLOUD-BACKUP 加 LF、4 字节小端头长度、UTF-8 JSON 头、学习核心、可选头像。长度按字节计。外层 version=3，catalog.version=2，歌曲在 catalog.songs，coreSize 与 avatarSize 必须与实际一致。
- 核心标记 UTA-LEARNING-BACKUP 加 LF，同样使用 4 字节小端长度和 JSON。跨端核心 version=1，songs 为空数组。音频单独保存并按需下载。拒绝损坏或不支持的格式，不把错误当作空库。
- 日常导歌保留本地已有歌曲与学习记录，按 S2 检查编号、原音频摘要或纯歌词全文身份；异号同曲映射到本机编号，证据不足的疑似同曲跳过提示。旧客户端仅按 ID 时仍有重复风险。当前双端日常 UI 只添加新歌，不提供手动合并入口；整份恢复限历史备份单独确认。
- [完整格式与字段说明](https://github.com/meilawiet/Japanese-song-learning-website/blob/c9979b0fa2e13bc8e12b79eda385b548c6d11bb5/docs/UTA_CROSS_PLATFORM_DATA_PROTOCOL.md)

## 代码入口

安卓 android-dev 的 src/lib/webDav.js 负责传输，cloudBackup.js 读写快照，cloudSongBackup.js 校验目录，cloudSongImport.js 的 planCloudSongImport 计算新增歌曲。调度见 src/components/WebDavAutoSync.jsx。

Windows-exe 的 src/lib/desktopCrossPlatform.js 负责 listCrossPlatformSnapshots、uploadCrossPlatformSnapshot、previewCrossPlatformSnapshot、restoreCrossPlatformSnapshot。src/lib/desktopCloudSongImport.js 的 newCloudSongs 和 mergeNewCloudSongLearning 处理增量导歌。src/lib/cloudAudioCatalog.js 处理音频及偏好，desktop/webDav.cjs 处理桌面传输。

[安卓源码](https://github.com/meilawiet/Japanese-song-learning-website/tree/android-dev/src/lib) · [Windows 源码](https://github.com/meilawiet/Japanese-song-learning-website/tree/Windows-exe/src/lib)

[S1 云同步调度规范](tasks/S1.md) 只在客户端增加检查点与调度选项，不升级快照格式。

[S2 身份和学习记录兼容协议](tasks/S2.md) 在 v3 头上增加可选 syncV2（内部 version=1）。缺失时按旧快照读取；内核合并仅补充明确的掌握记录。撤销、熟词和歌单的协议合并需要两端都支持扩展。扩展读写、校验与合并内核（tests/s2.mjs）继续兼容，不能把 UI 移除合并入口理解为删除 syncV2 字段；后续开放 UI 另行决策。

## S3 来源与恢复

S3 本身沿用 v3。启用 S4 时，以下规则也适用于 v4 主文件。按 [S3](tasks/S3.md) 使用带随机安装来源的时间文件名、设备本地校验回执。安卓坚果云官方端点默认开启兼容清理，显式 false 保持关闭。上传后自动清理仍须单独开启，每次最多 10 份。手动一次确认处理全部预览项，逐份校验并复列目录，出现变化或失败立即停止。nutstorePrune 不写入云端。原始强版本不降级，合格裸版本的回读、删除风险和逐份确认见 S3。旧版与其他来源不参与本机轮换。安卓「云同步 → 历史备份 → 旧版与其他设备备份」提供独立手选删除，默认不勾选。每次只核对一个来源，切换来源清空选择。自动清理及按份数轮换仍仅处理本机。不明文件名不提供删除。

## 当前调度与 UI 行为

扫描和导入预览共用身份判断。不同编号但可唯一确定的同曲自动略过，保留本机记录。新歌或身份冲突仍需核对。身份检查状态仅在本地有效，v3 和 v4 均按 [S2](tasks/S2.md) 判定。

安卓 2.2.0 前台最后编辑后 15 秒检查，空闲 600 秒检查，上传中新编辑排队补传。退出不弹窗、不阻塞，待传 outbox 保存在本机。未处理快照若按 S2 匹配后无新歌且无身份冲突，成功下载解析后自动略过并推进游标；全部略过并上传后清零旧 pending。发现新歌或疑似重复仍暂停自动上传并核对。上述为客户端行为，外层 v3 / 目录 v2 / 核心 v1 + 可选 syncV2(version=1) 不变。Windows 接入及双端联调待验。

## 可选统计字段（安卓 2.2.1）

v4 将同一字段放在 extras 内，沿用 v3 校验与恢复范围。v3 JSON 头部新增可选字段 `studyStats: { version: 1, totalMs, days }`，与 `profile` / `chats` / `ai` / `recent` 同级；`totalMs` 为非负安全整数，`days` 为最多 20000 个 `YYYY-MM-DD` 字符串，存在但损坏时拒绝，外层 v3 / 目录 v2 / 核心 v1 / syncV2 v1 版本号不变。安卓仅在整份覆盖恢复时还原该字段并纳入写前恢复点回滚，缺失时保留本机统计，日常只添加新歌不修改统计；老客户端或尚未实现的 Windows 端可安全忽略该字段，Windows 往返尚未验证。
