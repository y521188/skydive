using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

partial class Uia {
    // Test observers can distinguish a confirmed mismatch from lost UIA access.
    // Both remain terminal failures for the host.
    sealed class InputChangedException : Exception {}

    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static readonly Dictionary<string, AutomationElement> seen = new Dictionary<string, AutomationElement>();
    // A session is scoped to one task and window. Do not trust a past
    // SetValue readback once control has returned to the application.
    static readonly Dictionary<string, string> inputs = new Dictionary<string, string>();
    static AutomationElement window;
    static int pid;
    static string title;
    static string executable;
    static bool nativeTitle;
    static IntPtr boundHandle;

    static bool Matches(int processId) {
        if (executable == null) return processId == pid;
        using (var proc = Process.GetProcessById(processId)) {
            return String.Equals(proc.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase);
        }
    }

    static AutomationElement Locate() {
        if (nativeTitle) return LocateNative();
        var windows = AutomationElement.RootElement.FindAll(TreeScope.Children,
            new PropertyCondition(AutomationElement.NameProperty, title));
        AutomationElement selected = null;
        foreach (AutomationElement item in windows) {
            var candidate = item;
            if (item.Current.ClassName == "ApplicationFrameWindow") {
                // The frame belongs to ApplicationFrameHost. Bind only the app's
                // own uniquely titled CoreWindow, never the shared shell process.
                var cores = item.FindAll(TreeScope.Children, new PropertyCondition(
                    AutomationElement.ClassNameProperty, "Windows.UI.Core.CoreWindow"));
                if (cores.Count != 1 || cores[0].Current.Name != title || item.Current.IsOffscreen)
                    throw new InvalidOperationException();
                candidate = cores[0];
            }
            if (!Matches(candidate.Current.ProcessId)) continue;
            if (selected != null) throw new InvalidOperationException();
            selected = candidate;
        }
        if (selected == null || selected.Current.IsOffscreen ||
            (window != null && (selected.Current.ProcessId != pid || !Automation.Compare(window, selected))))
            throw new InvalidOperationException();
        return selected;
    }

