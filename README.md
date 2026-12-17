# Skydive

面向 Windows 和 Android 的开源智能体执行加速项目。第一项实验将测量 DSH 在可复位搜索页面上花了多少时间、调用多少次模型，以及合并本地操作后是否仍能正确完成任务。

Windows DSH 搜索插件可在隔离的 Edge 中搜索本地示例。试用步骤见 `user/dsh-plugin/README.md`。2 倍加速仍是待验证目标。项目独立开发，与 OpenAI 和 DeepSeek 无隶属关系。

## 如何判断加速是否有效

按[测试与验收标准](docs/development/testing.md)比较同一模型和设备上的基线与候选。每份摘要展示整体执行速度、首次有效动作、成功率、每个成功任务成本和停止响应延迟。停止后继续派发旧动作会阻止通过停止验收。

## 开发导航

- [路线图与首个实验](docs/roadmap/roadmap.md)
- [架构与依赖边界](docs/architecture/overview.md)涵盖 Rust 核心、Kotlin 安卓适配、Flutter 界面、TypeScript DSH 插件和 Python 独立验收。
- [贡献与回退流程](docs/development/workflow.md)和[编码规范](docs/development/coding.md)
- [AI 开发入口](AGENTS.md)

[MIT 许可证](LICENSE)
