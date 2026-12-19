using System;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;

partial class Uia {
    static AutomationElement Active(string key) {
        var el = Control(Locate(),key);
        if (el == null || !el.Current.IsEnabled) throw new InvalidOperationException();
        return el;
    }

    static double Position(ScrollPattern scroll, bool horizontal) {
        var pos = horizontal ? scroll.Current.HorizontalScrollPercent : scroll.Current.VerticalScrollPercent;
        if (!(pos >= 0 && pos <= 100)) throw new InvalidOperationException();
        return pos;
    }

    // Page and boundary keys are semantic operations on this control's viewport.
    // Never focus the window or send input to the global keyboard queue.
    static Func<AutomationElement, bool> Move(AutomationElement el, string op, string direction) {
        bool horizontal = direction == "left" || direction == "right";
        bool forward = direction == "right" || direction == "down" || direction == "PageDown" || direction == "End";
        bool boundary = direction == "Home" || direction == "End";
        var scroll = (ScrollPattern)el.GetCurrentPattern(ScrollPattern.Pattern);
        double before = Position(scroll,horizontal);
        int end = forward ? 100 : 0;
        if (before == end) throw new InvalidOperationException();
        if (boundary) scroll.SetScrollPercent(ScrollPattern.NoScroll,end);
        else {
            var amount = op == "scroll" ?
                (forward ? ScrollAmount.SmallIncrement : ScrollAmount.SmallDecrement) :
                (forward ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement);
            scroll.Scroll(horizontal ? amount : ScrollAmount.NoAmount,horizontal ? ScrollAmount.NoAmount : amount);
        }
        return current => {
            var value = Position((ScrollPattern)current.GetCurrentPattern(ScrollPattern.Pattern),horizontal);
            return boundary ? value == end : forward ? value > before : value < before;
        };
    }

    static Func<AutomationElement, bool> Change(AutomationElement el, string op, string value) {
        if (op == "select" && value == "") {
            var selection = (SelectionItemPattern)el.GetCurrentPattern(SelectionItemPattern.Pattern);
            if (selection.Current.IsSelected) throw new InvalidOperationException();
            selection.Select();
            return item => ((SelectionItemPattern)item.GetCurrentPattern(SelectionItemPattern.Pattern)).Current.IsSelected;
        }
        if (op == "toggle" && (value == "on" || value == "off") && el.Current.ControlType == ControlType.CheckBox) {
            var box = (TogglePattern)el.GetCurrentPattern(TogglePattern.Pattern);
            var expected = value == "on" ? ToggleState.On : ToggleState.Off;
            var before = box.Current.ToggleState;
            if (before == ToggleState.Indeterminate || before == expected) throw new InvalidOperationException();
            box.Toggle();
            return item => ((TogglePattern)item.GetCurrentPattern(TogglePattern.Pattern)).Current.ToggleState == expected;
        }
        if ((op == "scroll" && (value == "left" || value == "right" || value == "up" || value == "down")) ||
            (op == "navigate" && (value == "PageUp" || value == "PageDown" || value == "Home" || value == "End")))
            return Move(el,op,value);
        throw new InvalidOperationException();
    }

    static string ControlAction(string op, string key, string value) {
        Active(key);
        Console.WriteLine("ready");
        if (Console.ReadLine() != "commit") throw new InvalidOperationException();
        var verify = Change(Active(key),op,value);
        var timer = Stopwatch.StartNew();
        do {
            if (verify(Active(key))) return op == "select" ? "selected" : value;
            Thread.Sleep(40);
        } while (timer.ElapsedMilliseconds < 4000);
        throw new TimeoutException();
    }
}
