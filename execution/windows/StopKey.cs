using System;
using System.Runtime.InteropServices;
using System.Threading;

class StopKey {
    [DllImport("user32.dll")]
    static extern bool RegisterHotKey(IntPtr handle, int id, uint modifiers, uint key);
    [DllImport("user32.dll")]
    static extern bool UnregisterHotKey(IntPtr handle, int id);
    [DllImport("user32.dll")]
    static extern int GetMessage(out Message msg, IntPtr window, uint min, uint max);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    static extern bool PostThreadMessage(uint thread, uint id, UIntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)]
    struct Message {
        public IntPtr hwnd;
        public uint id;
        public UIntPtr w;
        public IntPtr l;
        public uint time;
        public int x, y;
        public uint extra;
    }

    static int Main() {
        // MOD_NOREPEAT | MOD_CONTROL | MOD_ALT, VK_F9
        if (!RegisterHotKey(IntPtr.Zero, 1, 0x4003, 0x78)) return 1;
        try {
            uint thread = GetCurrentThreadId();
            var reader = new Thread(() => {
                Console.ReadLine();
                PostThreadMessage(thread, 0x12, UIntPtr.Zero, IntPtr.Zero);
            });
            reader.IsBackground = true;
            reader.Start();
            Console.WriteLine("ready");
            Message msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
                if (msg.id != 0x312 || msg.w.ToUInt32() != 1) continue;
                Console.WriteLine("stop");
                return 0;
            }
            return 0;
        } finally {
            UnregisterHotKey(IntPtr.Zero, 1);
        }
    }
}
