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
    Check $Log ($child.ExitCode -eq 0) ((Get-Content "$OutputDirectory\$Log.log" -Raw) + (Get-Content "$OutputDirectory\$Log-stderr.log" -Raw))
}
try {
    if ($env:USERNAME -ne 'WDAGUtilityAccount') { throw 'Run this script only inside Windows Sandbox.' }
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
    $env:OPENTYPELESS_ACCEPT_SYNTHETIC_HOTKEY_EVENTS = '1'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture=$InputDirectory\microphone.wav%noloop"
    $appProcess = Start-Process $app -PassThru -RedirectStandardOutput "$OutputDirectory\app-stdout.log" -RedirectStandardError "$OutputDirectory\app-stderr.log"
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $main = Wait-Until {
        $appProcess.Refresh()
        if ($appProcess.HasExited) { throw "App exited: $($appProcess.ExitCode)" }
        if ($appProcess.MainWindowHandle -ne 0) { [Windows.Automation.AutomationElement]::FromHandle($appProcess.MainWindowHandle) }
    } { param($v) $null -ne $v } 60
    $nodes = Wait-Until {
        @($main.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
            ForEach-Object { $_.Current.Name } | Where-Object { $_ })
    } { param($v) ($v.Count -gt 10) -and (($v -join ' ') -notmatch '正在打开 Easy Type|无法读取本地数据') } 60
    $nodes | ConvertTo-Json | Set-Content "$OutputDirectory\startup-ui.json" -Encoding UTF8
    Check 'first launch renders the desktop interface' ($nodes.Count -gt 10) $nodes
    Snapshot 'first-launch'
    $appProcess.CloseMainWindow() | Out-Null
    Start-Sleep -Seconds 1
    $appProcess.Refresh()
    Check 'closing the main window preserves the tray process' (!$appProcess.HasExited) $appProcess.Id
    Start-Process $app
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
    Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class NativeTest {
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string title);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,IntPtr p);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder text,int max);
    public static void Focus(IntPtr window,IntPtr edit) {
        uint current=GetCurrentThreadId(),target=GetWindowThreadProcessId(window,IntPtr.Zero);
        AttachThreadInput(current,target,true); SetForegroundWindow(window); SetFocus(edit); AttachThreadInput(current,target,false);
    }
    public static void Key(byte vk) {
        uint flags=vk==0xA5?1u:0u;
        keybd_event(vk,0,flags,UIntPtr.Zero); System.Threading.Thread.Sleep(60); keybd_event(vk,0,flags|2u,UIntPtr.Zero);
    }
    public static string Text(IntPtr h) { var text=new StringBuilder(8192); GetWindowText(h,text,text.Capacity); return text.ToString(); }
}
"@
    $appProcess = Start-Process $app -PassThru -RedirectStandardOutput "$OutputDirectory\dictation-stdout.log" -RedirectStandardError "$OutputDirectory\dictation-stderr.log"
    [void](Wait-Until { $appProcess.Refresh(); $appProcess.MainWindowHandle } { param($v) $v -ne 0 } 30)
    Start-Sleep -Seconds 6
    $editor = Start-Process notepad.exe -PassThru
    $edit = Wait-Until { $editor.Refresh(); [NativeTest]::FindWindowEx($editor.MainWindowHandle, [IntPtr]::Zero, 'Edit', $null) } { param($v) $v -ne [IntPtr]::Zero } 20
    [NativeTest]::Focus($editor.MainWindowHandle, $edit)
    Start-Sleep -Milliseconds 600
    [NativeTest]::Key(0xA5)
    Start-Sleep -Seconds 10
    [NativeTest]::Key(0xA5)
    $text = Wait-Until { [NativeTest]::Text($edit) } { param($v) $v -match '开饭时间' } 45
    Check 'Right Alt captures fixture audio and inserts Chinese into Notepad' ($text -match '开饭时间') $text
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
    $report.finishedAt = (Get-Date).ToString('o')
    Save-Report
}
