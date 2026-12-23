$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$csharpSource = @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class VtWin32 {
    public delegate void WinEventDelegate(
        IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
        int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

    public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
    public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    public const uint WINEVENT_SKIPOWNPROCESS = 0x0002;

    [DllImport("user32.dll")]
    public static extern IntPtr SetWinEventHook(
        uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
        WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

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
    private static IntPtr _hook = IntPtr.Zero;
    private static WinEventDelegate _hookDelegate;

    public static void EnablePerMonitorDpi() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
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

    private static string EscapeJson(string s) {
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

    public static void EmitForeground(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return;
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        string procName = "";
        if (pid != 0) {
            try {
                using (var p = Process.GetProcessById((int)pid)) {
                    procName = p.ProcessName + ".exe";
                }
            } catch {
                procName = "";
            }
        }
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        EmitJson("{\"type\":\"fg\",\"pid\":" + pid +
            ",\"process\":\"" + EscapeJson(procName) +
            "\",\"title\":\"" + EscapeJson(sb.ToString()) + "\"}");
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
        if (waited > 0) Thread.Sleep(20);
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

    public static void SendCtrlCombo(ushort key) {
        WaitModifiersReleased(450);
        INPUT[] inputs = {
            KeyEvent(VK_CONTROL, false),
            KeyEvent(key, false),
            KeyEvent(key, true),
            KeyEvent(VK_CONTROL, true)
        };
        SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendCopy() { SendCtrlCombo(VK_C); }
    public static void SendPaste() { SendCtrlCombo(VK_V); }
    public static void SendSelectAllCopy() {
        SendCtrlCombo(VK_A);
        Thread.Sleep(35);
        SendCtrlCombo(VK_C);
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

    public static void StartHook() {
        _hookDelegate = new WinEventDelegate((h, evt, hwnd, obj, child, thread, time) => {
            if (evt == EVENT_SYSTEM_FOREGROUND) {
                EmitForeground(hwnd);
            }
        });
        _hook = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            IntPtr.Zero,
            _hookDelegate,
            0, 0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS
        );
        EmitForeground(GetForegroundWindow());
    }

    public static void StopHook() {
        if (_hook != IntPtr.Zero) {
            UnhookWinEvent(_hook);
            _hook = IntPtr.Zero;
        }
    }
}
'@

Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies System.Windows.Forms, System.Drawing
[VtWin32]::EnablePerMonitorDpi()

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

# Start event-driven foreground hook on a hidden WinForms message pump (0% idle CPU).
$ctx = New-Object System.Windows.Forms.ApplicationContext
$form = New-Object System.Windows.Forms.Form
$form.ShowInTaskbar = $false
$form.FormBorderStyle = 'None'
$form.Opacity = 0
$form.Size = New-Object System.Drawing.Size(0, 0)
$null = $form.Handle

[VtWin32]::StartHook()

# Read stdin commands on a background runspace so WinForms stays responsive.
$sync = [hashtable]::Synchronized(@{ Quit = $false; Form = $form })
$readerTimer = New-Object System.Windows.Forms.Timer
$readerTimer.Interval = 200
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
            switch ($msg.cmd) {
                'copy' {
                    [VtWin32]::SendCopy()
                    Send-Reply $id @{ ok = $true }
                }
                'select_all_copy' {
                    [VtWin32]::SendSelectAllCopy()
                    Send-Reply $id @{ ok = $true }
                }
                'paste' {
                    [VtWin32]::SendPaste()
                    Send-Reply $id @{ ok = $true }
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
        [VtWin32]::StopHook()
        $ctx.ExitThread()
    }
})
$readerTimer.Start()

[VtWin32]::EmitJson('{"type":"ready"}')
try {
    [System.Windows.Forms.Application]::Run($ctx)
} finally {
    $readerTimer.Dispose()
    [VtWin32]::StopHook()
    $sync.Quit = $true
    $ps.Dispose()
    $form.Dispose()
}
