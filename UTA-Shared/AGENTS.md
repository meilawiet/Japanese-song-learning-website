# 双端 Codex 接手流程

1. 读取本仓库对应客户端的 AGENTS.md 和本目录 README、handoff.json、PROTOCOL、ROADMAP、DECISIONS、compatibility。记录共享分支 HEAD 和当前客户端 HEAD。核对工作区改动，保留对方代码。共享分支只放协作资料。
2. 每个任务独立记录 android 和 windows 状态。安卓按路线图从 planned 开始。交接时将实现依据写在 UTA-Shared/tasks/任务编号.md，包括安卓提交或可独立复现的协议、字段类型、缺省与删除语义、失败恢复、版本协商、Windows 入口、合成输入及预期、已跑命令和未验项。更新 handoff.json 的 spec、evidence、dependsOn，完成验证后置 android=ready。
3. Windows 端先验证基线。按依赖顺序执行 android=ready 且 windows 未完成的项目，逐条打开 spec，和当前 Windows 代码对照。只在 Windows-exe 改客户端。对照安卓样例做读写、重复、冲突和失败测试。记录 Windows 导出的反向样例和测试结果。未确定字段不能猜测，记录具体阻塞，继续其他独立任务。
4. 双方都通过双向导入和旧版回归后标记 verified。客户端版本号与协议版本分开记录。单端通过不能写为双端通过。
5. 远程写入依各端用户当次授权执行。提交共享资料前重新检查分支，避免覆盖并行编辑，无授权时给出本地变更及待发布清单。使用仓库 Issues 记录问题和进度，协议和验收依据以本目录版本化文件为准。不要强推，不把此分支合并到客户端或 main。
