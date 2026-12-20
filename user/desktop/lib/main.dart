import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

part 'speech.dart';
part 'task.dart';

const host = MethodChannel('skydive/panel');
const ink = Color(0xff232526);
const paper = Color(0xfff5f5f5);
const muted = Color(0xff626466);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final flags = await host.invokeMethod<int>('ready') ?? 0;
  runApp(
    MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: ink, primary: ink),
        fontFamily: 'Microsoft YaHei UI',
        scaffoldBackgroundColor: paper,
      ),
      home: Panel(flags: flags),
    ),
  );
}

enum View { keys, speech, bar, options, send }

class Panel extends StatefulWidget {
  const Panel({super.key, required this.flags});
  final int flags;
  @override
  State<Panel> createState() => _PanelState();
}

class _PanelState extends State<Panel> {
  final task = TaskLink();
  late View page = widget.flags.isOdd ? View.bar : View.keys;
  final draft = TextEditingController();
  final sample = TextEditingController();
  final focus = FocusNode();
  bool pressed = false, asked = false, copied = false;
  bool voiceControl = false;
  bool get available => widget.flags & 2 != 0;
  bool get matched => asked && _matchesPhrase(sample.value, '你好');
  String hint = '';

  @override
  void initState() {
    super.initState();
    sample.addListener(() {
      if (mounted && page == View.speech) setState(() {});
    });
    if (widget.flags & 4 != 0) {
      task.addListener(() {
        if (!task.canStop) voiceControl = false;
        if (mounted) setState(() {});
      });
      task.start();
    }
    host.setMethodCallHandler((call) async {
      if (call.method == 'options') {
        show(View.options);
      } else if (call.method == 'shortcut') {
        setState(() => pressed = true);
        if (page == View.bar) focus.requestFocus();
      }
    });
  }

  @override
  void dispose() {
    host.setMethodCallHandler(null);
    task.dispose();
    draft.dispose();
    sample.dispose();
    focus.dispose();
    super.dispose();
  }

  void show(View next) {
    if (task.busy) return;
    task.reset();
    focus.unfocus();
    if (page == View.speech) sample.clear();
    setState(() {
      page = next;
      asked = copied = false;
      hint = '';
    });
    host.invokeMethod(next == View.bar ? 'bar' : 'card');
  }

  Future<void> finish() async {
    final saved = await host.invokeMethod<bool>('finish');
    if (!mounted || page != View.speech) return;
    if (saved != true) {
      setState(() => hint = '设置未能保存，下次启动会重新检查。');
      await Future<void>.delayed(const Duration(seconds: 2));
    }
    if (mounted && page == View.speech) show(View.bar);
  }

  void dictate() {
    if (page == View.speech) sample.clear();
    focus.requestFocus();
    setState(() {
      asked = true;
      hint = '请按 Win + H 开启 Windows 听写';
    });
  }

  void toggleControl() {
    if (task.canStop) setState(() => voiceControl = !voiceControl);
  }

  Future<void> copy() async {
    try {
      await Clipboard.setData(ClipboardData(text: draft.text));
      if (mounted) setState(() => copied = true);
    } on PlatformException {
      if (mounted) setState(() => hint = '剪贴板暂不可用，请重试');
    }
  }

  void dismiss() {
    if (task.busy) return task.stop();
    if (page == View.options || page == View.send) {
      show(View.bar);
    } else {
      host.invokeMethod('hide');
    }
  }

