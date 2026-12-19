# DSH 侧栏启动按钮

Windows 桌面插件。将 Flutter Windows Release 目录复制到打包目录的 runtime，连同本目录的 package.json、两个入口文件、cordis.patch.yml 一起用 npm pack 打包。用桌面版 dsh plugin --profile desktop add 加本地 tgz 路径安装，保留该归档。重启 DSH 生效。回退可在桌面插件管理器卸载 dsh-skydive-launcher，再退出悬浮窗。

运行 node --test launcher.test.js。重启桌面版后，检查账号行的双折线图标，找不到账号行时检查侧栏底部。连续点击两次应只出现一个 Skydive 输入条，收起后再次点击应恢复。按钮只请求打开固定程序，不传入会话内容或执行指令。

## 会话桥

在 user/dsh-plugin 安装开发依赖后，从本目录运行 node ../dsh-plugin/node_modules/typescript/bin/tsc，再运行 node --test。已有授权的空闲 DSH 会话必须提供 skydive_flow。计划模式只允许查看控件、识别区域、读取、等待和观察。目标模式可能调用已选模型并在已有权限内执行写操作。30 秒预算从派发开始，取消或回执不匹配不确认结果，不重发。回退时可撤销此提交，独立启动输入条仍可手动复制。

打包前务必编译 TypeScript 并复制 Release 到 runtime。桌面会话切换后旧连接失效，为保护草稿，不自动转交给新会话，请从托盘退出输入条并在新会话重新启动。
