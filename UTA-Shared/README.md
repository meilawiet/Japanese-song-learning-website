# UTA-Shared

这里是同一个仓库内的跨端交接区。先看 [交接状态](handoff.json)，再看 [开发顺序](ROADMAP.md) 和 [协议基线](PROTOCOL.md)。两个客户端可以独立发版。

[S1 接入步骤及验收](tasks/S1.md) · [S2 合并协议及验收](tasks/S2.md) · [S3 可靠性与多设备](tasks/S3.md) · 安卓开发版已通过本地测试，Windows 依次接入 S1、S2、S3。

## 给 Windows 端 Codex

在 Windows-exe 工作区打开本页，按 [交接规则](AGENTS.md) 处理所有已就绪的任务。直接读取共享分支最新提交，不需要用户转发文件。客户端可运行以下只读检索命令，fetch 只更新本地远程引用。

```sh
git fetch origin refs/heads/codex/uta-shared:refs/remotes/origin/codex/uta-shared
git show origin/codex/uta-shared:UTA-Shared/handoff.json
git show origin/codex/uta-shared:UTA-Shared/AGENTS.md
```

第一次对接可先用 [验证说明](tests/README.md) 测当前协议。没有 ready 项时，报告待交接项，不把路线图当成已确定的接口。

## 给安卓端 Codex

在 android-dev 按阶段实施，随开发更新 [交接单](handoff.json)、字段说明、决策、测试与证据。安卓验收完成后一次性交接，用户确认上传后再更新共享分支。Windows 端只需一条入口链接。

[兼容记录](compatibility.json) · [技术决策](DECISIONS.md) · [更新记录](CHANGELOG.md)

公开区只使用合成数据。不要提交真实快照、歌词、音频、密钥、云盘地址、设备标识或含私人信息的截图。
