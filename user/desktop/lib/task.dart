part of 'main.dart';

class TaskLink extends ChangeNotifier {
  Timer? _timer;
  Timer? _deadline;
  bool _polling = false;
  int _id = 0;
  bool stopRequested = false;
  String mode = 'offline', session = '', state = 'idle', detail = '';
  bool get canStop => state == 'sending' || state == 'running';
  bool get busy => canStop || state == 'stopping';
  String get help => switch (mode) {
    'needsModel' => '目标模式缺少模型。请在 DSH 选择模型，退出输入条后重新打开。',
    'lost' => '会话连接已断开。请核对当前会话，从托盘退出输入条后重新打开。',
    _ =>
      session.isEmpty
          ? '未连接 DSH 会话，请从账号旁的图标启动。也可手动复制。'
          : '当前会话缺少 skydive_flow。请从托盘退出输入条，再右键单击 DSH 账号旁的双折线图标选择窗口。',
  };
  bool get connected => mode == 'goal' || mode == 'plan';

  void start() {
    _timer = Timer.periodic(const Duration(milliseconds: 80), (_) => _poll());
  }

  Future<void> _poll() async {
    if (_polling) return;
    _polling = true;
    try {
      final line = await host.invokeMethod<String>('poll');
      if (_timer == null || line == '') return;
      if (line == null) return _lost();
      final msg = jsonDecode(line) as Map<String, dynamic>;
      if (msg['v'] != 1) return _lost();
      final next = msg['state'] as String;
      if (msg['id'] == 0 && _id == 0 && session.isEmpty) {
        mode = next;
        session = msg['detail'] as String;
      } else if (msg['id'] == _id && busy) {
        if (state == 'stopping' && next == 'running') return;
        state = state == 'stopping' && next != 'stopping' ? 'unknown' : next;
        detail = state == 'unknown' ? '' : msg['detail'] as String;
        if (!busy) _deadline?.cancel();
      } else {
        return;
      }
      notifyListeners();
    } catch (_) {
      _lost();
    } finally {
      _polling = false;
    }
  }

  void _lost() {
    if (_timer == null) return;
    _timer?.cancel();
    _timer = null;
    _deadline?.cancel();
    mode = 'lost';
    if (busy) state = 'unknown';
    unawaited(host.invokeMethod<void>('disconnect'));
    notifyListeners();
  }

  Future<void> _send(String op, [String? text]) async {
    final frame = jsonEncode({'v': 1, 'op': op, 'id': _id, 'text': ?text});
    try {
      if (await host.invokeMethod<bool>('send', frame) != true) _lost();
    } on PlatformException {
      _lost();
    }
  }

  void submit(String text) {
    if (!connected || state != 'idle' || text.trim().isEmpty) return;
    _id++;
    state = 'sending';
    _deadline = Timer(const Duration(seconds: 33), _lost);
    notifyListeners();
    unawaited(_send('run', text));
  }

  void stop() {
    if (!canStop) return;
    stopRequested = true;
    state = 'stopping';
    _deadline?.cancel();
    _deadline = Timer(const Duration(seconds: 4), _lost);
    notifyListeners();
    unawaited(_send('stop'));
  }

  void reset() {
    if (busy) return;
    stopRequested = false;
    state = 'idle';
    detail = '';
  }

  @override
  void dispose() {
    _timer?.cancel();
    _timer = null;
    _deadline?.cancel();
    super.dispose();
  }
}

extension _TaskCard on _PanelState {
  (IconData, String, String, String, Widget, Widget) taskCard() {
    final goal = task.mode == 'goal';
    if (task.state == 'idle') {
      final prompt = goal
          ? '将使用当前模型，可能产生费用并在已授权窗口写入。'
          : '只读模式，支持读取、等待、观察、查看控件和识别区域。';
      return (
        Icons.short_text,
        '指令预览',
        copied
            ? '已复制到剪贴板'
            : task.connected
            ? '确认提交给 DSH'
            : '手动交给 DSH',
        task.connected ? '会话 …${task.session}。$prompt' : task.help,
        SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (hint.isNotEmpty)
                Text(hint, style: const TextStyle(color: Colors.red)),
              SelectableText(draft.text),
            ],
          ),
        ),
        line([
          link('继续编辑', () => show(View.bar)),
          if (task.connected && !copied) link('复制', copy),
          if (copied)
            action('完成', () {
              draft.clear();
              show(View.bar);
            })
          else if (task.connected)
            action(goal ? '确认执行' : '提交读取', () => task.submit(draft.text))
          else
            action('复制指令', copy),
        ]),
      );
    }
    final title = switch (task.state) {
      'sending' => '正在提交',
      'running' => 'DSH 正在处理',
      'stopping' => '已请求停止',
      'verified' => '读回结果已核对',
      'observed' => '已收到观察结果',
      'invalid' => '不支持此指令',
      'denied' => '会话不可用',
      'changed' => '目标状态已变化',
      'unverified' => '规划已结束，目标待核对',
      _ => task.stopRequested ? '已请求停止，结果未知' : '结果未知，请先核对',
    };
    if (task.busy) return runningCard(title);
    final denied = task.state == 'invalid' || task.state == 'denied';
    final message = denied
        ? '未派发。请检查当前会话、授权和指令格式。'
        : task.detail.isNotEmpty
        ? '以下内容来自目标窗口，仅供核对。'
        : '未能确认最终状态，请勿重复提交。';
    return (
      Icons.receipt_long,
      '任务状态',
      title,
      message,
      SingleChildScrollView(child: SelectableText(task.detail)),
      line([
        link('返回编辑', () => show(View.bar)),
        action('新任务', () {
          draft.clear();
          show(View.bar);
        }),
      ]),
    );
  }

  (IconData, String, String, String, Widget, Widget) runningCard(String title) {
    final message = voiceControl
        ? '按 Win + H 听写（可能联网，请自行关闭）。说“停止”或输入新指令。已派发操作可能生效。'
        : task.canStop
        ? '按 Esc 或点击停止。已派发的操作可能生效。'
        : '正在等待结果。已派发的操作可能生效。';
    return (
      Icons.hourglass_top,
      '任务状态',
      title,
      message,
      voiceControl
          ? _SpeechCommand(
              onStop: (replacement) {
                if (!voiceControl || !task.canStop) return;
                if (replacement != null) draft.text = replacement;
                task.stop();
              },
            )
          : const LinearProgressIndicator(),
      line([
        if (task.canStop) link(voiceControl ? '退出语音控制' : '语音控制', toggleControl),
        action('停止', task.canStop ? task.stop : null),
      ]),
    );
  }
}
