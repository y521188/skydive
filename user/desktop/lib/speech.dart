part of 'main.dart';

String _committed(TextEditingValue value) =>
    value.composing.isCollapsed ? value.text.trim() : '';

bool _matchesPhrase(TextEditingValue value, String phrase) {
  final text = _committed(value);
  if (!text.startsWith(phrase)) return false;
  final tail = text.substring(phrase.length).trimLeft();
  return tail.isEmpty || RegExp(r'^[。！.!]+$').hasMatch(tail);
}

class _SpeechCommand extends StatefulWidget {
  const _SpeechCommand({required this.onStop});
  final ValueChanged<String?> onStop;

  @override
  State<_SpeechCommand> createState() => _SpeechCommandState();
}

class _SpeechCommandState extends State<_SpeechCommand> {
  final command = TextEditingController();
  final focus = FocusNode();

  @override
  void initState() {
    super.initState();
    // An IME can commit by changing just the composing range.
    command.addListener(() {
      if (focus.hasFocus && _matchesPhrase(command.value, '停止')) {
        widget.onStop(null);
      }
    });
  }

  @override
  void dispose() {
    command.dispose();
    focus.dispose();
    super.dispose();
  }

  void revise() {
    final text = _committed(command.value);
    if (text.isNotEmpty && !_matchesPhrase(command.value, '停止')) {
      widget.onStop(text);
    }
  }

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: TextField(
          autofocus: true,
          focusNode: focus,
          controller: command,
          decoration: InputDecoration(
            filled: true,
            fillColor: Colors.white,
            hintText: '说“停止”或新指令',
            isDense: true,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(25),
              borderSide: BorderSide.none,
            ),
            suffixIcon: IconButton(
              tooltip: '清空口令',
              onPressed: () {
                command.clear();
                focus.requestFocus();
              },
              icon: const Icon(Icons.clear, size: 18),
            ),
          ),
        ),
      ),
      ValueListenableBuilder(
        valueListenable: command,
        builder: (_, value, child) => TextButton(
          onPressed: _committed(value).isEmpty ? null : revise,
          child: const Text('停止并编辑'),
        ),
      ),
    ],
  );
}
