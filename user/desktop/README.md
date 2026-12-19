# Skydive Windows 输入条

验收范围为首次两步检查、再次打开跳过引导、全局快捷键唤起、拖动、收起和手动复制。输入不自动派发给 DSH。语音通过 Windows 听写，可能使用微软在线服务。可跳过，不更改系统设置。退出通过右键菜单或 Alt+F4。回退时退出并移除解压目录或撤销此 UI 提交。

## 运行
在纯英文路径运行 flutter pub get 和 flutter build windows --release --no-tree-shake-icons。请保留整个 Release 目录。Ctrl + Alt + F8 唤起，Esc 或 × 收起，按住空输入框或输入条边沿拖动；有文字时可拖选文字。托盘单击唤起，右键打开设置。按回车只预览，点击复制才写入系统剪贴板。点击麦克风聚焦输入框后自行按 Win + H。检查短语可手动输入，故须自行确认听写来源。系统听写面板由 Windows 管理，请自行停止。引导完成标志保存在 HKCU\Software\Skydive\Desktop 的 SetupV1；可从设置重新检查。

## 验证
flutter analyze 和 flutter test 验证逻辑。手动在两分钟内检查快捷键回显、听写“你好”、跳过、收起和再次唤起；退出即停止检查。快捷键冲突时从托盘进入。应用不会检查 DSH 服务或自动操作目标程序。

在 Visual Studio 开发终端用 cl /std:c++17 /EHsc test/pipe.cpp advapi32.lib 编译并运行 pipe.exe，验证单实例本机管道的连接进程、消息拆分和断开。独立启动没有命名管道。

已连接时，回车后核对会话与模式，点击提交才执行。运行期间 Esc 请求停止，若结果未知先核对目标，勿自动重试。目标模式可消耗模型额度及执行授权操作。只读模式示例为读取 state。退出并恢复旧包可回退。
