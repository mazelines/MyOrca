using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
using System.Windows.Forms;

// Transient, owned tool window. Its window region contains ONLY the handles.
// No hooks, simulated input, screen capture, or modifications to Orca's ordering.
public sealed class ProjectHandles : Form {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);

    sealed class OwnerWindow : IWin32Window {
        public IntPtr Handle { get; set; }
    }
    sealed class Row {
        public string Key, Name;
        public Rectangle Box;
    }
    readonly Dictionary<string,string> names = new Dictionary<string,string>();
    readonly List<Row> rows = new List<Row>();
    readonly Timer timer = new Timer { Interval = 400 };
    readonly DateTime deadline = DateTime.UtcNow.AddSeconds(60);
    readonly AutomationElement host;
    readonly IntPtr hwnd;
    readonly string marker;
    Rectangle target, badge;
    Row active;
    int lastCount = -1;
    bool ended;

    static void Report(string value) {
        Console.WriteLine(value);
        Console.Out.Flush();
    }
    static Rectangle Rect(AutomationElement e) {
        if (e == null || e.Current.IsOffscreen) return Rectangle.Empty;
        var b = e.Current.BoundingRectangle;
        if (b.IsEmpty) return Rectangle.Empty;
        return Rectangle.Round(new RectangleF((float)b.X,(float)b.Y,(float)b.Width,(float)b.Height));
    }
    static Condition ByType(ControlType type) {
        return new PropertyCondition(AutomationElement.ControlTypeProperty,type);
    }
    static bool Header(AutomationElement element) {
        return element.Current.AutomationId.StartsWith("worktree-list-option-project%3A", StringComparison.OrdinalIgnoreCase);
    }

    ProjectHandles(IntPtr owner, AutomationElement root, string markerId) {
        hwnd = owner;
        host = root;
        marker = markerId;
        string line;
        while (!String.IsNullOrEmpty(line = Console.ReadLine())) {
            string[] pair = line.Split('\t');
            if (pair.Length != 2) continue;
            string name = Encoding.UTF8.GetString(Convert.FromBase64String(pair[1]));
            // Two identical labels cannot establish a unique source.
            names[name] = names.ContainsKey(name) ? null : pair[0];
        }
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        BackColor = Color.FromArgb(22, 60, 57);
        Cursor = Cursors.Hand;
        KeyPreview = true;
        timer.Tick += delegate {
            try {
                if (DateTime.UtcNow > deadline || IsIconic(hwnd) ||
                    (GetForegroundWindow() != hwnd && GetForegroundWindow() != Handle)) {
                    Finish("cancel"); return;
                }
                if (active == null && !MeasureRows()) Finish("cancel");
            } catch { Finish("cancel"); }
        };
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var cp = base.CreateParams; cp.ExStyle |= 0x80; return cp; } // WS_EX_TOOLWINDOW
    }
    Rectangle DropZone() {
        var destination = host.FindFirst(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.AutomationIdProperty, marker));
        return Rectangle.Intersect(Rect(host), Rect(destination));
    }
    bool MeasureRows() {
        target = DropZone();
        if (target.Width < 10 || target.Height < 10) return false;
        AutomationElement sidebar = null;
        foreach (AutomationElement list in host.FindAll(TreeScope.Descendants, ByType(ControlType.List))) {
            if ((list.Current.ClassName ?? "").Contains("worktree-sidebar-scrollbar")) {
                sidebar = list; break;
            }
        }
        if (sidebar == null) return false;
        var clip = Rect(sidebar);
        if (clip.Width < 30 || clip.Height < 30) return false;
        var bounds = Rect(host);
        rows.Clear();
        foreach (AutomationElement el in sidebar.FindAll(TreeScope.Descendants, ByType(ControlType.Button))) {
            if (!Header(el)) continue;
            var box = Rect(el);
            if (box.Height < 16 || box.Top < clip.Top || box.Bottom > clip.Bottom || box.Left < clip.Left) continue;
            string label = el.Current.Name ?? "", name = "";
            foreach (string candidate in names.Keys) {
                if (candidate.Length > name.Length && (label == candidate ||
                        label.StartsWith(candidate + " ",StringComparison.Ordinal))) name = candidate;
            }
            if (name == "" || names[name] == null) continue;
            int size = Math.Min(40,box.Height-4);
            rows.Add(new Row { Key=names[name], Name=name, Box=new Rectangle(
                box.Left-bounds.Left+2,box.Top-bounds.Top+(box.Height-size)/2,size,size) });
        }
        if(bounds!=Bounds) Bounds=bounds;
        RebuildRegion();
        if (lastCount != rows.Count) {
            lastCount = rows.Count;
            Report("ready " + rows.Count);
        }
        return true;
    }
    void RebuildRegion() {
        var region = new Region();
        region.MakeEmpty();
        foreach(var r in rows) region.Union(r.Box);
        if(active!=null) region.Union(badge);
        Region = region;
        Invalidate();
    }
    protected override void OnPaint(PaintEventArgs e) {
        using(var brush = new SolidBrush(Color.FromArgb(106,240,206))) {
            foreach(var r in rows) {
                var b = r.Box;
                int unit = Math.Max(2,b.Width/9);
                e.Graphics.DrawRectangle(Pens.MediumAquamarine,b.Left,b.Top,b.Width-1,b.Height-1);
                for(int i=-1;i<=1;i++)
                    for(int j=-1;j<=1;j+=2)
                        e.Graphics.FillEllipse(brush,b.Left+b.Width/2+j*unit-unit/2,b.Top+b.Height/2+2*i*unit-unit/2,unit,unit);
            }
        }
        if(active!=null) {
            e.Graphics.FillRectangle(Brushes.Aquamarine,badge);
            TextRenderer.DrawText(e.Graphics,active.Name,SystemFonts.MessageBoxFont,badge,Color.Black,
                TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix|TextFormatFlags.VerticalCenter|TextFormatFlags.HorizontalCenter);
        }
    }
    protected override void OnMouseDown(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left) { Finish("cancel"); return; }
        var row = rows.Find(r=>r.Box.Contains(e.Location));
        if(row == null) return;
        try {
            // Recheck after scroll and before picking up a project.
            if(!MeasureRows() || !rows.Exists(r=>r.Key==row.Key && r.Box.Contains(e.Location))) return;
            active=row;
            Capture=true;
            Cursor=Cursors.SizeAll;
            Report("drag " + active.Key);
        } catch { Finish("cancel"); }
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        if(active==null || !Capture) return;
        badge=new Rectangle(e.X+15,e.Y+15,190,34);
        RebuildRegion();
    }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(active==null) return;
        try {
            var p=PointToScreen(e.Location);
            if(e.Button==MouseButtons.Left && DropZone().Contains(p)) {
                Finish("drop " + active.Key);
                return;
            }
            active=null;
            Cursor=Cursors.Hand;
            Report("ready " + rows.Count);
            RebuildRegion();
        } catch { Finish("cancel"); }
    }
    protected override void OnMouseCaptureChanged(EventArgs e) {
        if (!Capture && active!=null && !ended) Finish("cancel");
    }
    protected override void OnKeyDown(KeyEventArgs e) {
        if(e.KeyCode==Keys.Escape) Finish("cancel");
    }
    void Finish(string result) {
        if (ended) return;
        ended=true;
        timer.Stop();
        Report(result);
        Close();
    }
    public static void Run() {
        string token=Console.ReadLine();
        if(String.IsNullOrEmpty(token) || token.Length!=32) return;
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) {}
        var owner = GetForegroundWindow();
        var root = AutomationElement.FromHandle(owner);
        using(var process = System.Diagnostics.Process.GetProcessById(root.Current.ProcessId)) {
            if (!String.Equals(process.ProcessName,"Orca",StringComparison.OrdinalIgnoreCase)) {
                Report("outside"); return;
            }
        }
        using(var overlay = new ProjectHandles(owner,root,"agoal-drop-"+token)) {
            if (!overlay.MeasureRows()) { Report("missing"); return; }
            overlay.Show(new OwnerWindow { Handle=owner });
            overlay.timer.Start();
            overlay.FormClosed += delegate { Application.ExitThread(); };
            Application.Run();
            overlay.timer.Dispose();
        }
    }
}
