using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

partial class Uia {
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
    [DllImport("gdi32.dll")] static extern bool SetViewportOrgEx(IntPtr dc, int x, int y, IntPtr old);

    static void VerifyClient(int width, int height) {
        Locate();
        Rectangle client;
        if (!GetClientRect(boundHandle,out client) || client != new Rectangle(0,0,width,height))
            throw new InvalidOperationException();
    }

    // A private region-sized surface only. No screen DC or fallback path.
    static byte[] Render(Rectangle area) {
        using (var bitmap = new Bitmap(area.Width,area.Height,PixelFormat.Format32bppRgb)) {
            using (var graphics = Graphics.FromImage(bitmap)) {
                graphics.Clear(Color.White);
                var dc = graphics.GetHdc();
                try {
                    if (!SetViewportOrgEx(dc,-area.X,-area.Y,IntPtr.Zero) || !PrintWindow(boundHandle,dc,1))
                        throw new InvalidOperationException();
                } finally { graphics.ReleaseHdc(dc); }
            }
            var bytes = new byte[area.Width*area.Height*4];
            var data = bitmap.LockBits(new Rectangle(Point.Empty,area.Size),ImageLockMode.ReadOnly,bitmap.PixelFormat);
            try {
                if (data.Stride != area.Width*4) throw new InvalidOperationException();
                Marshal.Copy(data.Scan0,bytes,0,bytes.Length);
            } finally { bitmap.UnlockBits(data); }
            return bytes;
        }
    }

    static int Recognize(string[] binding) {
        if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) return 1;
        var values = json.Deserialize<int[]>(binding[7]);
        if (values.Length != 6) return 1;
        int width=values[0], height=values[1];
        var rect = new Rectangle(values[2],values[3],values[4],values[5]);
        if (width < 1 || width > 16384 || height < 1 || height > 16384 ||
            rect.Width < 40 || rect.Width > 1024 || rect.Height < 40 || rect.Height > 512 ||
            rect.X < 0 || rect.X > width-rect.Width || rect.Y < 0 || rect.Y > height-rect.Height) return 1;
        var engine = OcrEngine.TryCreateFromLanguage(new Language(binding[3]));
        if (engine == null) return 1;
        binding[3]="run";
        binding[7]="[]";
        SelectBinding(binding);
        executable=binding[1];
        title=binding[2];
        BindClient();
        window=Locate();
        pid=window.CurrentProcessId;
        VerifyClient(width,height);
        var bytes=Render(rect);
        try {
            VerifyClient(width,height);
            using (var image=SoftwareBitmap.CreateCopyFromBuffer(bytes.AsBuffer(),BitmapPixelFormat.Bgra8,
                rect.Width,rect.Height,BitmapAlphaMode.Ignore)) {
                var result=engine.RecognizeAsync(image).AsTask().GetAwaiter().GetResult();
                if (String.IsNullOrWhiteSpace(result.Text) || result.Text.Length>2048) return 1;
                VerifyClient(width,height);
                Console.WriteLine(json.Serialize(new { untrustedText=result.Text }));
            }
        } finally { Array.Clear(bytes,0,bytes.Length); }
        return 0;
    }
}
