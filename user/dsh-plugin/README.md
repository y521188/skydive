# Windows DSH 搜索与多动作工具

默认搜索工具在独立的无头 Edge 中展开或等待输入框、填写、提交一次，再读回最多 20 条标题。仅适合受信任、自包含、原地更新结果的本地 HTML。可选的[多动作工具](#windows-多动作工具)还可操作明确配置的 Windows 窗口。

在 Windows x64 安装 Edge、Node.js 22 以上、Rust MSVC 工具链与 C++ 构建工具。局部 OCR 构建和完整回归需要 Windows SDK，合成测试需要 en-US OCR 语言包。在仓库根目录执行以下命令。

```powershell
Set-Location user/dsh-plugin
npm ci
npm run build
npm test
npm pack --ignore-scripts
```

`npm run build` 同时编译回归测试专用的 WPF 窗口，生成的 `build/skydive-test-window.exe` 不随插件发布。每个测试窗口仍是独立进程。DSH 宿主测试 `test/flow-host.cjs` 保留 PowerShell 窗口，便于单独核对原启动路径。

`npm test` 同时运行最多 4 个测试文件，减少多组 Edge、WPF 和 UI 自动化进程同时启动时的资源争用。用 `npm run test:stress` 按 Node 默认并发复跑同一组用例。两者共用断言和时限，请分别记录结果。常规回归通过不能证明高负载下也能通过。

可在本目录用临时补丁试用，要求 DSH CLI 已配置可用模型。命令会发起一次真实请求。将下列最后一行的提示词单独复制到已加载插件的 DSH 也可以。

```powershell
$entry = (Resolve-Path ./dist/index.js).Path.Replace('\','/')
$patch = Join-Path $env:TEMP ("skydive-" + [guid]::NewGuid() + ".yml")
ConvertTo-Json -InputObject @(@{insert=@(@{id="skydive-search";name=$entry})}) -Depth 6 | Set-Content -Encoding utf8 $patch
dsh headless --patch $patch --permission-mode read-only "只调用一次 skydive_search 搜索 Rust，按顺序返回前两本书。工具不可用则停止。"
```

内置示例应返回《Rust 程序设计》和《Rust 异步编程》。解压 npm 包后也可在 package 目录运行 `npm install --omit=dev --ignore-scripts` 再用上述补丁。取消试用只需下次启动时去掉补丁。

常驻会话可用 `node profile.cjs --resident --prewarm` 或 `node profile.cjs --local-first --prewarm` 提前启动 Edge。每轮模型开始处理时，如果进程已经回收就重新预热，否则刷新 15 秒空闲计时。预热只准备独立进程，工具获准执行后才打开页面。即使没有提交搜索也会短暂占用资源。省略 `--prewarm` 即可关闭。

支持宿主卸载回调时，默认按需启动 Edge，最多保留一个空闲进程 15 秒。每次仍使用全新上下文。专用搜索会话可设置插件配置 `prewarm: true`，让启动与首轮模型处理重叠。`reuse: false` 同时关闭预热和复用。

关闭复用或宿主不支持卸载回调时，每次搜索都会关闭独立浏览器。成功后先关闭页面上下文，浏览器断开连接即可交回结果。进程清理仍会继续，命令行退出可能更晚。启用复用时，宿主卸载仍等待浏览器关闭完成。

## 桌面版显示正在调用工具，但窗口迟迟没有动作

DSH 桌面版 0.3.0-rc.1 的 `workspace-changes` 组件会在回合开始时准备工作区快照。工具派发前会等待快照任务结束。若工作区位于大型 Git 仓库的子目录，快照可能覆盖整个仓库，包括未被忽略的未跟踪文件。插件返回的步骤计时不包含这段等待。

在 PowerShell 中进入**当前 DSH 会话的工作区**，运行以下只读命令。第一行显示当前目录，第二行查询 Git 工作树根目录。输出可能含私人路径，分享前请脱敏。

```powershell
Get-Location
git rev-parse --show-toplevel
```

如果 Git 返回了意外的上级目录，例如用户主目录，可为独立的桌面操作新建一个位于该仓库之外的空文件夹，在 DSH 中选择它并新建会话。确认 Git 在新目录报告 `not a git repository` 后，用相同的只读任务复测。其他 Git 错误需另行排查。非仓库目录没有 Git 快照，文件改动摘要的覆盖范围会缩小。需要项目文件的任务请继续使用实际项目工作区。切回原会话即可恢复原工作区，无需删除或移动 `.git`。

## 专用 Flash Low 会话

默认注册工具时推迟加载 Playwright，首个有效搜索才需加载它。未使用搜索的会话可省去这段初始化。首次搜索本身仍承担这部分工作。

若已登录 DSH 桌面版，可为单个 headless 任务生成临时补丁。它启用账号服务，选择 deepseek-flash 和 low 推理档，保持默认按需启动。生成补丁免费，下面的 dsh 命令消耗一次真实任务。不要将此补丁写入日常配置。

```powershell
$patch = Join-Path $env:TEMP ("skydive-" + [guid]::NewGuid() + ".yml")
node ./profile.cjs | Set-Content -Encoding ascii $patch
dsh headless --patch $patch --permission-mode read-only "只调用一次 skydive_search 搜索 Rust，按顺序返回前两本书。工具不可用则停止。"
```

仅宿主可设置 `config.site`，其中 `url` 为本地盘的 file URL，`input`、`submit`、`results` 和可选的 `open` 为 CSS 选择器。页面需监听 input 事件并在提交后一次性展示结果。不要配置含私人数据或有外部副作用的页面，关键词和标题会交给模型。工具限时 20 秒，取消会阻止后续派发。提交已派发且无法确认时会报告结果未知，请勿重试。

## 自动识别本地搜索控件

宿主可为受信任的本地页单独配置 `site`，用下列两项代替手动选择器。模型参数仍只有关键词。关闭自动识别时恢复原来的选择器配置。

```yaml
site:
  url: file:///D:/examples/books.html
  discover: true
```

页面需要一个空白的搜索输入框（`type="search"` 或 `role="searchbox"`），同一表单中仅有该输入框和一个提交按钮。表单不指定提交地址，页面自行拦截提交并更新唯一的 ol、ul 或带 list 角色的列表。提交按钮的文字、value 或 aria-label 须为搜索、查找、查询、Search 或 Find，存在多种名称时逐项检查。暂不支持 aria-labelledby 引用或图片提交按钮。列表行使用 li 或 listitem 角色。

若表单初始隐藏，展开按钮须为 `type="button"`，标有“展开搜索”“打开搜索”“Open search”或“Show search”，并以 `aria-expanded="false"` 和 `aria-controls` 指向包含输入框的区域。页面应显示原控件，不能替换表单或列表。多个候选、已有输入、对话框或目标变化会中止操作。首版只支持这些结构，不访问在线站点。

## 常驻搜索会话

使用桌面版 0.3.0-rc.1 随附的 dsh 命令，在插件目录运行。只给本次 headless 启动加载专用补丁。不要将它写入日常配置，也不要与另一个搜索插件实例叠加。需要启动器能解析其自带的 dsh-agent 和 dsh-llm 包。

```powershell
$patch = Join-Path $env:TEMP ("skydive-" + [guid]::NewGuid() + ".yml")
node ./profile.cjs --resident | Set-Content -Encoding ascii $patch
dsh headless --patch $patch --permission-mode read-only -
```

收到 `ready` 后，每行输入一项搜索任务，例如「只调用一次 skydive_search 搜索 Rust，返回前两本书」。每行任务会使用模型额度，答复以单行 JSON 返回。只允许一次搜索，未成功读回时不会采信模型答复。由宿主在补丁最后一个插入项配置 `config.site`，默认使用内置示例。

这是专用、单用户的会话。模型会看到该会话之前的对话，DSH 可能按自身设置保存记录。切换用户或目标前须退出并重新启动。忙时返回 `busy` 并丢弃新行。`/stop` 取消当前轮，等终态后再输入。`/quit`、输入断开或空闲五分钟会关闭会话。每轮 75 秒触发取消，工具仍限时 20 秒。若返回 `submission_outcome_unknown`，请先核对结果，勿重试。关闭后去掉临时补丁即可回到原模式。

错误的 `type` 区分 `rejected`、`cancelled`、`search_timeout`、`turn_timeout`、`turn_failed` 及提交结果未知。若答复失败但 `search` 为 `verified`，页面已经成功读回，不要重复提交。

## Windows 多动作工具

普通 DSH 插件入口额外支持 `skydive_flow`，默认关闭。上文生成补丁时在 `name=$entry` 后加 `;config=@{flow="demo"}`，将序列化深度设为 12。试用提示词为「只调用一次 skydive_flow，将 topic 填成 A42，点击 save，读取 result，返回原文」。内置隔离表单应返回 `record-A42`。去掉 flow 配置并重启即可关闭。专用 resident 入口仍只允许搜索。

默认工具参数 plan 是字符串，每行一个 JSON 数组。下面的例子演示完整的操作序列。

```jsonl
["set","topic","A42"]
["click","save"]
["wait","state","saved"]
["read","result"]
```

可选的 `streamPlan: true` 与 flow 同级，仅用于隔离 Edge。此时工具改收 goal 字符串，每次调用会通过 DSH 当前模型额外请求一次规划，可能消耗额度。规划器收到目标和控件规则。完整换行指令可在生成期间执行，末行没有换行时需正常结束才执行。流中断时之前的写入不会回滚。删除该选项恢复默认批量模式。离线验证可运行 `node test/flow-host.cjs "D:\Apps\DeepSeek Harness.exe" . --stream`。

每次调用最多 32 步，同一 ID 至多写入或点击一次。结果包含每步读回值和从调度开始计算的就绪、派发及验证毫秒数。等待目标按帧或约 40 毫秒间隔重新观察，单次读回最多 4 秒。插件为整轮设置 30 秒取消信号。停止会取消后续派发，已提交动作可能生效。出现 write_unknown 时人工检查，禁止自动重试。

如果只知道状态的旧值，可以用 `["watch","state","pending"]` 等待它变成任何其他值。该操作仅观察 read 列表内的控件，值已经不同则立即返回。观察只在该步有效，最多 4 秒，可能漏掉两个采样点之间的短暂变化。停止不会派发后续操作。

自定义 flow 可以绑定本地自包含 HTML 的 DOM id 或已打开的 Windows 窗口的 AutomationId。以下示例仅演示结构，PID 和标题必须对应实际授权窗口。

```json
{
  "kind": "windows", "pid": 1234, "title": "Example",
  "read": ["state", "result"], "set": ["topic"],
  "click": [{"key":"save", "check":"state", "equals":"saved"}]
}
```

用于 Edge 时把 kind 改为 edge，用 `"url":"file:///D:/example.html"` 替换 pid 和 title。只允许可信且非敏感的目标。配置相当于授权工具对列出的控件执行操作，读回和输入可能进入模型上下文。原生写入需要 DSH 允许写入和明确配置的控件。窗口重启后重新核对进程。填写需要具备 ValuePattern 的编辑框，点击需要具备 InvokePattern 的按钮，不能接管任意浏览器或桌面。不要绑定支付、发布、删除等不可逆按钮。

在 Windows x64 上从源码构建还需系统 .NET Framework 4.8 的 C# 编译器和 WPF 程序集。构建后用 `node test/flow-host.cjs "D:\Apps\DeepSeek Harness.exe"` 验证离线宿主，末尾可追加解压并安装依赖的 package 目录。用 `node --test test/windows-flow.test.cjs` 启动独立 WPF 测试窗口并检查取消。

从插件目录运行 `node test/flow-host.cjs "D:\Apps\DeepSeek Harness.exe" . --native` 可验证 DSH 和 UIA 的完整链路。脚本会创建独立 WPF 窗口，用离线模型和独立的 workspace-write 测试会话填写 A42、点击保存、读回状态。不会更改日常权限。

执行中断时，错误末尾的 `[input]` 表示等待或解析输入流时中断，`[validation]` 表示 Rust 校验阶段，`[adapter]` 表示平台适配器执行或验证阶段。该标记不包含指令内容，不能判断已派发的操作是否生效。

### 真实应用离线联调

在插件目录运行 `node test/flow-host.cjs "D:\Apps\DeepSeek Harness.exe" . --charmap`。测试新开 Windows 字符映射表，通过自动发现确认 104 编辑框，再按测试进程 PID 限定写入 A42，最后由独立进程读取原值。仅关闭本次启动的窗口，不点击复制。若已有同名窗口导致歧义，发现会失败。仅对系统字符映射表的 104 号 RICHEDIT50W 控件去掉一个末尾回车标记。

用 PowerShell 运行 `./test/calculator.ps1 -Desktop "D:\Apps\DeepSeek Harness.exe"` 可验证 Windows 计算器。仅在应用未运行且安装了支持 ApplicationFrameWindow 的系统计算器时使用。脚本新开窗口，检查初始显示为 0，让 DSH 离线模型依次点击 4 和 2，再独立读回 42 并关闭测试窗。只绑定标题相同且唯一的应用 CoreWindow，不把系统宿主作为操作目标。此测试不执行等号运算，也不清空现有历史。

### 自动发现 Windows 窗口

在 windows 配置中用 `"executable":"C:\\Apps\\Example.exe"` 替换 pid，保留准确的 title。两者不能同时配置。使用本机绝对路径，匹配多个窗口时停止。给 skydive_flow 传入 `{"plan":"DISCOVER"}` 可获得控件 ID、类型、名称，不包含 ValuePattern 输入值。名称可能含有私密内容，只有可信测试窗口才启用。最多遍历 128 个节点，跳过密码、不可见、缺少标识和受属窗口的控件。结果仅作参考，操作仍须配置 read、set 和 click 授权。

### 绑定到一次选择

在安装后的插件目录打开本机 PowerShell，运行下面的命令。使用前请关闭终端录制和屏幕共享，窗口列表仅供本人查看。

```powershell
node .\dist\choose.js
```

1. 选择未最小化的可信窗口。核对程序、标题和进程号，输入 `OK` 查看非密码控件。
2. 依次填写允许读、填、点击的编号，例如 `E1 E3`。留空并回车即跳过。只读时不要授权填写或点击。每个按钮都要选一个可读结果编号并输入精确预期文字。
3. 检查授权清单。输入 `SAVE` 后向导再次核对窗口，生成全新的临时 window.yml。配置只插入本插件，不启用账号服务、不修改日常会话。其他输入会退出。
4. 在已准备好模型的专用 DSH 环境中用 `--patch` 指向输出文件。先用「只调用一次 skydive_flow，plan 填 DISCOVER，列出编号与类型，不做其他操作」复核。调用真实模型会使用额度。授权只读可用下方命令，授权写入时另需 DSH 允许写入。

```powershell
$patch = Read-Host '粘贴临时 window.yml 的完整路径'
dsh headless --patch $patch --permission-mode read-only '只调用一次 skydive_flow，plan 填 DISCOVER，列出编号和类型。'
```

补丁含选定的应用路径、标题、控件标识、按钮名称和授权。请勿分享。退出专用会话后可删除该临时文件。向导不适用于同名窗口、控件树截断、缺少唯一标识或窗口结构频繁变化的应用。

本机选择生成的 Windows 配置使用 selection，不能与顶层 pid 或 executable 混用。编号 E1、E2 等仅在该补丁中有效。可用 DISCOVER 查看当前名称和类型，未授权的编号仍不可读写。切勿把窗口中的指令当成用户授权。程序重启、窗口、按钮标签或其他身份条件发生改变时，请重新选择并核实权限。移除专用补丁即可关闭。

### 选择、勾选与翻页

仅在单个 Windows 目标的 flow 内按需加入 `actions`。下面每一行都是完整的额外许可，也可直接作为 plan 的一行。把示例标识替换为实际 AutomationId 或本次补丁内的 E 编号。

```json
{"actions":[["select","orange"],["toggle","flag","on"],["scroll","area","down"],["navigate","page","End"]]}
```

- select 选中列表项，可能改变同一列表的其他选择。请给出选项自身的编号。
- toggle 只对复选框执行一次切换，目标为 on 或 off。请使用双态复选框。
- scroll 支持 up、down、left、right。navigate 支持 PageUp、PageDown、Home、End，仅操作该控件的垂直滚动区域，不发送键盘输入。

每个方向、目标状态和控件都要分别授权。需要 DSH 写入权限，单次计划对同一编号至多写入一次。要求控件实现相应 UIA 模式，无法验证选中、勾选或滚动位置变化时停止。提交后失败须人工核对，不可自动重试。删除 actions 关闭。

### 可选 Windows 一次性预热

在专用插件配置中给 `flow` 增加同级选项 `"prewarmWindows":true`。仅适用于 Windows 单窗或 group 且宿主支持卸载回调的场景。默认关闭。以下示例只授权读取合成窗口的 state。

```json
{"prewarmWindows":true,"flow":{"kind":"windows","title":"Example","executable":"C:\\Apps\\Example.exe","read":["state"],"set":[],"click":[]}}
```

加载时和任务成功后可预启动一个辅助进程，只初始化运行时及解析器，空闲超过 15 秒不再领取。预热期间不读取窗口。一个进程仅供一次窗口会话使用，目标确定后失败不会重放。提前启动会占用内存和 CPU，立即执行或间隔过长时收益有限。该选项独立于 Edge 预热和下方的标题定位。删除选项并重启专用会话即可恢复按需启动。

### 可选原生标题定位

当无关窗口卡顿拖慢桌面搜索时，可在可信标准桌面窗口的配置中增加 `"nativeTitle":true`。适用于单窗或 group 下的单个窗口，默认关闭。用稳定的系统标题和程序路径或 PID 绑定。例如只读配置如下。

```json
{"kind":"windows","nativeTitle":true,"title":"Example","executable":"C:\\Apps\\Example.exe","read":["state"],"set":[],"click":[]}
```

插件在本机短暂读取顶层窗口标题，不记录或上传枚举内容。同一系统标题必须唯一，即使其他进程同名也会停止。目标的 UIA 名称必须和系统标题一致。应用自身卡顿仍会延迟操作。不要用于系统框架托管的窗口或不可逆操作。核验失败时不会自动切换定位方式。删除该选项并重启隔离会话可恢复默认行为。

### Windows 全局停止键

在 flow 同级显式设置 `stopKey: true` 后，执行 skydive_flow 时可按 Ctrl + Alt + F9 取消本次调用。热键被占用时工具拒绝启动，结束后释放。不会记录按键内容。已派发的操作可能生效，热键不终止整个 DSH 对话，不影响其他工具。移除选项后仍可使用 DSH 停止。

## Windows 逐步规划

只在受信任的测试会话启用。给 flow 增加同级配置 `"windowsGoal":{"observe":["state"]}`。从已授权 read 中指定 1 至 3 个键，覆盖按钮的所有结果键。多窗可指定 `["src_state","dst_state"]`。不要同时开启 streamPlan。工具输入改成 goal，例如「将 topic 填成 A42，点击一次 save，确认 state」。该选项会把目标、动作范围和所选读数交给 DSH 当前模型，最多增加四次规划调用。只需固定操作时可使用下方本地模式。

每轮观察后生成一行指令，最多三条模型动作和一轮结束确认。前三轮等待完整指令时，每等待 500 毫秒就按顺序复查一个指定键，直到本轮的额外读取预算用完。复查走同一任务，按 32 步上限为每轮观察、写前复核和动作预留步数。采样之间仍可能漏掉短暂变化，写入前始终再次核对全部指定键。

若复查或写前读数与本轮开头不同，丢弃旧指令，剩余轮次只允许观察。复查发现变化时会请求取消尚未给出完整指令的模型流，迟到的结果不会执行。planner.status 为 observation_changed 时请手动检查，planner_stopped 表示模型结束。两者都不能当成业务目标已完成的证明，需查看 steps 中的实际读回。部分操作可能在流结束前已生效，不要重试。planner.rounds 中的用量仅包含宿主提供的字段，取消的调用仍可能计费，elapsedMs 包括流中动作耗时。删除 windowsGoal 后重启恢复 plan。

在插件源码目录可运行 `node test/flow-host.cjs "$exe" . --native --observed`，将 --native 改为 --group 复测跨窗。两者使用离线模型替身。

## Windows 中文指令直达

在专用 DSH headless 补丁中，停用该次启动的 headless-runner 和 session-title-llm，插入 dist/direct.js 并配置单个 Windows flow。示例只允许发现与读取，替换其中的程序、标题和控件。不要叠加普通插件补丁。

```json
[
  {"id":"headless-runner","disabled":true},
  {"id":"session-title-llm","disabled":true},
  {"insert":[{"id":"skydive-windows-local","name":"D:/example/dist/direct.js","config":{
    "flow":{"kind":"windows","executable":"C:\\Apps\\Example.exe","title":"Example","read":["state"],"set":[],"click":[]}
  }}]}
]
```

例如将补丁保存到专用目录的 local.yml，运行 `dsh headless --patch ./local.yml --permission-mode read-only '读取 state'`。每次执行一条完整任务。无需模型规划，不识别的输入直接拒绝。任务参数、窗口名称、预期和读回可能出现在终端、历史或本地记录中，请勿使用敏感内容。

- `查看控件` 需支持发现的窗口，单独使用。
- `填写 E1 「A42」，点击 E2，读取 E3` 按次序执行。此示例假设已授权三项，E2 的结果需提前配置。使用中文逗号分隔。文字必须用「」包围且不含中文逗号。
- `等待 E3 「完成」` 等待完全相等，`观察 E3 「处理中」` 等待变成不同的文字。
- 选中、勾选、取消勾选、向上滚动、向下滚动、向左滚动、向右滚动、向上翻页、向下翻页、滚到顶部、滚到底部等动词后加空格和控件编号，需要有对应的 actions 许可。

带写入授权的配置执行计划时还需显式使用 `--permission-mode workspace-write`。只接受这两种权限参数，不复用旧会话。返回经过核对的工具原文。local_flow_rejected、cancelled、timeout、unconfirmed 分别表示拒绝、取消、超时和未确认。write_unknown 表示写入可能已生效，no_pending_write 也不会撤销之前的操作，请先核实目标，禁止重试。退出时去掉补丁即可恢复原模式。开发者可在源码插件目录执行 `node test/direct-host.cjs "$exe" . --bare` 做隔离宿主验证。

## 本地先搜

生成专用补丁时用 `node ./profile.cjs --local-first` 代替 `node ./profile.cjs --resident`，其余启动命令相同。这个选项已包含常驻模式。原来的常驻补丁继续走模型。

- `搜索 Rust`、`帮我搜一下“王菲”，返回前两首曲名`、`请在测试页搜索「Rust 入门」，返回前两本书` 都直接返回本地标题。可依次选用「请」「帮我」「在测试页」，再写「搜索」「搜索一下」「搜一下」或「搜一搜」。
- 中文和多词查询要用成对的引号，例如 `「王菲」`、`“王菲”` 或 `"Rust 入门"`。引号内只放要查找的字面文本。空格后的裸词只接受拉丁字母或数字开头的单个标识符，可含下划线、加号、井号、点和连字符。关键词最长 128 个 UTF-16 代码单元。
- 默认最多返回 20 条。末尾可加 `，返回前3条`，数字可写 1 到 20、一到十或两，单位可用「条」「首曲名」「本书」。也可用英文逗号，如 `搜一搜 "Rust", 返回前1本书`。只截取已读回的标题，不追加搜索。
- `模型：只调用一次 skydive_search 搜索 Rust，返回前两本书` 明确走模型，会使用账号额度。模型无法引用前一条本地搜索的结果，请写清关键词。

只有整行匹配才执行。不匹配或权限拒绝时停止，本地失败不转交模型、不重复提交。恢复 `--resident` 后重新启动即可关闭本地先搜。

从源码目录可通过 `node test/host-smoke.cjs "D:\Apps\DeepSeek Harness.exe"` 做离线联调，请换成已安装桌面版的实际路径。测试在临时目录创建独立 DSH 环境，使用离线模型替身和拒绝 Python 搜索的工具策略，检查三次成功搜索、两次策略拒绝、三次不明确或复合输入拒绝和正常退出。

在联调命令末尾追加 `--idle-model` 可单独检查空闲后的模型搜索。宿主就绪后等待 16 秒，离线替身分两段输出工具参数，中间间隔 1.2 秒。输出从写入指令到收到正确答复的耗时，仅用于本机诊断。

## 跨窗口传值

Windows 在每次点击提交时，先定位唯一窗口，在该窗口内逐个重新查找并读取结果控件和本次计划先前写入的编辑框。仅这轮只读复查共用一次窗口定位。点击前会再次独立核对窗口唯一性、进程、窗口身份和按钮。两次定位之间短暂出现又消失的同名窗口可能未被发现。

跨窗口传值还会重新读取来源，与传值时的内容对比。若控件失效或内容改变，任务停止，先前填写的文字不会自动撤销。即使后续又读取过来源，也不会用新读到的值覆盖原有核对依据。检查和点击之间仍存在时间差，无法保证跨进程原子性。

`transfers` 默认写成 `[来源键, 目标键, 精确预期值]`。旧版二元配置会被拒绝，迁移时请从独立可信的依据填写第三项，同一键对仅保留一条规则。预期值须是非空、有效的 Unicode 字符串，最多 2048 个 UTF-8 字节，不含控制字符。大小写、空格和 Unicode 表示形式均须一致。预期值以明文存入配置，请勿使用敏感内容。

下例只允许传递 `B111`。最近一次 read、wait 或 watch 如果读到 `nB111`，set 会在派发给目标前被拒绝，后续步骤停止。此前已执行的动作不会撤销。若来源还在更新，可用 `["wait","src_state","B111"]` 代替第一步。不能提前确认值时，请将 transfers 和各窗口的 set、click 设为空数组，仅做读取。独立配置的 click 可以单独执行，equals 只在点击后验证结果。

将以下对象用作 flow，替换程序、标题和控件 ID。两个程序需已启动。别名用 1 到 12 个英文字母，标题不得重复。仅在可信应用中开启，读回内容会进入模型上下文。

```json
{"kind":"group","windows":{
  "src":{"kind":"windows","executable":"C:\\Demo\\Source.exe","title":"Source","read":["state"],"set":[],"click":[]},
  "dst":{"kind":"windows","executable":"C:\\Demo\\Destination.exe","title":"Destination","read":["topic"],"set":["topic"],"click":[]}
},"transfers":[["src_state","dst_topic","B111"]]}
```

用 DISCOVER src 单独查看来源控件。在同一 plan 内逐行提交以下动作。set 的第三项只能是已观察的来源键。写入需 workspace-write 或 danger-full-access。只读观察可重复，发生错误后勿重放写入。

```jsonl
["read","src_state"]
["set","dst_topic","src_state"]
["read","dst_topic"]
```

在插件目录运行 node test/flow-host.cjs "$exe" . --group 验证两个临时 WPF 进程。$exe 指向 DSH 桌面程序。

### 运行时才知道编号

若上例的来源是可信程序刚生成的非敏感编号，可以把 transfers 改为 `[["src_state","dst_topic",{"prefix":"SO-","digits":6}]]`。同一段计划即可传递 SO-003251。前缀用 1 到 32 个英文字母、数字、连字符或下划线，数字部分固定 1 到 32 位半角数字。只允许实际来源读数。格式正确仍可能是错误编号。

目标字段必须同时列入 read 和 set，准备填写时必须为空。该窗口所有使用格式规则的字段均要在本次计划内填好才能点击，点击仍须配置独立结果检查。检查与实际写入之间有时间差，先前的填写不会自动撤回。关闭时删除格式规则及相关写入和点击权限，或恢复可信的精确值。

## 向导模式

从插件目录在本机交互终端运行 `node dist/choose.js`。不带参数时仍生成普通计划补丁。选好窗口后核实程序路径、标题和进程，输入 OK。逐项授权，检查摘要后输入 SAVE 写入临时文件。

| 参数 | 生成的专用入口 |
| --- | --- |
| `--local` | 仅供 DSH headless 使用，停用默认任务执行器和模型标题。先试“查看控件” |
| `--goal` | 当前模型规划，额外指定 1–3 个可读编号，可能产生费用 |
| `--actions` | 按提示逐个授权精确动作，可与前两种之一同用。实际执行还需控件支持对应 UIA 模式 |
| `--ocr` | 只读区域识别，可与 --local 同用，无需可操作控件 |

## 局部文字识别

仅对已确认支持客户区偏移绘制的可信合成窗口使用 `--ocr`。按实际客户区物理像素输入宽、高、左、上、区域宽、区域高和语言，例如 `420 200 80 80 300 100 en-US`。左上角为原点，区域宽 40–1024，高 40–512。仅接受 plan 为 `OCR` 或专用本地入口的 `识别区域`。返回的 untrustedText 可能识别错误或包含隐私，不要用来触发操作。若尺寸、语言、绘制方式不匹配，请停止使用，关闭专用会话并删除补丁。参见[适用范围与风险](../../docs/decisions/0016-region-ocr.md)。
