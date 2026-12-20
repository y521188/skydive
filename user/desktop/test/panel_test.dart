import 'package:flutter/services.dart' show SystemChannels, PlatformException;
import 'package:flutter/material.dart';

import 'dart:ui' show PointerDeviceKind;

import 'package:flutter_test/flutter_test.dart';
import 'package:skydive/main.dart';

void main() {
  final calls = <String>[];
  setUp(() {
    calls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(host, (call) async {
          calls.add(call.method);
          return true;
        });
  });
  Future<void> open(WidgetTester t, int flags) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = flags.isOdd
        ? const Size(320, 54)
        : const Size(400, 318);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Panel(flags: flags)));
  }

  testWidgets('first launch waits for explicit speech and clears sample', (
    t,
  ) async {
    await open(t, 2);
    await t.tap(find.text('跳过此项'));
    await t.pumpAndSettle();
    expect(calls, isNot(contains('voice')));
    await t.tap(find.byTooltip('听写提示'));
    await t.pumpAndSettle();
    expect(calls, isNot(contains('voice')));
    expect(find.text('请按 Win + H 开启 Windows 听写'), findsOneWidget);
    await t.enterText(find.byType(TextField), '你好。');
    await t.pump();
    await t.tap(find.text('确认并完成'));
    await t.pumpAndSettle();
    expect(calls, containsAllInOrder(['finish', 'bar']));
    expect(find.text('你好。'), findsNothing);
  });
  testWidgets('unavailable shortcut and skipped voice', (t) async {
    await open(t, 0);
    expect(find.textContaining('注册失败'), findsOneWidget);
    await t.tap(find.text('跳过此项'));
    await t.pumpAndSettle();
    await t.tap(find.text('跳过语音'));
    await t.pumpAndSettle();
    expect(calls, ['card', 'finish', 'bar']);
  });
  testWidgets('drag empty input, keep selection and buttons independent', (
    t,
  ) async {
    await open(t, 3);
    const middle = Offset(130, 31);
    await t.dragFrom(middle, const Offset(70, 0));
    await t.pumpAndSettle();
    expect(calls, ['drag']);
    await t.tapAt(middle);
    await t.pump();
    expect(
      t.widget<TextField>(find.byType(TextField)).focusNode!.hasFocus,
      isTrue,
    );
    await t.enterText(find.byType(TextField), '文字测试');
    await t.pump();
    await t.dragFrom(
      const Offset(24, 31),
      const Offset(45, 0),
      kind: PointerDeviceKind.mouse,
    );
    await t.pumpAndSettle();
    expect(calls, ['drag']);
    await t.dragFrom(
      const Offset(8, 31),
      const Offset(0, 50),
      kind: PointerDeviceKind.mouse,
    );
    await t.pumpAndSettle();
    expect(calls, ['drag', 'drag']);
  });

  testWidgets('saved setup starts compact, submit previews without dispatch', (
    t,
  ) async {
    await open(t, 3);
    await t.enterText(find.byType(TextField), '测试');
    await t.pump();
    t.view.physicalSize = const Size(400, 318);
    await t.tap(find.byTooltip('预览指令'));
    await t.pumpAndSettle();
    expect(find.text('复制指令'), findsOneWidget);
    await t.tap(find.text('继续编辑'));
    await t.pumpAndSettle();
    expect(find.text('测试'), findsOneWidget);
    await t.tap(find.byTooltip('收起到托盘'));
    await t.pumpAndSettle();
    expect(calls, ['card', 'bar', 'hide']);
  });

  testWidgets('bound session requires confirmation and ignores late success', (
    t,
  ) async {
    final messages = ['{"v":1,"id":0,"state":"plan","detail":"demo"}'];
    final writes = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(host, (call) async {
          if (call.method == 'poll') {
            return messages.isEmpty ? '' : messages.removeAt(0);
          }
          if (call.method == 'send') writes.add(call.arguments as String);
          return true;
        });
    await open(t, 7);
    await t.pump(const Duration(milliseconds: 100));
    await t.enterText(find.byType(TextField), '读取 state');
    await t.pump();
    t.view.physicalSize = const Size(400, 318);
    await t.tap(find.byTooltip('预览指令'));
    await t.pumpAndSettle();
    expect(writes, isEmpty);
    await t.tap(find.text('提交读取'));
    await t.pump();
    expect(writes.single, contains('"op":"run"'));
    await t.tap(find.text('停止'));
    await t.pump();
    expect(writes.last, contains('"op":"stop"'));
    messages.add('{"v":1,"id":1,"state":"verified","detail":"late"}');
    await t.pump(const Duration(milliseconds: 100));
    await t.pump();
    expect(find.textContaining('结果未知'), findsOneWidget);
    expect(find.text('late'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('clipboard error preserves target and charge warning', (t) async {
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        throw PlatformException(code: 'busy');
      }
      return null;
    });
    var next = '{"v":1,"id":0,"state":"goal","detail":"sessionA"}';
    messenger.setMockMethodCallHandler(host, (call) async {
      if (call.method != 'poll') return true;
      final value = next;
      next = '';
      return value;
    });
    await open(t, 7);
    await t.pump(const Duration(milliseconds: 100));
    await t.enterText(find.byType(TextField), '测试');
    await t.pump();
    t.view.physicalSize = const Size(400, 318);
    await t.tap(find.byTooltip('预览指令'));
    await t.pumpAndSettle();
    await t.tap(find.text('复制'));
    await t.pumpAndSettle();
    expect(find.textContaining('剪贴板暂不可用'), findsOneWidget);
    expect(find.textContaining('sessionA'), findsOneWidget);
    expect(find.textContaining('费用'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  test(
    'disconnected, missing tool and missing model have distinct remedies',
    () {
      final task = TaskLink();
      expect(task.help, contains('账号'));
      task.session = 'demo';
      expect(task.help, contains('skydive_flow'));
      expect(task.help, contains('右键'));
      task.mode = 'needsModel';
      expect(task.connected, isFalse);
      expect(task.help, contains('选择模型'));
      task.mode = 'lost';
      expect(task.help, contains('已断开'));
      task.dispose();
    },
  );
}