  @override
  Widget build(BuildContext context) {
    return CallbackShortcuts(
      bindings: {const SingleActivator(LogicalKeyboardKey.escape): dismiss},
      child: Focus(
        autofocus: true,
        child: Scaffold(
          body: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onSecondaryTap: () => show(View.options),
            onPanStart: (_) => host.invokeMethod('drag'),
            child: page == View.bar ? bar() : card(),
          ),
        ),
      ),
    );
  }

  Widget bar() => Stack(
    children: [
      Positioned.fill(
        top: 8,
        right: 8,
        child: Container(
          padding: const EdgeInsets.only(left: 16, right: 4),
          decoration: BoxDecoration(
            color: const Color(0xfff2f2f2),
            border: Border.all(color: const Color(0xffc7c7c7)),
            borderRadius: BorderRadius.circular(30),
          ),
          child: Row(
            children: [
              Expanded(
                child: ValueListenableBuilder(
                  valueListenable: draft,
                  builder: (_, value, field) => GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: value.text.isEmpty ? focus.requestFocus : null,
                    child: IgnorePointer(
                      ignoring: value.text.isEmpty,
                      child: field,
                    ),
                  ),
                  child: TextField(
                    controller: draft,
                    focusNode: focus,
                    autofocus: true,
                    style: const TextStyle(fontSize: 16, color: ink),
                    onSubmitted: (s) {
                      if (s.trim().isNotEmpty) show(View.send);
                    },
                    decoration: InputDecoration.collapsed(
                      hintText: asked ? '按 Win + H 开始听写' : '控制电脑',
                      hintStyle: const TextStyle(color: muted),
                    ),
                  ),
                ),
              ),
              ValueListenableBuilder(
                valueListenable: draft,
                builder: (_, value, child) {
                  final empty = value.text.trim().isEmpty;
                  return IconButton(
                    tooltip: empty ? 'Windows 听写 · 可能使用在线服务' : '预览指令',
                    onPressed: empty ? dictate : () => show(View.send),
                    icon: Icon(
                      empty
                          ? Icons.mic_none_rounded
                          : Icons.arrow_upward_rounded,
                      color: muted,
                      size: 22,
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ),
      Positioned(
        right: 0,
        top: 0,
        child: Material(
          color: paper,
          shape: const CircleBorder(side: BorderSide(color: Color(0xffdddddd))),
          child: SizedBox.square(
            dimension: 24,
            child: IconButton(
              padding: EdgeInsets.zero,
              tooltip: '收起到托盘',
              onPressed: dismiss,
              icon: const Icon(Icons.close_rounded, size: 17),
            ),
          ),
        ),
      ),
    ],
  );

  Widget action(String label, VoidCallback? fn) =>
      FilledButton(onPressed: fn, child: Text(label));
  Widget link(String label, VoidCallback fn) =>
      TextButton(onPressed: fn, child: Text(label));
  Widget note(String text) => Text(
    text,
    style: const TextStyle(color: muted, fontSize: 14, height: 1.55),
  );
  Widget line(List<Widget> children) => Row(
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    children: children,
  );

  Widget card() {
    final (icon, tag, title, detail, body, buttons) = content();
    return Container(
      width: double.infinity,
      height: double.infinity,
      decoration: BoxDecoration(
        border: Border.all(color: const Color(0xffcecece)),
        borderRadius: BorderRadius.circular(28),
      ),
      padding: const EdgeInsets.fromLTRB(25, 16, 25, 19),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          line([
            Row(
              children: [
                Icon(icon, size: 20, color: ink),
                const SizedBox(width: 9),
                Text(
                  'Skydive · $tag',
                  style: const TextStyle(color: muted, fontSize: 14),
                ),
              ],
            ),
            IconButton(
              tooltip: '关闭面板',
              onPressed: dismiss,
              icon: const Icon(Icons.close, size: 20),
            ),
          ]),
          Text(
            title,
            style: const TextStyle(
              fontSize: 23,
              fontWeight: FontWeight.w600,
              color: ink,
            ),
          ),
          const SizedBox(height: 7),
          note(detail),
          Expanded(child: Center(child: body)),
          buttons,
        ],
      ),
    );
  }

  (IconData, String, String, String, Widget, Widget) content() {
    switch (page) {
      case View.keys:
        return (
          Icons.keyboard_outlined,
          '01 / 02',
          '试试唤起悬浮窗',
          available
              ? '在任意窗口按下这组快捷键。以后点 × 收起，再按快捷键就能继续输入。'
              : '快捷键注册失败。可从系统托盘打开，或释放组合键后重启。',
          pressed
              ? const Text(
                  '✓   已收到快捷键',
                  style: TextStyle(color: Color(0xff137355)),
                )
              : Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (final k in ['Ctrl', 'Alt', 'F8'])
                      Card(
                        color: Colors.white,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 17,
                            vertical: 9,
                          ),
                          child: Text(k),
                        ),
                      ),
                  ],
                ),
          line([
            link('退出', () => host.invokeMethod('quit')),
            action(pressed ? '下一步' : '跳过此项', () => show(View.speech)),
          ]),
        );
      case View.speech:
        return (
          Icons.mic_none_rounded,
          '02 / 02',
          '试试语音输入',
          '点麦克风，按 Win + H，说“你好”，核对下方文字。Windows 听写可能使用微软在线服务。',
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                focusNode: focus,
                controller: sample,
                decoration: InputDecoration(
                  filled: true,
                  fillColor: Colors.white,
                  hintText: '等待听写',
                  isDense: true,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(25),
                    borderSide: BorderSide.none,
                  ),
                  suffixIcon: IconButton(
                    tooltip: '听写提示',
                    onPressed: dictate,
                    icon: const Icon(Icons.mic_none_rounded),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                matched ? '已收到“你好”，请确认来自听写' : hint,
                style: const TextStyle(fontSize: 12, color: muted),
              ),
            ],
          ),
          line([
            link('上一步', () => show(View.keys)),
            action(matched ? '确认并完成' : '跳过语音', finish),
          ]),
        );
      case View.send:
        return taskCard();
      default:
        return (
          Icons.tune,
          '设置',
          '悬浮输入条',
          '拖动边缘移动，按 Esc 收起。右键托盘图标可再次打开此菜单。',
          note(available ? '唤起快捷键     Ctrl + Alt + F8' : '快捷键不可用，请使用托盘图标'),
          line([
            link('退出应用', () => host.invokeMethod('quit')),
            action('重新检查', () {
              pressed = false;
              show(View.keys);
            }),
          ]),
        );
    }
  }
}
