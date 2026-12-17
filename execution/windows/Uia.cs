using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class Uia {
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static readonly Dictionary<string, AutomationElement> seen = new Dictionary<string, AutomationElement>();
    static AutomationElement window;
    static int pid;
    static string title;

    static AutomationElement Locate() {
        var windows = AutomationElement.RootElement.FindAll(TreeScope.Children, new AndCondition(
            new PropertyCondition(AutomationElement.ProcessIdProperty, pid),
            new PropertyCondition(AutomationElement.NameProperty, title)));
        if (windows.Count != 1 || windows[0].Current.IsOffscreen ||
            (window != null && !Automation.Compare(window, windows[0]))) throw new InvalidOperationException();
        return windows[0];
    }

    static AutomationElement Control(string id) {
        var matches = Locate().FindAll(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.AutomationIdProperty, id));
        AutomationElement old;
        bool known = seen.TryGetValue(id, out old);
        if (matches.Count == 0 && !known) return null;
        if (matches.Count != 1) throw new InvalidOperationException();
        var el = matches[0];
        var parent = TreeWalker.RawViewWalker.GetParent(el);
        while (parent != null && !Automation.Compare(parent, window)) {
            if (parent.Current.ControlType == ControlType.Window || parent.Current.ProcessId != pid)
                throw new InvalidOperationException();
            parent = TreeWalker.RawViewWalker.GetParent(parent);
        }
        if (parent == null) throw new InvalidOperationException();
        if (known && !Automation.Compare(el, old)) throw new InvalidOperationException();
        if (el.Current.ProcessId != pid || el.Current.IsPassword) throw new InvalidOperationException();
        seen[id] = el;
        return el.Current.IsOffscreen ? null : el;
    }

    static string Read(string id) {
        var el = Control(id);
        if (el == null) return null;
        object value;
        var text = el.TryGetCurrentPattern(ValuePattern.Pattern, out value)
            ? ((ValuePattern)value).Current.Value : el.Current.Name;
        if (text != null && text.Length > 2048) throw new InvalidOperationException();
        return text;
    }

    static void Write(string op, string key, string check, string expected) {
        if (op == "click" && Read(check) == expected) throw new InvalidOperationException();
        var el = Control(key);
        if (el == null || !el.Current.IsEnabled) throw new InvalidOperationException();
        if (op == "click" && el.Current.ControlType == ControlType.Button) {
            ((InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
        } else if (op == "set" && el.Current.ControlType == ControlType.Edit) {
            ((ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern)).SetValue(expected);
        } else throw new InvalidOperationException();
    }

    static string Run(string[] args) {
        var op = args[0];
        var key = args[1];
        var check = args[2];
        var expected = args[3];
        if (op == "click" || op == "set") {
            Control(key);
            Console.WriteLine("ready");
            if (Console.ReadLine() != "commit") throw new InvalidOperationException();
            Write(op, key, check, expected);
        }
        var timer = Stopwatch.StartNew();
        do {
            var result = Read(check);
            bool matches = op == "watch" ? result != expected : op == "read" || result == expected;
            if (result != null && matches) return result;
            Thread.Sleep(40);
        } while (timer.ElapsedMilliseconds < 4000);
        throw new TimeoutException();
    }

    static int Main() {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        try {
            var binding = json.Deserialize<string[]>(Console.ReadLine());
            pid = Int32.Parse(binding[0]);
            title = binding[1];
            if (pid <= 0 || String.IsNullOrWhiteSpace(title)) return 1;
            window = Locate();
            string line;
            while ((line = Console.ReadLine()) != null) {
                Console.WriteLine(json.Serialize(Run(json.Deserialize<string[]>(line))));
            }
            return 0;
        } catch (Exception) { return 1; }
    }
}
