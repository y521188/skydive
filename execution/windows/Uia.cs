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
    static readonly Dictionary<string, IUIAutomationElement> seen = new Dictionary<string, IUIAutomationElement>();
    // A session is scoped to one task and window. Do not trust a past
    // SetValue readback once control has returned to the application.
    static readonly Dictionary<string, string> inputs = new Dictionary<string, string>();
    static IUIAutomationElement window;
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

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd, StringBuilder name, int count);

    // Connect the no-focus client before managed UIA can initialize a provider.
    // These hints never decide which windows count toward uniqueness.
    static List<IntPtr> ProviderHints() {
        var owners = new HashSet<int>();
        if (executable == null) owners.Add(pid);
        else {
            var name = System.IO.Path.GetFileNameWithoutExtension(executable);
            foreach (var proc in Process.GetProcessesByName(name))
                using (proc) owners.Add(proc.Id);
        }
        var handles = new List<IntPtr>();
        var cls = new StringBuilder(256);
        if (!EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            int owner;
            if (GetWindowThreadProcessId(hwnd, out owner) == 0) return false;
            if (GetClassName(hwnd, cls, cls.Capacity) == 0) return false;
            if (owners.Contains(owner) || cls.ToString() == "ApplicationFrameWindow") handles.Add(hwnd);
            return true;
        }, IntPtr.Zero)) throw new InvalidOperationException();
        return handles;
    }

    static IUIAutomationElement Locate() {
        if (nativeTitle) return LocateNative();
        var primed = new Dictionary<IntPtr, IUIAutomationElement>();
        if (window == null) {
            foreach (var hwnd in ProviderHints()) primed.Add(hwnd, client.ElementFromHandle(hwnd));
        }
        // Keep the complete UIA desktop child set, including app frames.
        // An HWND or process snapshot cannot establish uniqueness here.
        var windows = AutomationElement.RootElement.FindAll(TreeScope.Children,
            new PropertyCondition(AutomationElement.NameProperty, title));
        IUIAutomationElement selected = null;
        foreach (AutomationElement original in windows) {
            var handle = new IntPtr(original.Current.NativeWindowHandle);
            if (handle == IntPtr.Zero) throw new InvalidOperationException();
            var item = client.ElementFromHandle(handle);
            if (item.CurrentName != title || item.CurrentProcessId != original.Current.ProcessId ||
                item.CurrentNativeWindowHandle != handle) throw new InvalidOperationException();
            var candidate = item;
            if (item.CurrentClassName == "ApplicationFrameWindow") {
                // The frame belongs to ApplicationFrameHost. Bind only the app's
                // own uniquely titled CoreWindow, never the shared shell process.
                var cores = item.FindAll(TreeScope.Children,
                    client.CreatePropertyCondition(AutomationElement.ClassNameProperty.Id, "Windows.UI.Core.CoreWindow"));
                if (cores.get_Length() != 1 || cores.GetElement(0).CurrentName != title || item.CurrentIsOffscreen)
                    throw new InvalidOperationException();
                candidate = cores.GetElement(0);
            }
            if (!Matches(candidate.CurrentProcessId)) continue;
            if (window == null && (!primed.ContainsKey(handle) || !client.CompareElements(primed[handle], item)))
                throw new InvalidOperationException();
            if (selected != null) throw new InvalidOperationException();
            selected = candidate;
        }
        if (selected == null || selected.CurrentIsOffscreen ||
            (window != null && (selected.CurrentProcessId != pid || !client.CompareElements(window, selected))))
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

    static IUIAutomationElement LocateNative() {
        IntPtr hwnd = UniqueCaption();
        int owner = Owner(hwnd);
        VerifySelection(hwnd, owner);
        if ((window != null && owner != pid) || !Matches(owner)) throw new InvalidOperationException();
        var el = client.ElementFromHandle(hwnd);
        if (el.CurrentNativeWindowHandle != hwnd || el.CurrentProcessId != owner ||
            el.CurrentClassName == "ApplicationFrameWindow" || el.CurrentName != title || el.CurrentIsOffscreen ||
            (window != null && !client.CompareElements(window, el)) ||
            UniqueCaption() != hwnd || Owner(hwnd) != owner) throw new InvalidOperationException();
        boundHandle = hwnd;
        return el;
    }

    static void Discover() {
        if (refs != null) { DescribeSelection(); return; }
        var walker = client.get_ControlViewWalker();
        // Fetch only screening flags with the current node. Never prefetch
        // names, values or identifiers for an excluded node or its children.
        var request = client.CreateCacheRequest();
        request.put_TreeScope(TreeScope.Element);
        request.AddProperty(AutomationElement.ProcessIdProperty.Id);
        request.AddProperty(AutomationElement.ControlTypeProperty.Id);
        request.AddProperty(AutomationElement.IsPasswordProperty.Id);
        request.AddProperty(AutomationElement.IsOffscreenProperty.Id);
        var queue = new Queue<IUIAutomationElement>();
        queue.Enqueue(window);
        var controls = new List<object>();
        int remaining = 128;
        while (queue.Count > 0 && remaining > 0) {
            var parent = queue.Dequeue();
            for (var el = walker.GetFirstChildElementBuildCache(parent, request); el != null;
                 el = remaining > 0 ? walker.GetNextSiblingElementBuildCache(el, request) : null) {
                remaining--;
                var type = (int)el.GetCachedPropertyValue(AutomationElement.ControlTypeProperty.Id);
                if ((int)el.GetCachedPropertyValue(AutomationElement.ProcessIdProperty.Id) != pid ||
                    type == ControlType.Window.Id || type == ControlType.TitleBar.Id ||
                    (bool)el.GetCachedPropertyValue(AutomationElement.IsPasswordProperty.Id) ||
                    (bool)el.GetCachedPropertyValue(AutomationElement.IsOffscreenProperty.Id)) continue;
                queue.Enqueue(el);
                var id = el.CurrentAutomationId;
                if (String.IsNullOrEmpty(id) || id.Length > 48) continue;
                var name = el.CurrentName;
                if (name.Length > 160) continue;
                controls.Add(new { id, name, type = ControlType.LookupById(type).ProgrammaticName });
            }
        }
        Locate();
        Console.WriteLine(json.Serialize(new { controls, truncated = remaining == 0 }));
    }

    static IUIAutomationElement Control(IUIAutomationElement root, string id) {
        var reference = refs == null ? null : refs[id];
        var matches = root.FindAll(TreeScope.Descendants,
            client.CreatePropertyCondition(AutomationElement.AutomationIdProperty.Id, reference == null ? id : reference[0]));
        IUIAutomationElement old;
        bool known = seen.TryGetValue(id, out old);
        if (matches.get_Length() == 0 && !known) return null;
        if (matches.get_Length() != 1) throw new InvalidOperationException();
        var el = matches.GetElement(0);
        var parent = client.get_RawViewWalker().GetParentElement(el);
        while (parent != null && !client.CompareElements(parent, window)) {
            if (parent.CurrentControlType == ControlType.Window.Id || parent.CurrentProcessId != pid ||
                (reference != null && (parent.CurrentIsPassword || parent.CurrentControlType == ControlType.TitleBar.Id)))
                throw new InvalidOperationException();
            parent = client.get_RawViewWalker().GetParentElement(parent);
        }
        if (parent == null) throw new InvalidOperationException();
        if (known && !client.CompareElements(el, old)) throw new InvalidOperationException();
        if (el.CurrentProcessId != pid || el.CurrentIsPassword) throw new InvalidOperationException();
        if (reference != null && (ControlType.LookupById(el.CurrentControlType).ProgrammaticName != reference[1] ||
            (reference[2] != null && el.CurrentName != reference[2]))) throw new InvalidOperationException();
        seen[id] = el;
        return el.CurrentIsOffscreen ? null : el;
    }

    static string Read(IUIAutomationElement root, string id, bool requireEdit = false) {
        var el = Control(root, id);
        if (el == null) return null;
        var value = (IUIAutomationValuePattern)el.GetCurrentPattern(ValuePattern.Pattern.Id);
        bool hasValue = value != null;
        if (requireEdit && (!hasValue || !el.CurrentIsEnabled || el.CurrentControlType != ControlType.Edit.Id))
            throw new InvalidOperationException();
        var text = hasValue ? value.CurrentValue : el.CurrentName;
        // Character Map's RichEdit provider includes the final paragraph marker.
        // Strip exactly one CR here, never trim user input or other providers.
        var originalId = refs == null ? id : refs[id][0];
        if (originalId == "104" && el.CurrentClassName == "RICHEDIT50W" && text != null &&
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
        if (op == "click" && el.CurrentControlType == ControlType.Button.Id)
            return ActionPattern<IUIAutomationInvokePattern>(el,InvokePattern.Pattern);
        if (op == "set" && el.CurrentControlType == ControlType.Edit.Id) {
            var value = ActionPattern<IUIAutomationValuePattern>(el,ValuePattern.Pattern);
            if (value.get_CurrentIsReadOnly() == 0) return value;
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
            ((IUIAutomationInvokePattern)pattern).Invoke();
        } else if (op == "set") {
            ((IUIAutomationValuePattern)pattern).SetValue(expected);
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
            BindClient();
            window = Locate();
            pid = window.CurrentProcessId;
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
