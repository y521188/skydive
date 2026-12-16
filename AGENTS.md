# Skydive 开发入口

先读[开发与授权流程](docs/development/workflow.md)、[架构边界](docs/architecture/overview.md)、[编码规范](docs/development/coding.md)和[验收标准](docs/development/testing.md)。按[路线图](docs/roadmap/roadmap.md)定位当前阶段。

**架构、开发规则、验收标准的任何修改都必须逐次先取得项目所有者明确确认。** 包括本文件、实际执行规则的配置、检查与评分代码。先在对话中提案，未确认不写入。任何 AI 均不得自行授权。

- 日常代码每完成一个可验证修改就测试并自动本地提交。只暂存本次相关文件，保留其他人的修改。
- 一个 PR 只包含一项能力，UI 单独审核。按类别建分支，先定义验收与回退。
- 每个 PR 按[独立审查流程](docs/development/workflow.md#独立审查)交给未参与实现的子代理或全新独立会话只读审核。按风险和成本选模型，允许与开发使用同一型号。无法独立审核时保持待审，禁止自批。
- 不提交私人数据。测试未运行或无法确认的结果必须如实说明。
- 本地文档检查命令为 `python tooling/checks/check_docs.py`。
