# Windows 云同步接入与验收

先读 [交接规则](AGENTS.md)、[任务状态](handoff.json) 和 [协议](PROTOCOL.md)。只在 Windows-exe 开发桌面客户端。不要合并共享分支。以下对照来自 [Windows 4b6709c](https://github.com/meilawiet/Japanese-song-learning-website/tree/4b6709c834f0b397ae3db390fc4949a7cd93e426) 的源码阅读，接手时重新核对 HEAD 与本地改动。已有实现优先复用。`waiting` 表示缺少按当前规范完成的验收。

## 2026-12-25 · Windows 1.4.4 待办与联调范围

**Windows 维护者待办**　请在 Windows-exe 的帮助页搜索“合并学习记录”或“需要合并已有歌曲的掌握记录时”。本地 1.4.4 测试包仍指引用户从历史备份进入已取消的合并入口。请更新说明，保留现有的协议兼容能力，无需恢复按钮。

建议文案

> 日常同步只添加新歌，保留本机已有歌曲和学习记录。能确定是同一首歌时会自动跳过，疑似重复时请先核对。如需用整份备份替换本机资料，请在历史备份中下载预览并单独确认。

验收时对照帮助、日常核对及历史备份预览，确保帮助不再引导手动合并，整份覆盖仍需单独确认。请将修正对应的 Windows 版本和验证结果记入交接单。

### 同曲识别与验收

扫描阶段使用 [S2 身份规则](tasks/S2.md)，与导入预览一致。ID 不同本身不触发核对。只在完整校验后确认已见，失败不推进游标。旧版安卓遗留的待核对项升级后重新判断一次。该检查点仅存本机，快照字段保持不变。

| 合成输入 | 期望结果 |
| --- | --- |
| 异号、原音频 SHA-256 唯一相同 | 跳过，不改变本机进度 |
| 异号、至少一边纯歌词、规范化后歌名歌手唯一匹配且歌手非空、逐行原文相同 | 不弹核对，不重复添加 |
| 同名同歌手但歌词不同且无音频匹配，或匹配不唯一 | 暂停自动上传，提示核对，不覆盖本机 |
| 同编号但已知音频摘要冲突 | 提示核对，不当作同一首自动确认 |
| 已匹配同曲与一首新歌共存 | 待处理项只含新歌，确认后只加一首 |

### 已验证与未验证

- **跨端隔离试验**使用本机 Windows 1.4.4 测试包和安卓开发包中的打包逻辑。Windows 调用 DesktopWebDav，传输目标为本机模拟服务，安卓原生桥使用模拟实现。安卓导出 3 首，Windows 新增 3 首，Windows 再添加 2 首传回，安卓仅新增 2 首。双向重复导入均新增 0 首。v3/v4 互读、附件损坏和缺失拒绝、进度保留通过。模拟坚果云裸版本时，各 22 份各手动清 12 份，分别保留 10 份。自动单轮最多 10 份。异号同纯歌词提示差异在此轮发现，随后调整了安卓扫描。
- **安卓真机及真实坚果云**使用原生 WebDAV、独立目录和合成资料。v4 上传、回读、同曲自动略过、按需下载静音 WAV、摘要校验与解码、只添加和整份恢复通过。独立 IndexedDB 写前保存恢复点，整份恢复写入 3 首后强停进程，重启回滚到原有 1 首，原音频摘要、进度和恢复点清除均已验证。测试使用隔离存储，未操作个人曲库。
- **仍待验证**包括 Windows 完整客户端与安卓在同一真实 WebDAV 目录往返、系统断网、真实服务双端轮换和整份恢复。请勿把本轮结果标为双端 verified。后文的源码差距仅针对公开提交，1.4.4 测试包已具备 v4 读写能力。

## 公开提交 4b6709c 对照基线

**旧客户端兼容风险**　[安卓公开版 2.2.1](https://github.com/meilawiet/Japanese-song-learning-website/tree/9b62040b0a7fd1634d9ae1dd15e4a92089b472ca) 写 v3。安卓未发布的开发版在支持设备上默认写 v4。上述 Windows 分支多处仅接受 `UTA-`，可能显示旧备份或空目录。联调前可在新版安卓关闭精简并新传一份 v3。已有 v4 及其附件原样保留。桌面先保留 v3 写入，打通双格式读取和恢复后再开放精简写入。桌面本地完整导出独立保留。

## 一次同步怎么走

1. **触发与互斥**　按 [S1](tasks/S1.md) 处理模式、启动和联网。实时模式前台编辑防抖 15 秒，空闲检查 600 秒。手动与自动共用锁。按账号和目录持久化检查点，记录上传开始时的修订号。期间修改进入 outbox，完成后重新检查再补传。退出不弹窗、不阻塞，重启先处理恢复点。
2. **列目录与读取**　只将 `UTA-*.uta-backup` 和 `UTA4-*.uta-backup` 主文件放进同一队列，服务器修改时间降序，同时间按文件名降序。首次只检查最新一份，其他可在历史中查看。后续依次处理未见项和元数据变化项。升级时检查旧过滤器漏掉的 v4，不能直接标为已见。仅含 v4 的目录也有备份。未支持或缺件时提示原因，不能据此当成空库上传、确认或清理。
3. **核对与写入**　完整校验后先按 [S2](tasks/S2.md) 用原音频摘要或纯歌词全文识别。无新歌且无冲突时推进游标，继续扫描。新歌或冲突暂停自动上传。标题与歌手相似仅用于提示。只添加确认的新歌，保留本机已有歌曲、掌握记录、人工修改、熟词、歌单和统计。取消或失败不确认，成功或明确跳过才确认。两端均不展示手动合并入口。保留 `syncV2.version=1` 的校验、映射及撤销内核。整份覆盖限历史备份另行确认，按 [S3](tasks/S3.md) 写前建立恢复点并支持回滚。
4. **上传与确认**　无待核对项后检查修订、内容指纹、目标格式和上次上传文件是否仍在目录。格式切换或原文件消失时不能仅凭摘要跳过。上传前复列，目录变化则推迟。按 [S4](tasks/S4.md) 先复用或补传附件，最后条件创建主文件。回读核验后才记本机回执。失败保留队列，不能把后续编辑误记为已传。快照缺歌不传播删除。
5. **清理**　只有明确开启自动清理且新上传已回读验证，才可自动轮换本机来源。清理失败单独报告，避免重传。历史管理的两类手动操作见下表。所有路径均排除音频、目录、封面和头像附件。

## 对照 Windows 公开提交 4b6709c 的代码

| 阶段 | 已有入口和待核对的差异 |
| --- | --- |
| S1 | `src/lib/desktopSync.js` 和 `useDesktopSync.js` 已有实时调度、队列和待核对状态。检查 `/^UTA-/` 过滤、仅比较 digest 的跳过逻辑，以及启动、隐藏和退出后的恢复。 |
| S2 | 复用 `src/lib/desktopCloudIdentity.js`、`desktopCloudSongImport.js`、`desktopMerge.js` 和 `cloudBackup.js`。`src/components/DesktopCrossPlatformPanel.jsx` 历史预览仍有“合并学习记录”分支，需和日常核对统一。区分仅新增和整份恢复，核对可选 studyStats 的保留语义。 |
| S3 | `src/lib/desktopHistory.js`、`desktopCrossPlatform.js`、`desktop/webDav.cjs` 及面板一起核对。现有默认 5、手动截取前 10 条和只保留强 ETag 的处理需要调整。解析成功属性块，出现冲突暂停。保留原始版本供复核。 |
| S4 | 同时核对 `src/lib/cloudAudioCatalog.js`、`desktopCrossPlatform.js`、调度器、历史和 `desktop/webDav.cjs` 文件名白名单。统一双格式枚举、预览、下载、上传、回读及容量统计。仅加入 S4 规定的合法文件名。附件只能按类型和摘要寻址，禁止任意路径或作为快照删除。 |

### 份数与删除权限

| 操作 | 范围和确认 |
| --- | --- |
| 上传后自动清理 | `autoPrune` 默认关。仅本机已验证项，每轮最多删除 10 份。 |
| 本机手动清理 | `keepRecent` 缺省保留 10 份，沿用已保存值。一次预览并确认全部可清理项，逐项复核，不得扩展名单。 |
| 旧版及其他设备 | 只在独立入口按单一来源手选，默认全不选，换来源清空，二次确认。删除后所有设备都失去该云端恢复点。未接入时保留。 |

例如坚果云兼容模式有 26 份同格式本机快照，均已验证，无额外保护，保留 10 份。手动预览应为 16 份，自动首轮最多清 10 份。标记保留、每种格式最新有效项与最近 N 份取并集。严格模式另保留每日及每周代表。每删一份都复列确认消失，出现变化或失败即停。

`nutstorePrune` 与 `autoPrune` 独立。仅官方 HTTPS 默认端口 dav.jianguoyun.com 缺省启用兼容，显式 false 关闭。强 ETag 始终用 If-Match，不得失败降级。裸版本的范围、原生层复核和同名替换风险严格按 [S3](tasks/S3.md) 处理。未完成防护时保持严格模式。

## 在 Windows 客户端根目录运行

Node.js 22 或以上，按客户端说明安装依赖。以下 PowerShell 将共享资料放进独立临时目录。先运行离线样例和已有适配器。S3 新增兼容用例可能暴露旧实现的差异。

```powershell
$checkout = Join-Path ([IO.Path]::GetTempPath()) ("uta-shared-" + [guid]::NewGuid())
git clone --depth 1 --single-branch --branch codex/uta-shared https://github.com/meilawiet/Japanese-song-learning-website.git $checkout
git -C $checkout rev-parse HEAD
$shared = Join-Path $checkout UTA-Shared
node "$shared/tests/pair.mjs"
node "$shared/tests/check.mjs" windows
node "$shared/tests/s1.mjs" ./tests/windowsSyncAdapter.mjs
node "$shared/tests/s2.mjs" ./tests/windowsMergeAdapter.mjs
node "$shared/tests/s3.mjs" ./tests/windowsHistoryAdapter.mjs
```

在 Windows 工作区新增 `tests/windowsCompactAdapter.mjs`，按 [S4 接口](tasks/S4.md) 调用桌面真实解析器和写入器。读通后运行第一条，写通后再运行第二条。

```powershell
node "$shared/tests/pair.mjs" ./tests/windowsCompactAdapter.mjs
node "$shared/tests/s4.mjs" ./tests/windowsCompactAdapter.mjs
```

## 交回安卓的验收材料

- 按 [样例说明](tests/README.md) 提供 Windows 编码器产生的 v3、v4 和附件，记录两端 HEAD、共享版本、实际命令、结果和未验项。禁止使用个人数据或复制安卓产物充当 Windows 导出。
- 双向验证 v3 单独、v4 单独和混合目录。空库加一首，再同步新增零首。只改已有歌曲进度不覆盖对端，异号同曲不重复，疑似重复取消后仍待核对。
- 切格式后无编辑也能上传。只改进度不重传附件。缺图、等长损坏、截断、断网、低空间、进程中断均保留原库和未确认状态。恢复重启先回滚。验证清理范围及中途版本变化停批。
- 真实传输只用双方同意的隔离合成目录，绝不接触个人音频。两端都完成导入、反向导出和旧版回归后才标 verified。
