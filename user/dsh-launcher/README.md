# DSH 侧栏启动按钮

Windows 桌面插件。将 Flutter Windows Release 目录复制到打包目录的 runtime，连同本目录的 package.json、两个入口文件、cordis.patch.yml 一起用 npm pack 打包。用桌面版 dsh plugin --profile desktop add 加本地 tgz 路径安装，保留该归档。重启 DSH 生效。回退可在桌面插件管理器卸载 dsh-skydive-launcher，再退出悬浮窗。

运行 node --test launcher.test.js。重启桌面版后，检查账号行的双折线图标，找不到账号行时检查侧栏底部。连续点击两次应只出现一个 Skydive 输入条，收起后再次点击应恢复。按钮只请求打开固定程序，不传入会话内容或执行指令。
