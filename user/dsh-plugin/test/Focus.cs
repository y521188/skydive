using System;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;

// Record UIA focus requests without passing them on to the desktop.
class FocusProbe {
    class Edit : TextBox {
        protected override AutomationPeer OnCreateAutomationPeer() { return new Peer(this); }
        class Peer : TextBoxAutomationPeer {
            public Peer(Edit edit) : base(edit) {}
            protected override void SetFocusCore() { Console.WriteLine("edit-focus"); }
        }
    }
    class Save : Button {
        protected override AutomationPeer OnCreateAutomationPeer() { return new Peer(this); }
        class Peer : ButtonAutomationPeer {
            public Peer(Save save) : base(save) {}
            protected override void SetFocusCore() { Console.WriteLine("save-focus"); }
        }
    }

    [STAThread]
    static void Main(string[] args) {
        var panel = new StackPanel();
        var window = new Window { Title = args[0], Width = 230, Height = 130,
            Content = panel, ShowActivated = false };
        var topic = new Edit();
        var save = new Save { Content = "Save" };
        var state = new TextBlock { Text = "pending" };
        AutomationProperties.SetAutomationId(topic, "topic");
        AutomationProperties.SetAutomationId(save, "save");
        AutomationProperties.SetAutomationId(state, "state");
        panel.Children.Add(topic);
        panel.Children.Add(save);
        panel.Children.Add(state);
        window.Activated += delegate { Console.WriteLine("active"); };
        window.GotKeyboardFocus += delegate { Console.WriteLine("focus"); };
        topic.TextChanged += delegate { Console.WriteLine("changed"); };
        save.Click += delegate {
            Console.WriteLine(topic.Text == "A42" ? "saved" : "wrong");
            state.Text = "done";
        };
        window.ContentRendered += delegate { Console.WriteLine("ready"); };
        window.ShowDialog();
    }
}
