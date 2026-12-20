# Freefall Windows 运行端

使用 [Freefall 0.3.0](https://github.com/walidboulanouar/freefall/tree/67d375713405aab12cea4bc5eadab121d822af71) 的 Python 源码与 [DSH Freefall Voice](https://github.com/Carlsir/dsh-freefall-voice/tree/c2d3e5aadf4b7bdac0340a55466b4c8d451a527f) 的麦克风采集代码。均按 MIT 许可保留原声明。构建时只导入固定源码，不启用上游 MCP 服务或网络控制接口。Python 依赖沿用各包许可。

在本目录用 Windows x64 Python 3.12 构建。源码包为上述提交对应的 GitHub main 分支快照，分别命名为 freefall.zip、dsh-freefall-voice.zip。build.py 核对完整归档哈希，输出需为新目录。开发机已缓存这两个归档。

```powershell
python build.py ../../../../skydive-references dist
python -m pip install --only-binary=:all: --no-compile --target dist/lib -r requirements.txt
python -I -S -B offline_test.py
```

离线用例注入模拟音频、画面和模型，验证了模块兼容性及停止清理。实机控制依照[可选模式决定](../../../docs/decisions/0018-freefall.md)。只对完整转写下发任务，执行中仅接受停止。任务只保存在内存中。未接入模型工具调用或自动启动，需确认的风险动作直接拒绝。关闭后回到原有面板。