    delegate bool Visit(IntPtr hwnd, IntPtr context);
    [DllImport("user32.dll")]
    static extern bool EnumWindows(Visit visit, IntPtr context);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
    [DllImport("kernel32.dll")]
    static extern void SetLastError(uint error);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int owner);

    static IntPtr UniqueCaption() {
        IntPtr match = IntPtr.Zero;
        // One extra UTF-16 unit plus the terminator distinguishes longer captions
        // with the same prefix. Never send titles to the host or log them.
        var buffer = new StringBuilder(title.Length + 2);
        bool complete = EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            SetLastError(0);
            int length = GetWindowText(hwnd, buffer, buffer.Capacity);
            if (length == 0 && Marshal.GetLastWin32Error() != 0) return false;
            if (length != title.Length || buffer.ToString() != title) return true;
            if (match != IntPtr.Zero) return false;
            match = hwnd;
            return true;
        }, IntPtr.Zero);
        if (!complete || match == IntPtr.Zero || (window != null && match != boundHandle))
            throw new InvalidOperationException();
        return match;
    }

    static int Owner(IntPtr hwnd) {
        int owner;
        if (GetWindowThreadProcessId(hwnd, out owner) == 0 || owner <= 0)
            throw new InvalidOperationException();
        return owner;
    }

    static AutomationElement LocateNative() {
        IntPtr hwnd = UniqueCaption();
        int owner = Owner(hwnd);
        VerifySelection(hwnd, owner);
        if ((window != null && owner != pid) || !Matches(owner)) throw new InvalidOperationException();
        var el = AutomationElement.FromHandle(hwnd);
        var info = el.Current;
        if (info.NativeWindowHandle != hwnd.ToInt32() || info.ProcessId != owner ||
            info.ClassName == "ApplicationFrameWindow" || info.Name != title || info.IsOffscreen ||
            (window != null && !Automation.Compare(window, el)) ||
            UniqueCaption() != hwnd || Owner(hwnd) != owner) throw new InvalidOperationException();
        boundHandle = hwnd;
        return el;
    }

    static void Discover() {
        if (refs != null) { DescribeSelection(); return; }
        var walker = TreeWalker.ControlViewWalker;
        // Fetch only screening flags with the current node. Never prefetch
        // names, values or identifiers for an excluded node or its children.
        var request = new CacheRequest { TreeScope = TreeScope.Element };
        request.Add(AutomationElement.ProcessIdProperty);
        request.Add(AutomationElement.ControlTypeProperty);
        request.Add(AutomationElement.IsPasswordProperty);
        request.Add(AutomationElement.IsOffscreenProperty);
        var queue = new Queue<AutomationElement>();
        queue.Enqueue(window);
        var controls = new List<object>();
        int remaining = 128;
        while (queue.Count > 0 && remaining > 0) {
            var parent = queue.Dequeue();
            for (var el = walker.GetFirstChild(parent, request); el != null;
                 el = remaining > 0 ? walker.GetNextSibling(el, request) : null) {
                remaining--;
                var info = el.Cached;
                if (info.ProcessId != pid || info.ControlType == ControlType.Window ||
                    info.ControlType == ControlType.TitleBar || info.IsPassword || info.IsOffscreen) continue;
                queue.Enqueue(el);
                var id = el.Current.AutomationId;
                if (String.IsNullOrEmpty(id) || id.Length > 48) continue;
                var name = el.Current.Name;
                if (name.Length > 160) continue;
                controls.Add(new { id, name, type = info.ControlType.ProgrammaticName });
            }
        }
        Locate();
        Console.WriteLine(json.Serialize(new { controls, truncated = remaining == 0 }));
    }

    static AutomationElement Control(AutomationElement root, string id) {
        var reference = refs == null ? null : refs[id];
        var matches = root.FindAll(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.AutomationIdProperty, reference == null ? id : reference[0]));
        AutomationElement old;
        bool known = seen.TryGetValue(id, out old);
        if (matches.Count == 0 && !known) return null;
        if (matches.Count != 1) throw new InvalidOperationException();
        var el = matches[0];
        var parent = TreeWalker.RawViewWalker.GetParent(el);
        while (parent != null && !Automation.Compare(parent, window)) {
            if (parent.Current.ControlType == ControlType.Window || parent.Current.ProcessId != pid ||
                (reference != null && (parent.Current.IsPassword || parent.Current.ControlType == ControlType.TitleBar)))
                throw new InvalidOperationException();
            parent = TreeWalker.RawViewWalker.GetParent(parent);
        }
        if (parent == null) throw new InvalidOperationException();
        if (known && !Automation.Compare(el, old)) throw new InvalidOperationException();
        if (el.Current.ProcessId != pid || el.Current.IsPassword) throw new InvalidOperationException();
        if (reference != null && (el.Current.ControlType.ProgrammaticName != reference[1] ||
            (reference[2] != null && el.Current.Name != reference[2]))) throw new InvalidOperationException();
        seen[id] = el;
        return el.Current.IsOffscreen ? null : el;
    }

    static string Read(AutomationElement root, string id, bool requireEdit = false) {
        var el = Control(root, id);
        if (el == null) return null;
        object value;
        bool hasValue = el.TryGetCurrentPattern(ValuePattern.Pattern, out value);
        if (requireEdit && (!hasValue || !el.Current.IsEnabled || el.Current.ControlType != ControlType.Edit))
            throw new InvalidOperationException();
        var text = hasValue ? ((ValuePattern)value).Current.Value : el.Current.Name;
        // Character Map's RichEdit provider includes the final paragraph marker.
        // Strip exactly one CR here, never trim user input or other providers.
        var originalId = refs == null ? id : refs[id][0];
        if (originalId == "104" && el.Current.ClassName == "RICHEDIT50W" && text != null &&
            text.EndsWith("\r", StringComparison.Ordinal)) {
            using (var proc = Process.GetProcessById(pid)) {
                if (String.Equals(proc.MainModule.FileName, System.IO.Path.Combine(
                    Environment.SystemDirectory, "charmap.exe"), StringComparison.OrdinalIgnoreCase))
                    text = text.Substring(0, text.Length - 1);
            }
        }
        if (text != null && text.Length > 2048) throw new InvalidOperationException();
        return text;
    }

    static object WritePattern(string op, string key) {
        var el = Active(key);
        if (op == "click" && el.Current.ControlType == ControlType.Button)
            return (InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern);
        if (op == "set" && el.Current.ControlType == ControlType.Edit) {
            var value = (ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern);
            if (!value.Current.IsReadOnly) return value;
        }
        throw new InvalidOperationException();
    }

    static void Write(string op, string key, string check, string expected) {
        if (op == "click") {
            // Share only the root of this read-only pass. Resolve each control
            // afresh, then recheck the unique window before locating the button.
            var root = Locate();
            var prior = Read(root, check);
            if (prior == expected || (refs != null && prior == null)) throw new InvalidOperationException();
            foreach (var input in inputs) {
                var current = Read(root, input.Key, true);
                if (current == null) throw new InvalidOperationException();
                if (current != input.Value) throw new InputChangedException();
            }
        }
        var pattern = WritePattern(op, key);
        if (op == "click") {
            ((InvokePattern)pattern).Invoke();
        } else if (op == "set") {
            ((ValuePattern)pattern).SetValue(expected);
        } else throw new InvalidOperationException();
    }

    static string Run(string[] args) {
        var op = args[0];
        var key = args[1];
        var check = args[2];
        var expected = args[3];
        if (op == "select" || op == "toggle" || op == "scroll" || op == "navigate")
            return ControlAction(op,key,expected);
        if (op == "click" || op == "set") {
            // Do not request a remote source check for an unusable destination.
            // Write resolves and checks the target again after commit.
            WritePattern(op, key);
            Console.WriteLine("ready");
            if (Console.ReadLine() != "commit") throw new InvalidOperationException();
            Write(op, key, check, expected);
        }
        var timer = Stopwatch.StartNew();
        do {
            var result = Read(Locate(), check, op == "set");
            bool matches = op == "watch" ? result != expected : op == "read" || result == expected;
            if (result != null && matches) {
                if (op == "set") inputs[key] = expected;
                return result;
            }
            Thread.Sleep(40);
        } while (timer.ElapsedMilliseconds < 4000);
        throw new TimeoutException();
    }

    static int Main(string[] args) {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if (args.Length > 0 && args[0] == "--choices") return Choices(args);
            // Prime the parser with constant data only. No desktop access until binding.
            if (args.Length == 1 && args[0] == "--prewarm") json.Deserialize<string[]>("[]");
            var binding = json.Deserialize<string[]>(Console.ReadLine());
#if REGION_OCR
            if (binding.Length == 8 && binding[0] == "region") return Recognize(binding);
#endif
            if (binding.Length == 8 && binding[0] == "selected") binding = SelectBinding(binding);
            if (binding.Length >= 4 && binding[0] == "win32") {
                if (!(binding.Length == 4 && binding[1] == "pid") &&
                    !(binding.Length == 5 && binding[1] == "exe" &&
                        (binding[4] == "run" || binding[4] == "discover"))) return 1;
                nativeTitle = true;
                binding = binding.Length == 4 ? new[] { binding[2], binding[3] } :
                    new[] { binding[2], binding[3], binding[4] };
            }
            if (binding.Length != 2 && binding.Length != 3) return 1;
            if (binding.Length == 3) {
                executable = binding[0];
                if (String.IsNullOrWhiteSpace(executable)) return 1;
            } else {
                pid = Int32.Parse(binding[0]);
                if (pid <= 0) return 1;
            }
            title = binding[1];
            if (String.IsNullOrWhiteSpace(title)) return 1;
            window = Locate();
            pid = window.Current.ProcessId;
            if (binding.Length == 3 && binding[2] == "discover") {
                Discover();
                return 0;
            }
            string line;
            while ((line = Console.ReadLine()) != null) {
                Console.WriteLine(json.Serialize(Run(json.Deserialize<string[]>(line))));
            }
            return 0;
        } catch (InputChangedException) { return 23; }
        catch (Exception) { return 1; }
    }
}
