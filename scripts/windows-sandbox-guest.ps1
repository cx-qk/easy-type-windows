param(
    [string]$InputDirectory = 'C:\TestInput',
    [string]$OutputDirectory = 'C:\TestOutput'
)
$ErrorActionPreference = 'Stop'
$report = [ordered]@{
    startedAt = (Get-Date).ToString('o')
    computer = $env:COMPUTERNAME
    user = $env:USERNAME
    os = [Environment]::OSVersion.VersionString
    checks = @()
    passed = $false
}
function Save-Report {
    $report | ConvertTo-Json -Depth 8 | Set-Content "$OutputDirectory\acceptance.json" -Encoding UTF8
}
function Check([string]$Name, [bool]$Passed, $Detail) {
    $report.checks += [ordered]@{ name = $Name; passed = $Passed; detail = $Detail }
    Save-Report
    if (!$Passed) { throw "Check failed: $Name" }
}
function Wait-Until([scriptblock]$Read, [scriptblock]$Accept, [int]$Seconds = 30) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        $value = & $Read
        if (& $Accept $value) { return $value }
        Start-Sleep -Milliseconds 300
    } while ((Get-Date) -lt $deadline)
    throw 'Timed out waiting for test state'
}
function Snapshot([string]$Name) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $bounds = [Windows.Forms.SystemInformation]::VirtualScreen
    $bitmap = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
    $bitmap.Save("$OutputDirectory\$Name.png")
    $graphics.Dispose()
    $bitmap.Dispose()
}
function Run-Node([string[]]$Arguments, [string]$Log) {
    $child = Start-Process $script:node -ArgumentList $Arguments -PassThru -Wait -WindowStyle Hidden `
        -RedirectStandardOutput "$OutputDirectory\$Log.log" -RedirectStandardError "$OutputDirectory\$Log-stderr.log"
    Check $Log ($child.ExitCode -eq 0) ((Get-Content "$OutputDirectory\$Log.log" -Raw -Encoding UTF8) + (Get-Content "$OutputDirectory\$Log-stderr.log" -Raw -Encoding UTF8))
}
try {
    if ($env:USERNAME -ne 'WDAGUtilityAccount') { throw 'Run this script only inside Windows Sandbox.' }
    Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public static class SandboxTestKeepAlive {
    [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
    [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
    static Timer timer;
    public static void Start() {
        SetThreadExecutionState(0x80000003);
        timer=new Timer(_ => mouse_event(1,1,0,0,UIntPtr.Zero),null,0,15000);
    }
    public static void Stop() { if(timer!=null)timer.Dispose(); SetThreadExecutionState(0x80000000); }
}
"@
    [SandboxTestKeepAlive]::Start()
    New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
    Save-Report
    Check 'clean guest without system Node.js' (!(Get-Command node -ErrorAction SilentlyContinue)) $env:USERNAME
    Check 'clean guest without a previous Easy Type install' (!(Test-Path 'C:\EasyTypeTest\easy-type.exe')) 'C:\EasyTypeTest'
    $webviewKey = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $report.webviewRegistrationBefore = (Get-ItemProperty $webviewKey -ErrorAction SilentlyContinue).pv
    $report.webviewFilesBefore = @(Get-ChildItem 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe', "$env:LOCALAPPDATA\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
    $installer = Join-Path $InputDirectory 'setup.exe'
    $report.installerSha256 = (Get-FileHash $installer -Algorithm SHA256).Hash
    $setup = Start-Process $installer -ArgumentList '/S', '/D=C:\EasyTypeTest' -WindowStyle Hidden -PassThru
    if (!$setup.WaitForExit(240000)) { throw 'Installer did not finish within 240 seconds' }
    Check 'silent installation' ($setup.ExitCode -eq 0) $setup.ExitCode
    $webviewFiles = @(Get-ChildItem 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe', "$env:LOCALAPPDATA\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
    Check 'WebView2 runtime files exist after installation' ($webviewFiles.Count -gt 0) $webviewFiles
    $app = 'C:\EasyTypeTest\easy-type.exe'
    $node = 'C:\EasyTypeTest\runtime\bin\node.exe'
    Check 'application and bundled Node installed' ((Test-Path $app) -and (Test-Path $node)) $app
    $report.executableSha256 = (Get-FileHash $app -Algorithm SHA256).Hash
    Run-Node @('--version') 'bundled-node'
    $microphoneFixture = Join-Path $env:TEMP 'easytype-microphone.wav'
    Copy-Item "$InputDirectory\microphone.wav" $microphoneFixture -Force
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:TEMP ('easytype-sandbox-' + [Guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture="' + $microphoneFixture + '"'
    # Current WebView2 ignores environment overrides in elevated host processes.
    # Sandbox-local HKLM policies apply only to this app and are removed below.
    $policyRoot = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2'
    foreach ($entry in @{
        AdditionalBrowserArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
        UserDataFolder = $env:WEBVIEW2_USER_DATA_FOLDER
    }.GetEnumerator()) {
        $key = Join-Path $policyRoot $entry.Key
        New-Item $key -Force | Out-Null
        foreach ($appId in @('easy-type.exe', 'com.easytype.desktop')) {
            New-ItemProperty $key -Name $appId -Value $entry.Value -PropertyType String -Force | Out-Null
        }
    }
    $appProcess = Start-Process $app -PassThru -RedirectStandardOutput "$OutputDirectory\app-stdout.log" -RedirectStandardError "$OutputDirectory\app-stderr.log"
    [void](Wait-Until {
        $appProcess.Refresh()
        if ($appProcess.HasExited) { throw "App exited: $($appProcess.ExitCode)" }
        $appProcess
    } { param($v) $v.MainWindowHandle -ne 0 -and $v.MainWindowTitle -eq 'Easy Type' -and $v.Responding } 60)
    Start-Sleep -Seconds 3
    $appProcess.Refresh()
    Check 'first launch shows a responsive Easy Type window' ($appProcess.Responding -and $appProcess.MainWindowTitle -eq 'Easy Type') 'See first-launch.png for visual review'
    Snapshot 'first-launch'
    $appProcess.CloseMainWindow() | Out-Null
    Start-Sleep -Seconds 1
    $appProcess.Refresh()
    Check 'closing the main window preserves the tray process' (!$appProcess.HasExited) $appProcess.Id
    $secondProcess = Start-Process $app -PassThru
    [void](Wait-Until { $secondProcess.Refresh(); $secondProcess.HasExited } { param($v) $v } 20)
    [void](Wait-Until { $appProcess.Refresh(); $appProcess.MainWindowHandle } { param($v) $v -ne 0 } 20)
    Check 'second launch restores the existing instance' (@(Get-Process easy-type).Count -eq 1) $appProcess.Id
    Stop-Process -Id $appProcess.Id -Force
    Start-Sleep -Seconds 2
    Copy-Item "$InputDirectory\prepare.mjs" 'C:\EasyTypeTest\runtime\sandbox-prepare.mjs'
    Run-Node @('C:\EasyTypeTest\runtime\sandbox-prepare.mjs', "$InputDirectory\models") 'engine-download-and-model-import'
    Get-NetAdapter | Where-Object Status -eq 'Up' | Disable-NetAdapter -Confirm:$false
    Check 'guest network disabled for offline recognition' (@(Get-NetAdapter | Where-Object Status -eq 'Up').Count -eq 0) 'Windows Sandbox network adapters disabled'
    Copy-Item "$InputDirectory\acceptance.mjs" 'C:\EasyTypeTest\runtime\sandbox-acceptance.mjs'
    $env:EASY_TYPE_OFFLINE = '1'
    Run-Node @('C:\EasyTypeTest\runtime\sandbox-acceptance.mjs', "$InputDirectory\recognition.wav") 'offline-streaming-cancel-retry'
    # Restore networking after the isolated model check. The local runtime still
    # rejects external fetches via EASY_TYPE_OFFLINE during native UI checks.
    Get-NetAdapter | Where-Object Status -eq 'Disabled' | Enable-NetAdapter -Confirm:$false
    Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class NativeTest {
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string title);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
    [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,IntPtr p);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint key,uint mode);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint message,IntPtr size,StringBuilder text);
    public static void Focus(IntPtr window,IntPtr edit) {
        uint current=GetCurrentThreadId(),target=GetWindowThreadProcessId(window,IntPtr.Zero);
        uint foreground=GetWindowThreadProcessId(GetForegroundWindow(),IntPtr.Zero);
        bool attached=AttachThreadInput(current,foreground,true);
        BringWindowToTop(window); SetForegroundWindow(window);
        if(attached) AttachThreadInput(current,foreground,false);
        attached=AttachThreadInput(current,target,true);
        SetFocus(edit);
        if(attached) AttachThreadInput(current,target,false);
        if(GetForegroundWindow()!=window) {
            SetWindowPos(window,(IntPtr)(-1),0,0,0,0,0x0043);
            Rect rect;
            if(!GetWindowRect(edit,out rect)) throw new InvalidOperationException("Owned edit control is unavailable.");
            SetCursorPos(rect.Left+20,rect.Top+20);
            mouse_event(2,0,0,0,UIntPtr.Zero); mouse_event(4,0,0,0,UIntPtr.Zero);
            System.Threading.Thread.Sleep(200);
        }
        if(GetForegroundWindow()!=window) throw new InvalidOperationException("The owned Notepad window is not foreground; refusing to send keys.");
    }
    private static void KeyEdge(byte vk, bool down) {
        uint flags=vk==0xA5?1u:0u;
        byte scan=(byte)MapVirtualKey(vk,0);
        keybd_event(vk,scan,down?flags:flags|2u,UIntPtr.Zero);
    }
    public static void Key(byte vk) {
        KeyEdge(vk,true); System.Threading.Thread.Sleep(80); KeyEdge(vk,false);
    }
    public static void Chord(byte modifier, byte key) {
        KeyEdge(modifier,true);
        try { Key(key); }
        finally { KeyEdge(modifier,false); }
    }
    public static string Text(IntPtr h) { var text=new StringBuilder(8192); SendMessage(h,0x000D,(IntPtr)text.Capacity,text); return text.ToString(); }
}
"@
    $appProcess = Start-Process $app -PassThru -RedirectStandardOutput "$OutputDirectory\dictation-stdout.log" -RedirectStandardError "$OutputDirectory\dictation-stderr.log"
    [void](Wait-Until { $appProcess.Refresh(); $appProcess } { param($v) $v.MainWindowHandle -ne 0 -and $v.MainWindowTitle -eq 'Easy Type' -and $v.Responding } 60)
    Start-Sleep -Seconds 6
    $fakeCaptureProcesses = @(Get-CimInstance Win32_Process -Filter "name='msedgewebview2.exe'" |
        Where-Object { $_.CommandLine -like '*webview-exe-name=easy-type.exe*' -and $_.CommandLine -like '*--use-file-for-fake-audio-capture=*' })
    Check 'WebView2 actually uses the configured microphone fixture' ($fakeCaptureProcesses.Count -gt 0) 'Verified the app-owned WebView2 process arguments'
    $editor = Start-Process notepad.exe -PassThru
    $edit = Wait-Until { $editor.Refresh(); [NativeTest]::FindWindowEx($editor.MainWindowHandle, [IntPtr]::Zero, 'Edit', $null) } { param($v) $v -ne [IntPtr]::Zero } 20
    [NativeTest]::Focus($editor.MainWindowHandle, $edit)
    Start-Sleep -Milliseconds 600
    $escapeRegistration = 'Dictation Escape: wanted=true'
    $dictationLog = Join-Path $OutputDirectory 'dictation-stdout.log'
    $registrationsBefore = @(Select-String -LiteralPath $dictationLog -SimpleMatch $escapeRegistration).Count
    [NativeTest]::Chord(0xA2, 0xA5)
    [NativeTest]::Chord(0xA5, 0x42)
    Start-Sleep -Milliseconds 500
    $registrationsAfter = @(Select-String -LiteralPath $dictationLog -SimpleMatch $escapeRegistration).Count
    Check 'Injected Ctrl+Right Alt and Right Alt+B do not start recording' `
        ($registrationsAfter -eq $registrationsBefore -and ![NativeTest]::Text($edit)) 'The app did not arm the recording Escape shortcut and Notepad stayed empty'
    [NativeTest]::Key(0x1B)
    [NativeTest]::Key(0xA5)
    [void](Wait-Until { @(Select-String -LiteralPath $dictationLog -SimpleMatch $escapeRegistration).Count } `
        { param($count) $count -gt $registrationsAfter } 5)
    Start-Sleep -Seconds 10
    [NativeTest]::Key(0xA5)
    $text = Wait-Until { [NativeTest]::Text($edit) } { param($v) $v -match '开饭时间' } 45
    Check 'Injected Right Alt starts and stops recording and inserts Chinese into Notepad' ($text -match '开饭时间') $text
    Snapshot 'dictation-output'
    [NativeTest]::Key(0xA5)
    Start-Sleep -Seconds 1
    [NativeTest]::Key(0x1B)
    Start-Sleep -Seconds 2
    Check 'Escape cancels without inserting another result' ([NativeTest]::Text($edit) -eq $text) ([NativeTest]::Text($edit))
    Stop-Process -Id $editor.Id, $appProcess.Id -Force
    Start-Sleep -Seconds 2
    $uninstaller = Get-ChildItem C:\EasyTypeTest -Filter '*uninstall*.exe' | Select-Object -First 1
    Check 'uninstaller installed' ($null -ne $uninstaller) $uninstaller.Name
    $uninstall = Start-Process $uninstaller.FullName -ArgumentList '/S' -PassThru -WindowStyle Hidden
    [void]$uninstall.WaitForExit(30000)
    [void](Wait-Until { Test-Path $app } { param($v) !$v } 30)
    Check 'silent uninstall removes the application' (!(Test-Path $app)) $uninstall.ExitCode
    $report.passed = $true
} catch {
    $report.error = $_ | Out-String
    try { Snapshot 'failure' } catch {}
} finally {
    if ($policyRoot) {
        foreach ($kind in @('AdditionalBrowserArguments', 'UserDataFolder')) {
            foreach ($appId in @('easy-type.exe', 'com.easytype.desktop')) {
                Remove-ItemProperty (Join-Path $policyRoot $kind) -Name $appId -ErrorAction SilentlyContinue
            }
        }
    }
    if ('SandboxTestKeepAlive' -as [type]) { [SandboxTestKeepAlive]::Stop() }
    $report.finishedAt = (Get-Date).ToString('o')
    Save-Report
}
