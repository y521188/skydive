# DSH 侧栏启动按钮

Windows 桌面插件。先在 [dsh-plugin](../dsh-plugin/README.md) 运行 npm ci 和 npm run build。将其 dist 目录复制到本目录的 engine/dist，保留 engine/package.json。将 Flutter Windows Release 目录内容复制到 runtime，编译下述 TypeScript 后运行 npm pack。用桌面版 dsh plugin --profile desktop add 加本地 tgz 路径安装，保留该归档。重启 DSH 生效。回退可在桌面插件管理器卸载 dsh-skydive-launcher，再退出悬浮窗。

运行 node --test launcher.test.js。重启桌面版后，检查账号行的双折线图标，找不到账号行时检查侧栏底部。连续点击两次应只出现一个 Skydive 输入条，收起后再次点击应恢复。

首次选窗时先进入一个空闲会话。右键单击图标，或按住 Shift 单击。若输入条已打开，请先从托盘退出。选择 1 可查看控件和读取指定编号，选择 2 允许当前模型在指定范围内规划，选择 3 仅用于合成窗口的区域识别。按提示选择窗口，核实程序后输入 OK，逐项授权，输入 SAVE 后打开面板。只读模式可输入「查看控件」或「读取 E1」，编号以实际授权为准。切换会话后需重新选择。

## 会话桥

在 user/dsh-plugin 安装开发依赖后，从本目录运行 node ../dsh-plugin/node_modules/typescript/bin/tsc，再运行 node --test。普通启动沿用空闲 DSH 会话已配置的 skydive_flow。计划模式只允许查看控件、识别区域、读取、等待和观察。目标模式可能调用已选模型并在已有权限内执行写操作。30 秒预算从派发开始，取消或回执不匹配不确认结果，不重发。回退时可撤销此提交，独立启动输入条仍可手动复制。

未配置工具时可通过本机向导临时授权。窗口和控件列表只在本机终端显示，请避开敏感信息。向导沿用临时补丁，在正常返回时清除该文件。异常退出后请检查系统临时目录下本次 skydive-panel- 开头的目录。只有已确认的面板请求能在当前会话内调用临时工具，仍受 DSH 工具可见性和写权限限制。关闭面板进程或切换会话即失效，收起面板仍保留授权。已派发的操作无法撤回。

打包前务必编译 TypeScript 并复制 Release 到 runtime。桌面会话切换后旧连接失效，为保护草稿，不自动转交给新会话，请从托盘退出输入条并在新会话重新启动。
