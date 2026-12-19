using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Threading;

// Keep the same controls and lifecycle as window.ps1 used by the DSH host tests.
class TestWindow {
    static void Add(StackPanel panel, FrameworkElement control, string id) {
        AutomationProperties.SetAutomationId(control, id);
        panel.Children.Add(control);
    }

    [STAThread]
    static void Main(string[] args) {
        int pid = Process.GetCurrentProcess().Id;
        bool second = Array.IndexOf(args, "-SecondField") >= 0;
        var panel = new StackPanel();
        var window = new Window {
            Title = args.Length > 0 && args[0] != "-SecondField" ? args[0] : "Skydive test " + pid,
            Width = 340, Height = 180, ShowActivated = false, Content = panel
        };
        if (Array.IndexOf(args, "-DifferentName") >= 0)
            AutomationProperties.SetName(window, window.Title + " accessible");
        var topic = new TextBox();
        var save = new Button { Content = "Save" };
        var state = new TextBlock { Text = "pending" };
        Add(panel, new PasswordBox(), "hiddenSecret");
        Add(panel, topic, "topic");
        Add(panel, save, "save");
        Add(panel, state, "state");
        if (Array.IndexOf(args,"-ReadOnlyField") >= 0)
            Add(panel, new TextBox { Text = "fixed", IsReadOnly = true }, "locked");
        if (Array.IndexOf(args,"-Grid") >= 0 || Array.IndexOf(args,"-Overflow") >= 0) {
            var grid = new System.Windows.Controls.Primitives.UniformGrid { Columns = 8 };
            panel.Children.Add(grid);
            window.Height = 540;
            int count = Array.IndexOf(args,"-Overflow") >= 0 ? 144 : 32;
            for (int i=0; i<count; i++) {
                var label = new TextBlock { Text = "v"+i };
                AutomationProperties.SetAutomationId(label,"cell"+i);
                grid.Children.Add(label);
            }
        }
        if (second) Add(panel, new TextBox(), "extra");
        if (Array.IndexOf(args,"-Actions") >= 0) {
            window.Height = 420;
            var list = new ListBox { Height = 70 };
            var option = new ListBoxItem { Content = "Orange" };
            AutomationProperties.SetAutomationId(option,"orange");
            list.Items.Add(option);
            list.SelectionChanged += delegate { Console.WriteLine("selected"); };
            Add(panel,list,"list");
            var flag = new CheckBox { Content = "Flag" };
            flag.Checked += delegate { Console.WriteLine("on"); };
            flag.Unchecked += delegate { Console.WriteLine("off"); };
            Add(panel,flag,"flag");
            if (Array.IndexOf(args,"-RejectChange") >= 0)
                flag.Checked += delegate { flag.IsChecked = false; };
            foreach (string id in new[] {"area","page"}) {
                var area = new ScrollViewer { Height = 60, Content = new Border {Height=500,Width=900},
                    HorizontalScrollBarVisibility = ScrollBarVisibility.Visible };
                area.ScrollChanged += delegate {
                    if (area.VerticalOffset > 0) Console.WriteLine(id + (area.VerticalOffset == area.ScrollableHeight ? "-end" : "-moved"));
                    if (area.HorizontalOffset > 0) Console.WriteLine(id + "-right");
                };
                Add(panel,area,id);
            }
        }
        save.Click += delegate { state.Text = "saved " + topic.Text; };

        var nested = new TextBox { Text = "owned" };
        AutomationProperties.SetAutomationId(nested, "nested");
        var dialog = new Window {
            Title = "Owned " + pid, Width = 120, Height = 80, ShowActivated = false, Content = nested
        };
        window.ContentRendered += delegate {
            dialog.Owner = window;
            dialog.Show();
            Console.WriteLine("ready");
        };
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
        timer.Tick += delegate { window.Close(); };
        timer.Start();
        window.ShowDialog();
    }
}
