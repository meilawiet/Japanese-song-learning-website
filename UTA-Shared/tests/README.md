# 可执行基线检查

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

安卓执行 node "$shared/UTA-Shared/tests/s1.mjs" android。Windows 执行 node "$shared/UTA-Shared/tests/s1.mjs" ./tests/windowsSyncAdapter.mjs，最后的路径指向 Windows 工作区内由接手人实现的薄适配层。两者都在客户端根目录运行。

适配层只映射真实实现的函数签名与结果。禁止复制预期结果充当实现。Node ESM 导出如下：

- REVISION 是本地修订标记键。nextSyncDelay(config,last,now,dirtyAt) 以毫秒计算延迟，暂停返回 null。
- synchronize(options) 返回 Promise。options 提供 config、automatic、storage.getItem/setItem 和异步 list、download(name)、inspect(file)、create()、upload(backup)。列表是 name、size、modified 对象数组。inspect 返回 cloudCatalog=true 和 manifest.songs，create 返回 songs、state、extras。upload 返回新文件名。需要核对时返回 pending.key、diff.added 歌曲数组和 diff.similar 疑似重复 ID 数组。失败应拒绝 Promise。
- acceptSnapshot(config,key,storage) 确认指定待处理项，成功返回 true。readSyncState(config,storage).revision 返回已上传的本地修订号。
- 脚本只模拟传输与解析结果。基线脚本另验真实解析器。桌面端还需验证自动启动、窗口隐藏与恢复、退出、坏文件、取消预览、并发上传、旧版本读写和反向导出，记录未覆盖项。

## S2 行为检查

此处 merge=true 与 preview 的合并摘要检查针对保留的协议及内核兼容，不要求日常同步界面提供合并按钮；日常 UI 仅添加新歌、保留本机学习记录。

安卓执行 node "$shared/UTA-Shared/tests/s2.mjs" android。Windows 执行 node "$shared/UTA-Shared/tests/s2.mjs" ./tests/windowsMergeAdapter.mjs。路径指向 Windows 工作区自身的适配文件，调用生产逻辑，禁止用固定结果代替实现。

- 导出 WORD_KEY、PLAYLISTS_STORAGE_KEY 和 BACKUP_STORAGE_KEYS.progress 三个测试存储键。测试使用 getItem、setItem、removeItem 和 JSON 文本，实际桌面数据库可用适配层转换。
- 同步函数 captureMerge(songs,progress,storage,true) 记录本机编辑并返回 syncV2。createLearningBackup([],state) 返回核心 Blob。createCloudBackup(core,extras) 返回 v3 Blob。异步 inspectCloudBackup(blob) 必须读回 extras.syncV2 和 manifest。
- 异步 importCloudSongs(inspection,options) 接收 storage、loadSongs()、replaceSongs(songs)。preview=true 返回只读结果 added 及 merge.learned。merge=true 合并，默认只加新歌。详见 [S2 字段与预期](../tasks/S2.md)。
- 此检查通过后仍需提交 Windows 实际编码器产生的合成样例，验证安卓读取、旧客户端互读、截断拒绝和回滚，不能把同一实现的往返当作双端验收。

## S3

在客户端根目录运行 node UTA-Shared/tests/s3.mjs android，Windows 改传测试适配模块路径。适配器需导出 ownerId、remember、historyPlan、pruneHistory，参数结构与同步回调参见 s3.mjs。使用合成目录，清理回调只记录拟删除文件名。接入生产代码前另验传输层和异常恢复。
