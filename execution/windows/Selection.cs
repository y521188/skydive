using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

partial class Uia {
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int bytes);

    static bool Selectable(IntPtr hwnd) {
        int cloaked;
        return IsWindowVisible(hwnd) && !IsIconic(hwnd) && GetWindow(hwnd, 4) == IntPtr.Zero &&
            DwmGetWindowAttribute(hwnd, 14, out cloaked, 4) == 0 && cloaked == 0;
    }

    // Local interactive setup only. No plugin tool calls this entry point.
    static int Choices(string[] args) {
        if (args.Length > 2) return 1;
        int filter = args.Length == 2 ? Int32.Parse(args[1]) : 0;
        if (args.Length == 2 && filter <= 0) return 1;
        var rows = new List<object>();
        bool complete = EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            try {
                int owner = Owner(hwnd);
                if ((filter != 0 && owner != filter) || !Selectable(hwnd)) return true;
                var buf = new StringBuilder(514);
                int length = GetWindowText(hwnd, buf, buf.Capacity);
                if (length < 1 || length > 512) return true;
                using (var p = Process.GetProcessById(owner)) {
                    rows.Add(new { pid = owner, handle = hwnd.ToInt32(),
                        started = p.StartTime.ToFileTimeUtc().ToString(),
                        executable = p.MainModule.FileName, title = buf.ToString() });
                }
            } catch (InvalidOperationException) { } // destroyed while enumerating
            catch (ArgumentException) { }
            catch (System.ComponentModel.Win32Exception) { } // inaccessible
            return true;
        }, IntPtr.Zero);
        if (!complete) return 1;
        Console.WriteLine(json.Serialize(rows));
        return 0;
    }

    static int selectedPid;
    static IntPtr selectedHandle;
    static long selectedStart;
    static Dictionary<string, string[]> refs;

    static string[] SelectBinding(string[] args) {
        if (args.Length != 8 || (args[3] != "inspect" && args[3] != "discover" && args[3] != "run"))
            throw new InvalidOperationException();
        selectedPid = Int32.Parse(args[4]);
        selectedHandle = new IntPtr(Int32.Parse(args[5]));
        selectedStart = Int64.Parse(args[6]);
        if (selectedPid <= 0 || selectedHandle == IntPtr.Zero || selectedStart <= 0)
            throw new InvalidOperationException();
        nativeTitle = true;
        if (args[3] != "inspect") {
            refs = new Dictionary<string, string[]>();
            var ids = new HashSet<string>();
            foreach (var row in json.Deserialize<string[][]>(args[7])) {
                if (row.Length != 3 || String.IsNullOrEmpty(row[0]) || !ids.Add(row[0]) || ids.Count > 128)
                    throw new InvalidOperationException();
                refs.Add("E" + ids.Count, row);
            }
        }
        return new[] {args[1], args[2], args[3] == "run" ? "run" : "discover"};
    }

    static void VerifySelection(IntPtr hwnd, int owner) {
        if (selectedPid == 0) return;
        if (hwnd != selectedHandle || owner != selectedPid || !Selectable(hwnd))
            throw new InvalidOperationException();
        using (var p = Process.GetProcessById(owner)) {
            if (p.StartTime.ToFileTimeUtc() != selectedStart) throw new InvalidOperationException();
        }
    }

    static void DescribeSelection() {
        var controls = new List<object>();
        foreach (string key in refs.Keys) {
            var el = Control(window, key);
            if (el == null) throw new InvalidOperationException();
            var info = el.Current;
            string name = info.Name;
            if (name.Length > 160) throw new InvalidOperationException();
            controls.Add(new { id = key, name, type = info.ControlType.ProgrammaticName });
        }
        Locate();
        Console.WriteLine(json.Serialize(new { controls, truncated = false }));
    }
}
