using System;
using System.Diagnostics;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Automation;

partial class Uia {
    // UIAutomationClient.h, only the IUnknown interfaces and slots used here.
    // The managed UIA client automatically focuses controls before dispatch.
    // Keep control lookup and dispatch on one native client. Searching with
    // the managed API first can re-enable focus on that provider.
    [ComImport, Guid("e22ad333-b25f-460c-83d0-0581107395c9")]
    class CUIAutomation8 {}

    [ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomation2 {
        [return: MarshalAs(UnmanagedType.Bool)]
        bool CompareElements(IUIAutomationElement a, IUIAutomationElement b);
        void _VtblGap1_1();
        IUIAutomationElement GetRootElement();
        IUIAutomationElement ElementFromHandle(IntPtr handle);
        void _VtblGap2_7();
        IUIAutomationTreeWalker get_ControlViewWalker();
        void _VtblGap3_1();
        IUIAutomationTreeWalker get_RawViewWalker();
        void _VtblGap4_3();
        IUIAutomationCacheRequest CreateCacheRequest();
        void _VtblGap5_2();
        IUIAutomationCondition CreatePropertyCondition(int property, object value);
        void _VtblGap6_34();
        int get_AutoSetFocus();
        void put_AutoSetFocus(int enabled);
    }

    [ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationCondition {}

    [ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationCacheRequest {
        void AddProperty(int id);
        void _VtblGap1_3();
        void put_TreeScope(TreeScope scope);
    }

    [ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationTreeWalker {
        IUIAutomationElement GetParentElement(IUIAutomationElement el);
        void _VtblGap1_6();
        IUIAutomationElement GetFirstChildElementBuildCache(IUIAutomationElement el, IUIAutomationCacheRequest request);
        void _VtblGap2_1();
        IUIAutomationElement GetNextSiblingElementBuildCache(IUIAutomationElement el, IUIAutomationCacheRequest request);
    }

    [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationElement {
        void _VtblGap1_3();
        IUIAutomationElementArray FindAll(TreeScope scope, IUIAutomationCondition condition);
        void _VtblGap2_5();
        object GetCachedPropertyValue(int property);
        void _VtblGap3_3();
        [return: MarshalAs(UnmanagedType.IUnknown)]
        object GetCurrentPattern(int pattern);
        void _VtblGap4_3();
        int CurrentProcessId { get; }
        int CurrentControlType { get; }
        void _VtblGap5_1();
        string CurrentName { [return: MarshalAs(UnmanagedType.BStr)] get; }
        void _VtblGap6_4();
        bool CurrentIsEnabled { [return: MarshalAs(UnmanagedType.Bool)] get; }
        string CurrentAutomationId { [return: MarshalAs(UnmanagedType.BStr)] get; }
        string CurrentClassName { [return: MarshalAs(UnmanagedType.BStr)] get; }
        void _VtblGap7_4();
        bool CurrentIsPassword { [return: MarshalAs(UnmanagedType.Bool)] get; }
        IntPtr CurrentNativeWindowHandle { get; }
        void _VtblGap8_1();
        bool CurrentIsOffscreen { [return: MarshalAs(UnmanagedType.Bool)] get; }
    }

    [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationElementArray {
        int get_Length();
        IUIAutomationElement GetElement(int index);
    }

    [ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationInvokePattern { void Invoke(); }

    [ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationValuePattern {
        void SetValue([MarshalAs(UnmanagedType.BStr)] string value);
        string CurrentValue { [return: MarshalAs(UnmanagedType.BStr)] get; }
        int get_CurrentIsReadOnly();
    }

    [ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationSelectionItemPattern {
        void Select();
        void _VtblGap1_2();
        bool CurrentIsSelected { [return: MarshalAs(UnmanagedType.Bool)] get; }
    }

    [ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationTogglePattern {
        void Toggle();
        ToggleState CurrentToggleState { get; }
    }

    [ComImport, Guid("88f4d42a-e881-459d-a77c-73bbbb7e02dc"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationScrollPattern {
        void Scroll(ScrollAmount horizontal, ScrollAmount vertical);
        void SetScrollPercent(double horizontal, double vertical);
        double CurrentHorizontalScrollPercent { get; }
        double CurrentVerticalScrollPercent { get; }
    }

    static IUIAutomation2 client;
    static void BindClient() {
        // LookupById requires the managed control-type registry to be initialized.
        System.Runtime.CompilerServices.RuntimeHelpers.RunClassConstructor(typeof(ControlType).TypeHandle);
        client = (IUIAutomation2)new CUIAutomation8();
        client.put_AutoSetFocus(0);
        if (client.get_AutoSetFocus() != 0) throw new InvalidOperationException();
    }

    static T ActionPattern<T>(IUIAutomationElement el, AutomationPattern pattern) where T : class {
        var result = el.GetCurrentPattern(pattern.Id) as T;
        if (result == null || client.get_AutoSetFocus() != 0) throw new InvalidOperationException();
        return result;
    }

    static IUIAutomationElement Active(string key) {
        var el = Control(Locate(),key);
        if (el == null || !el.CurrentIsEnabled) throw new InvalidOperationException();
        return el;
    }

    static double Position(IUIAutomationScrollPattern scroll, bool horizontal) {
        var pos = horizontal ? scroll.CurrentHorizontalScrollPercent : scroll.CurrentVerticalScrollPercent;
        if (!(pos >= 0 && pos <= 100)) throw new InvalidOperationException();
        return pos;
    }

    // Page and boundary keys are semantic operations on this control's viewport.
    // Never focus the window or send input to the global keyboard queue.
    static Func<IUIAutomationElement, bool> Move(IUIAutomationElement el, string op, string direction) {
        bool horizontal = direction == "left" || direction == "right";
        bool forward = direction == "right" || direction == "down" || direction == "PageDown" || direction == "End";
        bool boundary = direction == "Home" || direction == "End";
        var scroll = ActionPattern<IUIAutomationScrollPattern>(el,ScrollPattern.Pattern);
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
            var value = Position(ActionPattern<IUIAutomationScrollPattern>(current,ScrollPattern.Pattern),horizontal);
            return boundary ? value == end : forward ? value > before : value < before;
        };
    }

    static Func<IUIAutomationElement, bool> Change(IUIAutomationElement el, string op, string value) {
        if (op == "select" && value == "") {
            var selection = ActionPattern<IUIAutomationSelectionItemPattern>(el,SelectionItemPattern.Pattern);
            if (selection.CurrentIsSelected) throw new InvalidOperationException();
            selection.Select();
            return item => (ActionPattern<IUIAutomationSelectionItemPattern>(item,SelectionItemPattern.Pattern)).CurrentIsSelected;
        }
        if (op == "toggle" && (value == "on" || value == "off") && el.CurrentControlType == ControlType.CheckBox.Id) {
            var box = ActionPattern<IUIAutomationTogglePattern>(el,TogglePattern.Pattern);
            var expected = value == "on" ? ToggleState.On : ToggleState.Off;
            var before = box.CurrentToggleState;
            if (before == ToggleState.Indeterminate || before == expected) throw new InvalidOperationException();
            box.Toggle();
            return item => (ActionPattern<IUIAutomationTogglePattern>(item,TogglePattern.Pattern)).CurrentToggleState == expected;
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
