using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;

class Printed : Form {
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void OnPaint(PaintEventArgs e) {
        using (var font=new Font("Arial",32,FontStyle.Bold,GraphicsUnit.Pixel)) {
            e.Graphics.DrawString("OUTSIDE",font,Brushes.Black,10,10);
            e.Graphics.DrawString("HELLO 425",font,Brushes.Black,100,100);
        }
    }
    [STAThread] static void Main() {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        var form=new Printed {Text="Print test "+System.Diagnostics.Process.GetCurrentProcess().Id,
            BackColor=Color.White, ClientSize=new Size(420,200), AutoScaleMode=AutoScaleMode.None};
        form.Shown+=delegate {Console.WriteLine("ready");};
        var timer=new Timer {Interval=30000};
        timer.Tick+=delegate {form.Close();};
        timer.Start();
        Application.Run(form);
    }
}
