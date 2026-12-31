# EasyPub 手机服务器版 — 一键注册 Windows 开机无黑框后台自启
# 用法（在 web-server 目录右键用 PowerShell 运行）：
#   powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
# 卸载：
#   powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1 -Uninstall

param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$taskName = 'EasyPubWebServerDaemon'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$daemon = Join-Path $root 'daemon_hidden.pyw'

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name $taskName -ErrorAction SilentlyContinue
    Write-Host "[OK] 已移除开机自启项 $taskName" -ForegroundColor Green
    exit 0
}

$pyw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pyw) {
    Write-Host "[提示] 未找到 pythonw.exe（安装 Python 3.11+ 后即可启用零黑框守护，也可直接运行 start-server.cmd）" -ForegroundColor Yellow
    exit 1
}

$action = New-ScheduledTaskAction -Execute $pyw -Argument "`"$daemon`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host "[OK] 已注册并静默启动 $taskName（开机自动无黑框后台运行）" -ForegroundColor Green
Write-Host "如已在 .env 中填写 CLOUDFLARED_TOKEN 或 CLOUDFLARED_CONFIG，内网穿透隧道也会一并静默拉起。"
