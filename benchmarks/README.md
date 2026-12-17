# Windows DSH 搜索往返诊断

这是隔离合成页上的探索实验，测量中间动作需要模型继续调用工具的开销。两侧都由 DSH 注册同一个测试工具，共用生产版 Rust 调度器、Edge 适配器、20 秒执行限时和相同提示词。step 每次动作后暂停，等待模型再次调用才继续，batch 连续执行至读回。DSH 的单次任务模式默认未装浏览器工具。这项诊断不能替代原生 DSH 验收基线，也不能直接与其他插件的公开跑分比较。

## 复跑

按 [Windows 插件说明](../user/dsh-plugin/README.md)完成构建，在仓库根目录运行。离线不发模型请求。

```powershell
python -m unittest discover -s benchmarks
node --test benchmarks/test_trial.cjs
node benchmarks/offline.cjs
```

真实测试使用 Windows DSH 桌面版 0.3.0-rc.1 随附的 headless 入口，需要本机账号已登录。以下四条 paired.py 命令各消耗一次真实任务额度。将 `$exe` 设为本机 DeepSeek Harness.exe 的完整路径，顺序运行。固定同一台设备、模型 deepseek-flash、默认推理设置、网络及权限。每次打开新会话和独立 Edge。单次进程上限 75 秒，驱动不重试。更换环境时单独保存旧的 runs/paired 目录，不能混合不同环境的数据。同名结果禁止覆盖。

```powershell
python benchmarks/paired.py --live $exe visible step 1
python benchmarks/paired.py --live $exe visible batch 1
python benchmarks/paired.py --live $exe delayed batch 2
python benchmarks/paired.py --live $exe delayed step 2
python benchmarks/summarize.py
```

每次任务在本地曲库搜索王菲。Python 从写入标准输入开始计时，读取应用快照，核验恰好一次提交、关键词及两首歌的顺序。首动作取收到展开或正确输入证据的时刻，包含采集和传输开销。验证结束后另记模型答复时间，要求答复包含两首曲名且顺序正确。缺失结果、错误、超时和崩溃计失败。原始快照与临时补丁仅保存在忽略目录。详见[五项验收口径](../docs/development/testing.md)。

## 探索样本 · 2026-12-17

单台 Windows 11 x64，Edge 159.0.4402.55，Python 3.12.5，DSH 及模型如上，插件源自 62a0c2e（合入 #5 时仅首页说明变化）。样本在诊断脚本补强暂停取消、错误脱敏和落盘保护前采集，修复后仅做离线回归。两个场景各一对，均无排除。每格按分步 → 连续排列。按场景每侧至少 30 次的正式样本要求尚未满足。

| 指标 | 直接输入 · 种子 1 | 先展开 · 种子 2 |
| --- | --- | --- |
| 整体执行速度 | 9187 → 9094 ms，1.01 倍，1/1 对 | 12890 → 8625 ms，1.49 倍，1/1 对 |
| 首次有效动作 | 8234 → 9000 ms，慢 766 ms，各 1 次 | 10484 → 8203 ms，快 2281 ms，各 1 次 |
| 任务成功率 | 1/1 → 1/1，差 0 个百分点 | 1/1 → 1/1，差 0 个百分点 |
| 每个成功任务成本 | 两侧不可计算，账号计费未知 | 同左 |
| 停止响应延迟 | 两侧不可计算，未跑语音或按钮专项 | 同左 |

直接输入时工具调用从 3 次减至 1 次，最终答复从 10328 ms 变为 12485 ms。先展开时从 4 次减至 1 次，最终答复从 14109 ms 变为 9578 ms。每次都只提交一次。首动作之前的等待占用较多时间，单对数据无法区分启动、网络和推理波动。两组都没有达到 2 倍目标。
