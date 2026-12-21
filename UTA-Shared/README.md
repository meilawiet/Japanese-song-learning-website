# UTA-Shared

这里是同一个仓库内的跨端交接区。先看 [交接状态](handoff.json)，再看 [开发顺序](ROADMAP.md) 和 [协议基线](PROTOCOL.md)。两个客户端可以独立发版。

[S1 接入步骤及验收](tasks/S1.md) · [S2 合并协议及验收](tasks/S2.md) · [S3 可靠性与多设备](tasks/S3.md) · 安卓 2.2.0 已发布，三阶段 android: ready、windows: waiting，Windows 依次接入 S1、S2、S3。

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

以安卓 2.2.0（c9979b0fa2e13bc8e12b79eda385b548c6d11bb5）为准。实时模式前台最后编辑后 15 秒检查，空闲 600 秒检查；上传中修改排队补传。退出不弹同步确认、不阻塞，outbox 本地持久化。

日常双端 UI 统一「只添加新歌、保留本机歌曲和学习记录」，不要求手动合并按钮。无新编号且无异号疑似重复的快照下载解析后自动略过并推进游标；全部略过并上传后清零旧待核对标记。新歌或疑似重复仍暂停自动上传并核对；整份覆盖限历史备份单独确认。

S2 的异号同曲识别、syncV2(version=1) 读写及合并内核继续兼容，四组共享脚本保持使用，未来开放合并 UI 另行决策。S3 安卓已实现恢复点、上传回读及备份保留；Windows 接入、反向样例及真实双端联调仍待完成。

## Windows 端待调整与验收清单

Windows 端在 `Windows-exe` 分支按 S1 → S2 → S3 依次接手以下调整与测试，全部通过后再将对应项更新为双端验证：

1. **S1 调度与日常交互对齐**：接入前台 15 秒编辑防抖、600 秒空闲检查、上传中编辑排队补传、退出不阻塞并持久化 `outbox`；扫描到无新编号且无异号疑似重复的远端快照自动推进游标并略过；常规上传后清零旧待核对标记；移除或不再提供日常同步手动合并按钮（仅保留添加新歌与历史备份单独确认整份覆盖）。
2. **S2 身份与协议兼容**：按 [tasks/S2.md](tasks/S2.md) 接入原始音频摘要与纯歌词全文的异号同曲识别；保持 `v3 / catalog v2 / core v1` 与可选 `syncV2(version=1)` 读写校验及合并/撤销内核兼容，提供桌面适配层跑通 `tests/check.mjs`、`s1.mjs`、`s2.mjs`，并补充 Windows 生成的反向合成样例供安卓读取校验。
3. **S3 可靠性与多设备隔离**：按 [tasks/S3.md](tasks/S3.md) 实现随机安装来源串（`w` 前缀）、本机上传回读校验与强 ETag 回执、默认关闭的分层清理（`If-Match` 条件删除，绝不删音频/旧版/他端文件）、写前临时恢复点与启动回滚，并通过 `tests/s3.mjs`。
4. **真实云盘异常恢复与双端往返（仅用隔离测试目录）**：在独立合成测试 WebDAV 目录上补验桌面真实传输层断网重试、写入中断/进程退出恢复、低空间回滚、无强 ETag 服务降级、旧版快照兼容，以及「安卓 2.2.0 ↔ Windows」双向新增歌曲、异号同曲跳过与无新歌快照自动略过往返。
