$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$csharpSource = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public static class VtWin32 {
    public delegate void WinEventDelegate(
        IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
        int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

    public delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

    public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
    public const uint EVENT_OBJECT_FOCUS = 0x8005;
    public const uint EVENT_SYSTEM_SCROLLINGEND = 0x0013;
    public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    public const uint WINEVENT_SKIPOWNPROCESS = 0x0002;

    private const int WH_MOUSE_LL = 14;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_MOUSEWHEEL = 0x020A;

    [DllImport("user32.dll")]
    public static extern IntPtr SetWinEventHook(
        uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
        WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public MOUSEINPUT mi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const ushort VK_CONTROL = 0x11;
    private const ushort VK_SHIFT = 0x10;
    private const ushort VK_MENU = 0x12;
    private const ushort VK_LWIN = 0x5B;
    private const ushort VK_RWIN = 0x5C;
    private const ushort VK_SPACE = 0x20;
    private const ushort VK_A = 0x41;
    private const ushort VK_C = 0x43;
    private const ushort VK_V = 0x56;
    private const ushort VK_T = 0x54;
    private const ushort VK_O = 0x4F;

    private static readonly object StdoutLock = new object();
    private static IntPtr _fgHook = IntPtr.Zero;
    private static IntPtr _focusHook = IntPtr.Zero;
    private static IntPtr _mouseHook = IntPtr.Zero;
    private static WinEventDelegate _winEventDelegate;
    private static LowLevelMouseProc _mouseDelegate;
    private static Control _uiInvoker;
    private static int _hostPid = 0;

    private static POINT _mouseDownPt;
    private static bool _mouseIsDown = false;
    private static long _lastClickTicks = 0;
    private static POINT _lastClickPt;
    private static int _clickStreak = 0;

    public static void SetHostPid(int pid) {
        _hostPid = pid;
    }

    public static void EnablePerMonitorDpi() {
        try {
            SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    public static void EmitJson(string json) {
        lock (StdoutLock) {
            Console.WriteLine(json);
            Console.Out.Flush();
        }
    }

    public static string EscapeJson(string s) {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(s.Length + 8);
        foreach (char c in s) {
            switch (c) {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\r': sb.Append("\\r"); break;
                case '\n': sb.Append("\\n"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static string GetProcessNameForHwnd(IntPtr hwnd, out uint pid) {
        pid = 0;
        if (hwnd == IntPtr.Zero) return "";
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0) return "";
        try {
            using (var p = Process.GetProcessById((int)pid)) {
                return p.ProcessName + ".exe";
            }
        } catch {
            return "";
        }
    }

    public static void EmitForeground(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return;
        uint pid;
        string procName = GetProcessNameForHwnd(hwnd, out pid);
        if (_hostPid > 0 && pid == (uint)_hostPid) return;
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        EmitJson("{\"type\":\"fg\",\"pid\":" + pid +
            ",\"hwnd\":" + hwnd.ToInt64() +
            ",\"process\":\"" + EscapeJson(procName) +
            "\",\"title\":\"" + EscapeJson(sb.ToString()) + "\"}");
    }

    public class FocusSnapshot {
        public long hwnd;
        public uint pid;
        public string process = "";
        public bool isEditable;
        public bool isPassword;
        public string selectedText = "";
        public int x;
        public int y;
        public int w;
        public int h;
    }

    private static bool TryGetEditableInfo(AutomationElement el, out bool isEditable, out bool isPassword, out System.Windows.Rect rect) {
        isEditable = false;
        isPassword = false;
        rect = System.Windows.Rect.Empty;
        if (el == null) return false;

        try {
            var cur = el.Current;
            isPassword = cur.IsPassword;
            if (isPassword) return true;
            if (!cur.IsEnabled) return false;

            var ct = cur.ControlType;
            rect = cur.BoundingRectangle;

            object vpObj;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj)) {
                var vp = vpObj as ValuePattern;
                if (vp != null && !vp.Current.IsReadOnly) {
                    isEditable = (ct == ControlType.Edit || ct == ControlType.Document || ct == ControlType.ComboBox);
                    return true;
                }
                if (vp != null && vp.Current.IsReadOnly) {
                    isEditable = false;
                    return true;
                }
            }

            if (ct == ControlType.Edit) {
                isEditable = true;
                return true;
            }

            if (ct == ControlType.Document) {
                // Rich editors (WhatsApp Desktop, Discord, Slack) expose Document with UIA AriaRole=textbox or TextPattern.
                string ariaRole = "";
                try {
                    var prop = AutomationProperty.LookupById(30101); // UIA_AriaRolePropertyId
                    if (prop != null) ariaRole = (el.GetCurrentPropertyValue(prop) as string) ?? "";
                } catch { }
                if (ariaRole.IndexOf("textbox", StringComparison.OrdinalIgnoreCase) >= 0) {
                    isEditable = true;
                    return true;
                }
            }
        } catch {
            // Element may disappear mid-query.
        }
        return false;
    }

    private static string TryReadUiaSelection(AutomationElement startEl) {
        var el = startEl;
        for (int depth = 0; depth < 5 && el != null; depth++) {
            try {
                object tpObj;
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out tpObj)) {
                    var tp = tpObj as TextPattern;
                    if (tp != null) {
                        var ranges = tp.GetSelection();
                        if (ranges != null && ranges.Length > 0) {
                            var sb = new StringBuilder();
                            foreach (var r in ranges) {
                                string t = r.GetText(-1);
                                if (!string.IsNullOrEmpty(t)) {
                                    if (sb.Length > 0) sb.Append('\n');
                                    sb.Append(t);
                                }
                            }
                            string res = sb.ToString().Trim();
                            if (!string.IsNullOrEmpty(res)) return res;
                        }
                    }
                }
                el = TreeWalker.ControlViewWalker.GetParent(el);
            } catch {
                break;
            }
        }
        return "";
    }

    public static FocusSnapshot InspectFocus(int? ptX = null, int? ptY = null) {
        var snap = new FocusSnapshot();
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return snap;

        uint pid;
        string proc = GetProcessNameForHwnd(fg, out pid);
        if (_hostPid > 0 && pid == (uint)_hostPid) return snap;

        snap.hwnd = fg.ToInt64();
        snap.pid = pid;
        snap.process = proc;

        try {
            AutomationElement focused = AutomationElement.FocusedElement;
            if (focused != null) {
                AutomationElement candidate = focused;
                for (int depth = 0; depth < 3 && candidate != null; depth++) {
                    bool editable, pwd;
                    System.Windows.Rect rect;
                    if (TryGetEditableInfo(candidate, out editable, out pwd, out rect)) {
                        snap.isEditable = editable;
                        snap.isPassword = pwd;
                        if (!rect.IsEmpty && !double.IsInfinity(rect.Width) && rect.Width > 20 && rect.Height > 12) {
                            snap.x = (int)Math.Round(rect.X);
                            snap.y = (int)Math.Round(rect.Y);
                            snap.w = (int)Math.Round(rect.Width);
                            snap.h = (int)Math.Round(rect.Height);
                        }
                        if (editable || pwd) break;
                    }
                    try { candidate = TreeWalker.ControlViewWalker.GetParent(candidate); } catch { break; }
                }
                snap.selectedText = TryReadUiaSelection(focused);
            }

            if (string.IsNullOrEmpty(snap.selectedText) && ptX.HasValue && ptY.HasValue) {
                var ptEl = AutomationElement.FromPoint(new System.Windows.Point(ptX.Value, ptY.Value));
                if (ptEl != null) {
                    snap.selectedText = TryReadUiaSelection(ptEl);
                }
            }
        } catch {
            // UIA can throw ElementNotAvailable or COMException during app transitions.
        }
        return snap;
    }

    public static string FocusSnapshotToJson(string eventType, FocusSnapshot snap, int mx = 0, int my = 0, int dragDist = 0, int clicks = 0) {
        return "{\"type\":\"" + eventType + "\"" +
            ",\"hwnd\":" + snap.hwnd +
            ",\"pid\":" + snap.pid +
            ",\"process\":\"" + EscapeJson(snap.process) + "\"" +
            ",\"isEditable\":" + (snap.isEditable ? "true" : "false") +
            ",\"isPassword\":" + (snap.isPassword ? "true" : "false") +
            ",\"selectedText\":\"" + EscapeJson(snap.selectedText) + "\"" +
            ",\"rect\":{\"x\":" + snap.x + ",\"y\":" + snap.y + ",\"w\":" + snap.w + ",\"h\":" + snap.h + "}" +
            ",\"mouse\":{\"x\":" + mx + ",\"y\":" + my + ",\"drag\":" + dragDist + ",\"clicks\":" + clicks + "}}";
    }

    private static bool AnyModifierDown() {
        int[] keys = { VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN, VK_SPACE, VK_T, VK_O };
        foreach (int vk in keys) {
            if ((GetAsyncKeyState(vk) & 0x8000) != 0) return true;
        }
        return false;
    }

    public static void WaitModifiersReleased(int timeoutMs) {
        int waited = 0;
        while (waited < timeoutMs && AnyModifierDown()) {
            Thread.Sleep(15);
            waited += 15;
        }
        if (waited > 0) Thread.Sleep(25);
    }

    public static bool EnsureForeground(long hwndLong) {
        if (hwndLong <= 0) return true;
        IntPtr target = new IntPtr(hwndLong);
        if (!IsWindow(target)) return false;
        if (GetForegroundWindow() != target) {
            SetForegroundWindow(target);
            Thread.Sleep(35);
        }
        return GetForegroundWindow() == target;
    }

    private static INPUT KeyEvent(ushort vk, bool up) {
        var inp = new INPUT();
        inp.type = INPUT_KEYBOARD;
        inp.U.ki = new KEYBDINPUT {
            wVk = vk,
            dwFlags = up ? KEYEVENTF_KEYUP : 0
        };
        return inp;
    }

    public static void SendCtrlCombo(ushort key, long targetHwnd = 0) {
        WaitModifiersReleased(500);
        if (targetHwnd > 0) EnsureForeground(targetHwnd);
        INPUT[] inputs = {
            KeyEvent(VK_CONTROL, false),
            KeyEvent(key, false),
            KeyEvent(key, true),
            KeyEvent(VK_CONTROL, true)
        };
        SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendCopy(long targetHwnd = 0) { SendCtrlCombo(VK_C, targetHwnd); }
    public static void SendPaste(long targetHwnd = 0) { SendCtrlCombo(VK_V, targetHwnd); }
    public static void SendSelectAllCopy(long targetHwnd = 0) {
        WaitModifiersReleased(500);
        if (targetHwnd > 0) EnsureForeground(targetHwnd);
        INPUT[] selectAll = {
            KeyEvent(VK_CONTROL, false),
            KeyEvent(VK_A, false),
            KeyEvent(VK_A, true),
            KeyEvent(VK_CONTROL, true)
        };
        SendInput((uint)selectAll.Length, selectAll, Marshal.SizeOf(typeof(INPUT)));
        Thread.Sleep(45);
        INPUT[] copy = {
            KeyEvent(VK_CONTROL, false),
            KeyEvent(VK_C, false),
            KeyEvent(VK_C, true),
            KeyEvent(VK_CONTROL, true)
        };
        SendInput((uint)copy.Length, copy, Marshal.SizeOf(typeof(INPUT)));
    }

    public static byte[] CaptureRegionPng(int x, int y, int width, int height) {
        if (width < 4 || height < 4) return new byte[0];
        using (var bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
            using (var g = Graphics.FromImage(bmp)) {
                g.CopyFromScreen(x, y, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
            }
            using (var ms = new MemoryStream()) {
                bmp.Save(ms, ImageFormat.Png);
                return ms.ToArray();
            }
        }
    }

    private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int msg = wParam.ToInt32();
            var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
            if (msg == WM_LBUTTONDOWN) {
                _mouseDownPt = info.pt;
                _mouseIsDown = true;
                long now = Environment.TickCount;
                if (now - _lastClickTicks <= 480 && Math.Abs(info.pt.x - _lastClickPt.x) <= 6 && Math.Abs(info.pt.y - _lastClickPt.y) <= 6) {
                    _clickStreak = Math.Min(_clickStreak + 1, 3);
                } else {
                    _clickStreak = 1;
                }
                _lastClickTicks = now;
                _lastClickPt = info.pt;
                var inv = _uiInvoker;
                if (inv != null && inv.IsHandleCreated) {
                    int px = info.pt.x, py = info.pt.y;
                    inv.BeginInvoke((Action)(() => {
                        EmitJson("{\"type\":\"mousedown\",\"x\":" + px + ",\"y\":" + py + "}");
                    }));
                }
            } else if (msg == WM_LBUTTONUP && _mouseIsDown) {
                _mouseIsDown = false;
                double dx = info.pt.x - _mouseDownPt.x;
                double dy = info.pt.y - _mouseDownPt.y;
                int dist = (int)Math.Round(Math.Sqrt(dx * dx + dy * dy));
                int streak = _clickStreak;
                if (dist >= 8 || streak >= 2) {
                    var inv = _uiInvoker;
                    if (inv != null && inv.IsHandleCreated) {
                        int px = info.pt.x, py = info.pt.y;
                        inv.BeginInvoke((Action)(() => {
                            var snap = InspectFocus(px, py);
                            if (snap.hwnd != 0 && !snap.isPassword) {
                                EmitJson(FocusSnapshotToJson("sel_gesture", snap, px, py, dist, streak));
                            }
                        }));
                    }
                }
            } else if (msg == WM_RBUTTONDOWN || msg == WM_MOUSEWHEEL) {
                var inv = _uiInvoker;
                if (inv != null && inv.IsHandleCreated) {
                    inv.BeginInvoke((Action)(() => {
                        EmitJson("{\"type\":\"dismiss\"}");
                    }));
                }
            }
        }
        return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
    }

    public static void StartHooks(Control invoker) {
        _uiInvoker = invoker;
        _winEventDelegate = new WinEventDelegate((h, evt, hwnd, obj, child, thread, time) => {
            if (evt == EVENT_SYSTEM_FOREGROUND) {
                EmitForeground(hwnd);
                var snap = InspectFocus();
                EmitJson(FocusSnapshotToJson("focus_change", snap));
            } else if (evt == EVENT_OBJECT_FOCUS) {
                var snap = InspectFocus();
                if (snap.hwnd != 0) EmitJson(FocusSnapshotToJson("focus_change", snap));
            }
        });
        _fgHook = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero,
            _winEventDelegate, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS
        );
        _focusHook = SetWinEventHook(
            EVENT_OBJECT_FOCUS, EVENT_OBJECT_FOCUS, IntPtr.Zero,
            _winEventDelegate, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS
        );

        _mouseDelegate = new LowLevelMouseProc(MouseHookCallback);
        using (var curProcess = Process.GetCurrentProcess())
        using (var curModule = curProcess.MainModule) {
            _mouseHook = SetWindowsHookEx(WH_MOUSE_LL, _mouseDelegate, GetModuleHandle(curModule.ModuleName), 0);
        }

        EmitForeground(GetForegroundWindow());
        var initialSnap = InspectFocus();
        if (initialSnap.hwnd != 0) EmitJson(FocusSnapshotToJson("focus_change", initialSnap));
    }

    public static void StopHooks() {
        if (_fgHook != IntPtr.Zero) { UnhookWinEvent(_fgHook); _fgHook = IntPtr.Zero; }
        if (_focusHook != IntPtr.Zero) { UnhookWinEvent(_focusHook); _focusHook = IntPtr.Zero; }
        if (_mouseHook != IntPtr.Zero) { UnhookWindowsHookEx(_mouseHook); _mouseHook = IntPtr.Zero; }
    }
}
'@

Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies System.Windows.Forms, System.Drawing, WindowsBase, UIAutomationClient, UIAutomationTypes
[VtWin32]::EnablePerMonitorDpi()

$hostPidArg = if ($args.Count -ge 1 -and ($args[0] -as [int])) { [int]$args[0] } else { 0 }
[VtWin32]::SetHostPid($hostPidArg)

$script:AsTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
    $asTask = $script:AsTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(8000) | Out-Null
    return $netTask.Result
}

function Invoke-WinRtOcr([int]$x, [int]$y, [int]$w, [int]$h) {
    try {
        [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
        [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
        [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
        [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
    } catch {
        return @{ ok = $false; error = 'NO_WINRT_OCR'; message = 'Windows OCR runtime is unavailable on this system.' }
    }

    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $engine) {
        $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
        if ($langs -and $langs.Count -gt 0) {
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
        }
    }
    if (-not $engine) {
        return @{ ok = $false; error = 'NO_OCR_LANG'; message = 'No Windows OCR language pack installed. Add a language pack in Windows Settings > Time & language.' }
    }

    $pngBytes = [VtWin32]::CaptureRegionPng($x, $y, $w, $h)
    if (-not $pngBytes -or $pngBytes.Length -eq 0) {
        return @{ ok = $false; error = 'EMPTY_REGION'; message = 'Selected screen region is too small.' }
    }

    $ms = New-Object System.IO.MemoryStream(,$pngBytes)
    try {
        $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
        $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $softBmp = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $ocrResult = Await-WinRT ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
        $lines = @()
        foreach ($line in $ocrResult.Lines) {
            if ($line.Text) { $lines += $line.Text }
        }
        $text = ($lines -join "`n").Trim()
        return @{ ok = $true; text = $text }
    } finally {
        $ms.Dispose()
    }
}

function Send-Reply([int]$id, [hashtable]$data) {
    $data['type'] = 'res'
    $data['id'] = $id
    $json = $data | ConvertTo-Json -Compress -Depth 4
    [VtWin32]::EmitJson($json)
}

$ctx = New-Object System.Windows.Forms.ApplicationContext
$form = New-Object System.Windows.Forms.Form
$form.ShowInTaskbar = $false
$form.FormBorderStyle = 'None'
$form.Opacity = 0
$form.Size = New-Object System.Drawing.Size(0, 0)
$null = $form.Handle

[VtWin32]::StartHooks($form)

$sync = [hashtable]::Synchronized(@{ Quit = $false })
$readerTimer = New-Object System.Windows.Forms.Timer
$readerTimer.Interval = 35
$cmdQueue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()

$ps = [powershell]::Create()
$null = $ps.AddScript({
    param($queue, $syncObj)
    while (-not $syncObj.Quit) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) {
            $syncObj.Quit = $true
            break
        }
        if ($line.Trim()) { $queue.Enqueue($line) }
    }
}).AddArgument($cmdQueue).AddArgument($sync)
$async = $ps.BeginInvoke()

$readerTimer.Add_Tick({
    $raw = $null
    while ($cmdQueue.TryDequeue([ref]$raw)) {
        $id = 0
        try {
            $msg = $raw | ConvertFrom-Json
            $id = [int]$msg.id
            $hwnd = if ($msg.hwnd) { [long]$msg.hwnd } else { 0L }
            switch ($msg.cmd) {
                'copy' {
                    [VtWin32]::SendCopy($hwnd)
                    Send-Reply $id @{ ok = $true }
                }
                'select_all_copy' {
                    [VtWin32]::SendSelectAllCopy($hwnd)
                    Send-Reply $id @{ ok = $true }
                }
                'paste' {
                    [VtWin32]::SendPaste($hwnd)
                    Send-Reply $id @{ ok = $true }
                }
                'get_focus_info' {
                    $snap = [VtWin32]::InspectFocus()
                    $json = [VtWin32]::FocusSnapshotToJson('res_focus', $snap)
                    # Attach id cleanly by parsing or wrapping.
                    $wrapped = '{"type":"res","id":' + $id + ',"ok":true,"focus":' + $json + '}'
                    [VtWin32]::EmitJson($wrapped)
                }
                'ocr' {
                    $res = Invoke-WinRtOcr ([int]$msg.x) ([int]$msg.y) ([int]$msg.w) ([int]$msg.h)
                    Send-Reply $id $res
                }
                'ping' {
                    Send-Reply $id @{ ok = $true }
                }
                'quit' {
                    Send-Reply $id @{ ok = $true }
                    $sync.Quit = $true
                }
                default {
                    Send-Reply $id @{ ok = $false; error = 'UNKNOWN_CMD' }
                }
            }
        } catch {
            if ($id) {
                Send-Reply $id @{ ok = $false; error = 'HELPER_ERROR'; message = $_.Exception.Message }
            }
        }
    }
    if ($sync.Quit) {
        $readerTimer.Stop()
        [VtWin32]::StopHooks()
        $ctx.ExitThread()
    }
})
$readerTimer.Start()

[VtWin32]::EmitJson('{"type":"ready"}')
try {
    [System.Windows.Forms.Application]::Run($ctx)
} finally {
    $readerTimer.Dispose()
    [VtWin32]::StopHooks()
    $sync.Quit = $true
    $ps.Dispose()
    $form.Dispose()
}
