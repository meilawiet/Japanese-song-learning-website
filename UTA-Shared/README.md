# UTA-Shared 云同步交接

**Windows 端从这里开始 → [Windows Codex 接入与验收](WINDOWS_HANDOFF.md)**

安卓公开版 2.2.1 使用 v3。安卓本地开发版已验证 S4，在支持设备上默认写 v4。Windows 已有部分 S1–S3 实现，尚需补齐双格式发现与读写、历史预览和清理规则。双向验收仍待完成。等待适配期间，如需旧客户端读取，可在安卓关闭精简并重新上传兼容备份。

这里是同一个仓库内的跨端交接区。先看 [交接状态](handoff.json)，再看 [开发顺序](ROADMAP.md) 和 [协议基线](PROTOCOL.md)。两个客户端可以独立发版。

[S1 接入步骤及验收](tasks/S1.md) · [S2 身份与协议](tasks/S2.md) · [S3 可靠性与多设备](tasks/S3.md) · [S4 精简备份](tasks/S4.md)

[固定双格式合成样例](fixtures/android-pair.json) 可用 [离线脚本](tests/README.md) 校验。无需账号或真实云盘。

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

## 当前行为基准

S1 沿用安卓 2.2.0（c9979b0fa2e13bc8e12b79eda385b548c6d11bb5）的调度。实时模式前台最后编辑后 15 秒检查，空闲 600 秒检查；上传中修改排队补传。退出不弹同步确认、不阻塞，outbox 本地持久化。

日常双端 UI 统一「只添加新歌、保留本机歌曲和学习记录」，不提供手动合并按钮。无新编号且无异号疑似重复的快照下载解析后自动略过并推进游标；全部略过并上传后清零旧待核对标记。新歌或疑似重复仍暂停自动上传并核对；整份覆盖限历史备份单独确认。

S2 的异号同曲识别、syncV2(version=1) 读写及合并内核继续兼容，未来开放合并 UI 另行决策。S3 安卓已实现恢复点、上传回读及备份保留；Windows 剩余适配、反向样例及真实双端联调仍待完成。
