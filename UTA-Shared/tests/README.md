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
