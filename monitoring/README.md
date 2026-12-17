# 搜索链路计时

仅为单任务的 DSH 合成页诊断启用。在[配对命令](../benchmarks/README.md)中添加 `--timing`，用没有使用过的种子，每次仍消耗一次模型任务。结果另存到本地 `benchmarks/runs/timing`，不混入正式统计。

```powershell
python monitoring/report.py benchmarks/runs/timing/visible-101-batch.json
python -m unittest discover -s monitoring
node --test monitoring/trace.test.cjs
```

事件依次记录阶段、Python 从提交起的接收毫秒、Node 从插件注册起的毫秒、请求序号或 Rust 步号。两种单调时钟分别求差。报告按接收时间拆解第一个动作，用 null 标记缺失。启动段包括宿主加载，首块可能是元数据，首输出只标记文本或工具增量。模型等待包含网络与排队。HTTP 事件来自整个单任务进程，按请求号看重叠，不推断请求用途。Rust 首次回复包含 DOM 观察。工具到页面的时间包含任何尚未完成的浏览器准备。

计时事件只有固定名称和数字。原有合成页独立快照单独保存，不进入计时报告。关闭计时不加载 Node 采集器。撤销本功能时去掉参数，再撤销本次提交。
