# 可执行基线检查

## 双格式固定样例

在共享仓库根目录用 Node.js 22 或以上运行 `node UTA-Shared/tests/pair.mjs`，无需安装客户端依赖。脚本在内存核对 [android-pair.json](../fixtures/android-pair.json) 中的五份文件，验证文件名、长度、SHA-256、v3 二进制帧和 v4 GZIP 引用，比较目录、图片、统计和掌握记录。该步骤仅校验样例。接入客户端的方法见 [Windows 指南](../WINDOWS_HANDOFF.md)。

- 输入采用 [one-song.json](../fixtures/one-song.json) 的纯歌词歌曲，附合成 JPEG 封面和 PNG 头像，已掌握行号为 `[0]`。安卓工作区用 createLearningBackup、createCloudBackup 和 packCompact 生成两种主文件。样例不含音频，示例来源串为固定测试值。
- Windows 反向导出用同一歌曲、行号和图片，保持两种格式输入一致。输出 JSON 为 `{"producer":"windows","files":[...]}`，每项包含 name、size、sha256、base64，分别为文件名、字节数、原始字节的小写十六进制摘要和标准 Base64。使用合成 w 来源。两份主文件共用三个附件样本。允许压缩编码不同，无需逐字节复刻安卓主文件。
- 安卓客户端根目录运行 `node "$shared/tests/pair.mjs" android ./windows-pair.json` 读回对方样例。此处 `$shared` 指向 UTA-Shared 目录。省略最后的 JSON 路径则读取内置安卓样例。还需按 S1–S4 验收实际调度、传输和失败回滚。

## S4 精简备份

完成前四组检查后运行 `node "$shared/UTA-Shared/tests/s4.mjs" android`，或把 android 换为 Windows 适配模块路径。接口和双向要求见 [S4](../tasks/S4.md)。样例在内存组装 GZIP、合成图片和纯歌词，不发起网络请求。

在客户端工作区根目录执行，Node.js 22 以上，先按客户端 README 安装依赖。下面命令把共享文件解包到新的临时目录，不切分支。Git Bash 可用。

```sh
git fetch origin refs/heads/codex/uta-shared:refs/remotes/origin/codex/uta-shared
shared=$(mktemp -d)
git archive origin/codex/uta-shared UTA-Shared | tar -x -C "$shared"
node "$shared/UTA-Shared/tests/check.mjs" android
```

Windows 客户端把最后的 android 改成 windows。脚本按当前工作目录读取真实解析器。若客户端使用打包器专用导入，按本端测试框架接入相同样例并报告差异，不能将加载失败当作通过。

合成样例只包含一首纯歌词歌曲。检查快照读取、掌握记录和截断拒绝。安卓额外检查重复导入。Windows 仍需验证 newCloudSongs、反向导出以及双端实际往返。此脚本不会访问云盘。

## S1 行为检查

安卓执行 node "$shared/UTA-Shared/tests/s1.mjs" android。Windows 执行 node "$shared/UTA-Shared/tests/s1.mjs" ./tests/windowsSyncAdapter.mjs，最后的路径指向 Windows 工作区内已有的适配层。两者都在客户端根目录运行。

适配层只映射真实实现的函数签名与结果。禁止复制预期结果充当实现。Node ESM 导出如下：

- REVISION 是本地修订标记键。nextSyncDelay(config,last,now,dirtyAt) 以毫秒计算延迟，暂停返回 null。
- synchronize(options) 返回 Promise。options 提供 config、automatic、storage.getItem/setItem 和异步 list、download(name)、inspect(file)、create()、upload(backup)。列表是 name、size、modified 对象数组。inspect 返回 cloudCatalog=true 和 manifest.songs，create 返回 songs、state、extras。upload 返回新文件名。需要核对时返回 pending.key、diff.added 歌曲数组和 diff.similar 疑似重复 ID 数组。失败应拒绝 Promise。
- acceptSnapshot(config,key,storage) 确认指定待处理项，成功返回 true。readSyncState(config,storage).revision 返回已上传的本地修订号。
- 脚本只模拟传输与解析结果。基线脚本另验真实解析器。桌面端还需验证自动启动、窗口隐藏与恢复、退出、坏文件、取消预览、并发上传、旧版本读写和反向导出，记录未覆盖项。

## S2 行为检查

此处 merge=true 与 preview 的合并摘要检查针对保留的协议及内核兼容，日常同步界面不提供合并按钮；日常 UI 仅添加新歌、保留本机学习记录。

安卓执行 node "$shared/UTA-Shared/tests/s2.mjs" android。Windows 执行 node "$shared/UTA-Shared/tests/s2.mjs" ./tests/windowsMergeAdapter.mjs。路径指向 Windows 工作区自身的适配文件，调用生产逻辑，禁止用固定结果代替实现。

- 导出 WORD_KEY、PLAYLISTS_STORAGE_KEY 和 BACKUP_STORAGE_KEYS.progress 三个测试存储键。测试使用 getItem、setItem、removeItem 和 JSON 文本，实际桌面数据库可用适配层转换。
- 同步函数 captureMerge(songs,progress,storage,true) 记录本机编辑并返回 syncV2。createLearningBackup([],state) 返回核心 Blob。createCloudBackup(core,extras) 返回 v3 Blob。异步 inspectCloudBackup(blob) 必须读回 extras.syncV2 和 manifest。
- 异步 importCloudSongs(inspection,options) 接收 storage、loadSongs()、replaceSongs(songs)。preview=true 返回只读结果 added 及 merge.learned。merge=true 合并，默认只加新歌。详见 [S2 字段与预期](../tasks/S2.md)。
- 此检查通过后仍需提交 Windows 实际编码器产生的合成样例，验证安卓读取、旧客户端互读、截断拒绝和回滚，不能把同一实现的往返当作双端验收。

## S3

在客户端根目录运行 node UTA-Shared/tests/s3.mjs android，Windows 改传测试适配模块路径。适配器需导出 ownerId、remember、historyPlan、pruneHistory，参数结构与同步回调参见 s3.mjs。使用合成目录，默认条件清理用例记录拟删除文件名。混合目录测试包含 26 份本机 v4 和 1 份较早的本机 v3。保护该 v3 和最新 10 份 v4。自动路径传 requiredLatest，本轮清理 10 份。手动路径传 expected 完整名单，一次确认 16 份。两者都必须保留旧版及其他端文件。坚果云兼容用例检查显式授权与手动保留，并模拟删除后目录仍有目标的失败情形。正常分支在内存中移除已删条目供复列确认，禁止访问实际服务。接入生产代码前另验传输层和异常恢复。
